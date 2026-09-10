import assert from 'node:assert/strict'
import test from 'node:test'
import { Dexie } from 'dexie'
import 'fake-indexeddb/auto'

Dexie.dependencies.indexedDB = globalThis.indexedDB
Dexie.dependencies.IDBKeyRange = globalThis.IDBKeyRange

import { decodeSave, encodeSave } from '../../../packages/save-io/src/index.ts'
import { createSaveEnvelope } from '../../../packages/persistence/src/index.ts'
import { DexieSaveRepository } from '../../../packages/persistence/src/dexie.ts'
import { createInitialGameState } from './game-model.ts'
import {
  GAME_SAVE_ENGINE_VERSION,
  GAME_SAVE_PAYLOAD_SCHEMA_VERSION,
  GAME_SAVE_ROOT_SEED,
  GAME_SAVE_RULE_PACK,
  GAME_SAVE_SCENARIO_HASH,
  GAME_SAVE_SCENARIO_ID,
  GameSaveRuntime,
  type SaveBackupStorage,
} from './game-save.ts'

class MemoryBackupStorage implements SaveBackupStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

let testDatabaseSequence = 0

function testDatabaseName(): string {
  testDatabaseSequence += 1
  return `koryto26-runtime-test-${testDatabaseSequence}`
}

async function withRuntime<T>(callback: (runtime: GameSaveRuntime, backup: MemoryBackupStorage) => Promise<T>): Promise<T> {
  const databaseName = testDatabaseName()
  const repository = new DexieSaveRepository({ databaseName })
  const backup = new MemoryBackupStorage()
  const runtime = new GameSaveRuntime({ repository, backupStorage: backup })
  try {
    return await callback(runtime, backup)
  } finally {
    runtime.close()
    await Dexie.delete(databaseName)
  }
}

test('runtime saves and loads GameState through the Dexie repository', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    await runtime.save(state)

    const loaded = await runtime.load()
    assert.deepEqual(loaded, state)
  })
})

test('real Dexie runtime recovers an older semantic state below a newer malformed envelope', async () => {
  const databaseName = testDatabaseName()
  const repository = new DexieSaveRepository({ databaseName })
  const runtime = new GameSaveRuntime({ repository, backupStorage: new MemoryBackupStorage() })
  const corruptor = new Dexie(databaseName)
  corruptor.version(1).stores({ records: '++id' })
  corruptor.version(2).stores({ records: '++id', metadata: '&key' })
  const validState = createInitialGameState()
  const malformedState = { ...validState, phase: 'not-a-phase' }
  const envelopeOptions = {
    engineVersion: 'mvp-1',
    scenarioPackHash: 'synthetic:mvp-1',
    rulePackVersion: 'ordinary-default',
    rootSeed: '260426',
    commands: validState.actions,
  } as const
  const validEnvelope = createSaveEnvelope({ ...envelopeOptions, gameDate: '2026-04-01', snapshot: validState as never })
  const malformedEnvelope = createSaveEnvelope({ ...envelopeOptions, gameDate: '2026-04-02', snapshot: malformedState as never })
  try {
    await repository.replace(validEnvelope)
    await corruptor.open()
    await corruptor.table('records').add({ envelope: malformedEnvelope })

    assert.deepEqual(await runtime.load(), validState)
  } finally {
    corruptor.close()
    runtime.close()
    await Dexie.delete(databaseName)
  }
})

test('two runtimes reject the stale writer and recover the shared latest state', async () => {
  const databaseName = testDatabaseName()
  const repositoryA = new DexieSaveRepository({ databaseName })
  const repositoryB = new DexieSaveRepository({ databaseName })
  const runtimeA = new GameSaveRuntime({ repository: repositoryA, backupStorage: new MemoryBackupStorage() })
  const runtimeB = new GameSaveRuntime({ repository: repositoryB, backupStorage: new MemoryBackupStorage() })
  const older = createInitialGameState()
  const newer = { ...older, actions: ['newer:import'] }
  try {
    await Promise.all([runtimeA.load(), runtimeB.load()])
    await runtimeB.save(newer)
    await assert.rejects(runtimeA.save(older), /stale/i)
    assert.equal(runtimeA.getConflictEpoch(), 1)
    assert.deepEqual(await runtimeA.recoverLatest(), newer)
    assert.deepEqual(await runtimeA.load(), newer)
  } finally {
    runtimeA.close()
    runtimeB.close()
    await Dexie.delete(databaseName)
  }
})

test('same-runtime concurrent saves commit in invocation order', async () => {
  await withRuntime(async (runtime) => {
    const first = createInitialGameState()
    const latest = { ...first, actions: ['latest:save'] }

    await Promise.all([runtime.save(first), runtime.save(latest)])

    assert.deepEqual(await runtime.load(), latest)
  })
})

test('import queued after an older save remains the latest persisted state', async () => {
  await withRuntime(async (runtime) => {
    const older = createInitialGameState()
    const imported = { ...older, actions: ['newer:import'] }
    const importedBytes = runtime.export(imported)

    await Promise.all([runtime.save(older), runtime.import(importedBytes)])

    assert.deepEqual(await runtime.load(), imported)
  })
})

test('load skips a newer checksum-valid but semantically malformed GameState', async () => {
  const validState = createInitialGameState()
  const valid = createSaveEnvelope({
    engineVersion: 'mvp-1', scenarioPackHash: 'synthetic:mvp-1', rulePackVersion: 'ordinary-default',
    gameDate: '2026-04-01', rootSeed: '260426', snapshot: validState as never, commands: validState.actions,
  })
    const malformedState = { ...validState, phase: 'not-a-phase' }
    const malformed = createSaveEnvelope({
      engineVersion: 'mvp-1',
      scenarioPackHash: 'synthetic:mvp-1',
      rulePackVersion: 'ordinary-default',
      gameDate: '2026-04-02',
      rootSeed: '260426',
      snapshot: malformedState as never,
      commands: malformedState.actions,
    })
  const runtime = new GameSaveRuntime({
    repository: {
      readAll: async () => [valid, malformed],
      replace: async () => {},
    },
    backupStorage: new MemoryBackupStorage(),
  })
  assert.deepEqual(await runtime.load(), validState)
})

test('save and export reject hostile accessors, proxies, and custom prototypes without reading them', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    let reads = 0
    const accessorState = Object.create(Object.getPrototypeOf(state), {
      ...Object.getOwnPropertyDescriptors(state),
      phase: { get: () => { reads += 1; throw new Error('hostile getter') }, enumerable: true },
    })
    const proxyState = new Proxy(state, {
      get() { reads += 1; throw new Error('hostile proxy getter') },
      ownKeys() { throw new Error('hostile proxy keys') },
    })
    const customState = Object.create({ inherited: true }, Object.getOwnPropertyDescriptors(state))

    assert.throws(() => runtime.export(accessorState), /GameState/)
    assert.throws(() => runtime.export(proxyState), /GameState/)
    assert.throws(() => runtime.export(customState), /GameState/)
    await assert.rejects(runtime.save(accessorState), /GameState/)
    await assert.rejects(runtime.save(proxyState), /GameState/)
    assert.equal(reads, 0)
  })
})

test('export rejects transparent top-level and nested GameState proxies', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    const transparentState = new Proxy(state, {})
    const transparentSelectedPartyIds = new Proxy(state.selectedPartyIds, {})
    const nestedProxyState = { ...state, selectedPartyIds: transparentSelectedPartyIds }

    assert.throws(() => runtime.export(transparentState), /GameState/)
    assert.throws(() => runtime.export(nestedProxyState), /GameState/)
  })
})

test('sanitizes valid imported state into fresh plain objects', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    const imported = await runtime.import(runtime.export(state))
    assert.notEqual(imported, state)
    assert.equal(Object.getPrototypeOf(imported), Object.prototype)
    assert.equal(Object.getPrototypeOf(imported.selectedPartyIds), Array.prototype)
  })
})

test('runtime export/import round trip persists the imported state', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    const bytes = runtime.export(state)

    const imported = await runtime.import(bytes)
    assert.deepEqual(imported, state)
    const document = decodeSave(bytes)
    assert.equal(document.format, 'koryto-save')
    assert.deepEqual(document.payload, {
      kind: 'GameState',
      schemaVersion: GAME_SAVE_PAYLOAD_SCHEMA_VERSION,
      engineVersion: GAME_SAVE_ENGINE_VERSION,
      scenarioPackId: GAME_SAVE_SCENARIO_ID,
      scenarioPackHash: GAME_SAVE_SCENARIO_HASH,
      rulePackVersion: GAME_SAVE_RULE_PACK,
      gameDate: '1993-02-02',
      rootSeed: GAME_SAVE_ROOT_SEED,
      state,
    })
  })
})

test('legacy payload schema v1 remains importable', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    const legacy = encodeSave({
      format: 'koryto-save',
      formatVersion: 1,
      payload: { kind: 'GameState', schemaVersion: 1, state: state as never },
    })

    assert.deepEqual(await runtime.import(legacy), state)
  })
})

test('current export rejects valid-checksum metadata drift without replacing the last save', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    await runtime.save(state)
    const current = decodeSave(runtime.export(state))
    const cases = [
      ['engineVersion', 'foreign-engine'],
      ['scenarioPackId', 'foreign-scenario'],
      ['scenarioPackHash', 'sha256:foreign'],
      ['rulePackVersion', 'foreign-rules'],
      ['rootSeed', '999'],
      ['gameDate', '2026-04-02'],
    ] as const
    for (const [field, value] of cases) {
      const incompatible = encodeSave({
        format: 'koryto-save',
        formatVersion: 1,
        payload: { ...current.payload, [field]: value },
      })
      await assert.rejects(runtime.import(incompatible), /verze enginu|scénář|pravidel|kořenový seed|datum/i)
      assert.deepEqual(await runtime.load(), state)
    }
  })
})

test('tampered import is rejected without replacing the last valid save', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    await runtime.save(state)
    const bytes = runtime.export({ ...state, actions: ['tampered:action'] })
    const tampered = Uint8Array.from(bytes)
    const marker = new TextEncoder().encode('tampered:action')
    const markerIndex = findBytes(tampered, marker)
    assert.notEqual(markerIndex, -1)
    tampered[markerIndex] = 'x'.charCodeAt(0)

    await assert.rejects(runtime.import(tampered), /CHECKSUM_MISMATCH|checksum/i)
    assert.deepEqual(await runtime.load(), state)
  })
})

test('legacy format v0 import migrates to v1 and creates a verified backup', async () => {
  await withRuntime(async (runtime, backup) => {
    const state = createInitialGameState()
    await runtime.save(state)
    const current = decodeSave(runtime.export(state))
    const legacy = encodeSave({ format: 'koryto-save', formatVersion: 0, payload: current.payload })

    const imported = await runtime.import(legacy)
    assert.deepEqual(imported, state)
    const backupText = backup.getItem('koryto26.save.backup.v1')
    assert.notEqual(backupText, null)
    const backupDocument = JSON.parse(backupText!) as { readonly formatVersion: number; readonly payload: unknown }
    assert.equal(backupDocument.formatVersion, 0)
    assert.deepEqual(backupDocument.payload, current.payload)
  })
})

test('unsupported import is rejected without changing the repository', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    await runtime.save(state)
    const current = decodeSave(runtime.export(state))
    const unsupported = new TextEncoder().encode(JSON.stringify({
      format: 'koryto-save',
      formatVersion: 99,
      payload: current.payload,
      checksum: current.checksum,
    }))

    await assert.rejects(runtime.import(unsupported), /UNSUPPORTED_VERSION|newer/i)
    assert.deepEqual(await runtime.load(), state)
  })
})

test('incomplete nested GameState import is rejected without replacing the last valid save', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    await runtime.save(state)
    const current = decodeSave(runtime.export(state))
    const incompleteState = { ...state } as Record<string, unknown>
    delete incompleteState.coalition
    const incomplete = encodeSave({
      format: 'koryto-save',
      formatVersion: 1,
      payload: { ...current.payload, state: incompleteState as never },
    })

    await assert.rejects(runtime.import(incomplete), /GameState|coalition/i)
    assert.deepEqual(await runtime.load(), state)
  })
})

test('malformed legislation event is rejected without replacing the last valid save', async () => {
  await withRuntime(async (runtime) => {
    const state = {
      ...createInitialGameState(),
      legislation: {
        events: [{}],
        budget: { deficit: 1, spending: 2, revenue: 3, events: ['signed'] },
      },
    }
    await runtime.save(createInitialGameState())
    const current = decodeSave(runtime.export(createInitialGameState()))
    const malformed = encodeSave({
      format: 'koryto-save',
      formatVersion: 1,
      payload: { ...current.payload, state: state as never },
    })

    await assert.rejects(runtime.import(malformed), /legislativ/i)
    assert.deepEqual(await runtime.load(), createInitialGameState())
  })
})

test('malformed budget event is rejected without replacing the last valid save', async () => {
  await withRuntime(async (runtime) => {
    const state = {
      ...createInitialGameState(),
      legislation: {
        events: [{ label: 'enacted', phase: 'president', rulePackId: 'ordinary-default' }],
        budget: { deficit: 1, spending: 2, revenue: 3, events: [{}]},
      },
    }
    await runtime.save(createInitialGameState())
    const current = decodeSave(runtime.export(createInitialGameState()))
    const malformed = encodeSave({
      format: 'koryto-save',
      formatVersion: 1,
      payload: { ...current.payload, state: state as never },
    })

    await assert.rejects(runtime.import(malformed), /legislativ/i)
    assert.deepEqual(await runtime.load(), createInitialGameState())
  })
})

test('malformed election result is rejected without replacing the last valid save', async () => {
  await withRuntime(async (runtime) => {
    const state = {
      ...createInitialGameState(),
      election: {
        electionId: 'election-2026-mvp',
        date: '2026-06-15',
        totalVotes: 100,
        seats: 20,
        results: [{}],
      },
    }
    await runtime.save(createInitialGameState())
    const current = decodeSave(runtime.export(createInitialGameState()))
    const malformed = encodeSave({
      format: 'koryto-save',
      formatVersion: 1,
      payload: { ...current.payload, state: state as never },
    })

    await assert.rejects(runtime.import(malformed), /volb/i)
    assert.deepEqual(await runtime.load(), createInitialGameState())
  })
})

test('impossible implementation date is rejected without replacing the last valid save', async () => {
  await withRuntime(async (runtime) => {
    const validState = createInitialGameState()
    await runtime.save(validState)
    const current = decodeSave(runtime.export(validState))
    const invalidState = {
      ...validState,
      implementation: { date: '2025-02-30', label: 'implemented' },
    }
    const invalid = encodeSave({
      format: 'koryto-save',
      formatVersion: 1,
      payload: { ...current.payload, state: invalidState as never },
    })

    await assert.rejects(runtime.import(invalid), /date|implementac/i)
    assert.deepEqual(await runtime.load(), validState)
  })
})

test('impossible election date is rejected without replacing the last valid save', async () => {
  await withRuntime(async (runtime) => {
    const validState = createInitialGameState()
    await runtime.save(validState)
    const current = decodeSave(runtime.export(validState))
    const invalidState = {
      ...validState,
      election: {
        electionId: 'election-2026-mvp',
        date: '2025-02-30',
        totalVotes: 100,
        seats: 20,
        results: [],
      },
    }
    const invalid = encodeSave({
      format: 'koryto-save',
      formatVersion: 1,
      payload: { ...current.payload, state: invalidState as never },
    })

    await assert.rejects(runtime.import(invalid), /date|volb/i)
    assert.deepEqual(await runtime.load(), validState)
  })
})

test('valid leap-day dates are accepted for implementation and election', async () => {
  await withRuntime(async (runtime) => {
    const state = {
      ...createInitialGameState(),
      implementation: { date: '2024-02-29', label: 'implemented' },
      election: {
        electionId: 'election-2024-mvp',
        date: '2024-02-29',
        totalVotes: 100,
        seats: 20,
        results: [],
      },
    }

    const imported = await runtime.import(runtime.export(state as never))
    assert.deepEqual(imported, state)
  })
})

test('migration rejects a backup that cannot be read back before replacement', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    await runtime.save(state)
    const current = decodeSave(runtime.export(state))
    const legacy = encodeSave({ format: 'koryto-save', formatVersion: 0, payload: current.payload })
    const backup: SaveBackupStorage = {
      setItem() {},
      getItem() { return null },
    }
    const guardedRuntime = new GameSaveRuntime({
      repository: (runtime as unknown as { repository: unknown }).repository as never,
      backupStorage: backup,
    })

    await assert.rejects(guardedRuntime.import(legacy), /backup|záloh/i)
    assert.deepEqual(await runtime.load(), state)
    guardedRuntime.close()
  })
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
