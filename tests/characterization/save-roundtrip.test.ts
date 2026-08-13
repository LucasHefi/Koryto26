import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CURRENT_SAVE_VERSION,
  decodeSave,
  encodeSave,
  type SaveDocument,
} from '../../packages/save-io/src/index.ts'
import {
  AutosavePolicy,
  InMemorySaveRepository,
  createSaveEnvelope,
  loadLatestValidSave,
  parseSaveEnvelope,
} from '../../packages/persistence/src/index.ts'

const state = {
  schemaVersion: 1,
  kind: 'GameState',
  date: '2025-01-31',
  treasury: 125,
  flags: { paused: false },
} as const

function makeDocument(overrides: Partial<SaveDocument> = {}): SaveDocument {
  return {
    format: 'koryto-save',
    formatVersion: CURRENT_SAVE_VERSION,
    payload: state,
    ...overrides,
  }
}

test('save-io encodes and decodes a deterministic checksummed roundtrip', () => {
  const first = encodeSave(makeDocument())
  const second = encodeSave(makeDocument({ payload: { flags: { paused: false }, treasury: 125, date: '2025-01-31', kind: 'GameState', schemaVersion: 1 } }))
  const decoded = decodeSave(first)

  assert.deepEqual(first, second)
  assert.equal(decoded.format, 'koryto-save')
  assert.equal(decoded.formatVersion, CURRENT_SAVE_VERSION)
  assert.deepEqual(decoded.payload, state)
  assert.equal(decoded.checksum.algorithm, 'sha-256')
  assert.match(decoded.checksum.value, /^[0-9a-f]{64}$/)
})

test('save-io fails closed on tampered bytes', () => {
  const bytes = encodeSave(makeDocument())
  const tampered = Uint8Array.from(bytes)
  const marker = new TextEncoder().encode('"treasury":125')
  const markerIndex = findBytes(tampered, marker)
  assert.notEqual(markerIndex, -1)
  tampered[markerIndex + marker.length - 2] = '6'.charCodeAt(0)

  assert.throws(() => decodeSave(tampered), /checksum/i)
})

test('persistence envelope roundtrips and rejects checksum corruption', () => {
  const envelope = createSaveEnvelope({
    engineVersion: 'engine-1',
    scenarioPackHash: 'sha256:scenario',
    rulePackVersion: 'rules-1',
    gameDate: '2025-01-31',
    rootSeed: 'seed-38',
    snapshot: { date: '2025-01-31', treasury: 125 },
    commands: [{ type: 'adjust-treasury', delta: 125 }],
  })

  const parsed = parseSaveEnvelope(envelope)
  assert.equal(parsed.ok, true)
  if (parsed.ok) assert.deepEqual(parsed.value, envelope)

  const corrupted = parseSaveEnvelope({ ...envelope, checksum: 'fnv1a64:corrupted' })
  assert.equal(corrupted.ok, false)
  if (!corrupted.ok) assert.equal(corrupted.error.code, 'CHECKSUM_MISMATCH')
})

test('latest valid save ignores a corrupt newer record and autosave commits atomically', async () => {
  const repository = new InMemorySaveRepository()
  const older = createSaveEnvelope({
    engineVersion: 'engine-1', scenarioPackHash: 'scenario', rulePackVersion: 'rules',
    gameDate: '2025-01-01', rootSeed: 'seed', snapshot: { day: 1 }, commands: [],
  })
  const newer = createSaveEnvelope({
    engineVersion: 'engine-1', scenarioPackHash: 'scenario', rulePackVersion: 'rules',
    gameDate: '2025-02-01', rootSeed: 'seed', snapshot: { day: 32 }, commands: [],
  })

  await repository.appendRaw(older)
  await repository.appendRaw({ ...newer, checksum: 'corrupt' })
  assert.deepEqual(await loadLatestValidSave(repository), older)

  const policy = new AutosavePolicy(repository, { commandInterval: 2 })
  assert.equal(await policy.maybeAutosave(older, { commands: 1 }), false)
  assert.equal(await policy.maybeAutosave(newer, { commands: 1 }), true)
  assert.deepEqual(await loadLatestValidSave(repository), newer)

  const failed = createSaveEnvelope({
    engineVersion: 'engine-1', scenarioPackHash: 'scenario', rulePackVersion: 'rules',
    gameDate: '2025-03-01', rootSeed: 'seed', snapshot: { day: 60 }, commands: [],
  })
  repository.crashNextReplacement(new Error('simulated crash'))
  await assert.rejects(() => policy.saveNow(failed), /simulated crash/)
  assert.deepEqual(await loadLatestValidSave(repository), newer)
})

function findBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let index = 0; index <= haystack.length - needle.length; index += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) continue outer
    }
    return index
  }
  return -1
}
