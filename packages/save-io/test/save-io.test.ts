import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CURRENT_SAVE_VERSION,
  MigrationRegistry,
  SaveFormatError,
  decodeSave,
  encodeSave,
  sha256Hex,
  type SaveDocument,
} from '../src/index.ts'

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

test('encodes and decodes a save document without executing payload contents', () => {
  const bytes = encodeSave(makeDocument())
  const decoded = decodeSave(bytes)

  assert.equal(decoded.format, makeDocument().format)
  assert.equal(decoded.formatVersion, makeDocument().formatVersion)
  assert.deepEqual(decoded.payload, makeDocument().payload)
  assert.equal(decoded.checksum.algorithm, 'sha-256')
  assert.equal(decoded.checksum.value.length, 64)
  assert.equal(bytes instanceof Uint8Array, true)
})

test('rejects a tampered payload checksum', () => {
  const bytes = encodeSave(makeDocument())
  const tampered = Uint8Array.from(bytes)
  const payloadMarker = new TextEncoder().encode('"treasury":125')
  const markerIndex = findBytes(tampered, payloadMarker)
  assert.notEqual(markerIndex, -1)
  tampered[markerIndex + payloadMarker.length - 2] = '6'.charCodeAt(0)

  assert.throws(
    () => decodeSave(tampered),
    (error: unknown) => error instanceof SaveFormatError && error.code === 'CHECKSUM_MISMATCH',
  )
})

test('refuses an unsupported save format version', () => {
  const bytes = encodeSave(makeDocument({ formatVersion: CURRENT_SAVE_VERSION }))
  const text = new TextDecoder().decode(bytes).replace('"formatVersion":1', '"formatVersion":99')
  const unsupported = new TextEncoder().encode(text)

  assert.throws(
    () => decodeSave(unsupported),
    (error: unknown) => error instanceof SaveFormatError && error.code === 'UNSUPPORTED_VERSION',
  )
})

test('migration creates a backup before replacing the loaded document', () => {
  const registry = new MigrationRegistry()
  registry.register({
    fromVersion: 1,
    toVersion: 2,
    migrate(document) {
      return {
        ...document,
        formatVersion: 2,
        payload: { ...document.payload, migrated: true },
      }
    },
  })

  const calls: string[] = []
  const result = registry.migrate(makeDocument(), 2, {
    createBackup(document) {
      calls.push(`backup:${document.formatVersion}`)
      return 'backup-001'
    },
    replace(document) {
      calls.push(`replace:${document.formatVersion}`)
    },
  })

  assert.deepEqual(calls, ['backup:1', 'replace:2'])
  assert.equal(result.backupId, 'backup-001')
  assert.equal(result.document.formatVersion, 2)
  assert.equal(result.document.payload.migrated, true)
})

test('refuses migration when no safe forward path exists', () => {
  const registry = new MigrationRegistry()
  registry.register({
    fromVersion: 1,
    toVersion: 2,
    migrate(document) {
      return { ...document, formatVersion: 2 }
    },
  })

  assert.throws(
    () => registry.migrate(makeDocument(), 4, {
      createBackup: () => 'unused',
      replace: () => undefined,
    }),
    (error: unknown) => error instanceof SaveFormatError && error.code === 'NO_SAFE_MIGRATION',
  )
})

test('produces deterministic bytes for equivalent object key order', () => {
  const first = encodeSave(makeDocument({ payload: { ...state, flags: { paused: false }, treasury: 125 } }))
  const second = encodeSave(makeDocument({ payload: { flags: { paused: false }, treasury: 125, date: '2025-01-31', kind: 'GameState', schemaVersion: 1 } }))

  assert.deepEqual(first, second)
  assert.equal(sha256Hex(first), sha256Hex(second))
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
