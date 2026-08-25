import assert from 'node:assert/strict'
import test from 'node:test'
import { Dexie } from 'dexie'
import 'fake-indexeddb/auto'

Dexie.dependencies.indexedDB = globalThis.indexedDB
Dexie.dependencies.IDBKeyRange = globalThis.IDBKeyRange

import { decodeSave, encodeSave } from '../../../packages/save-io/src/index.ts'
import { DexieSaveRepository } from '../../../packages/persistence/src/dexie.ts'
import { createInitialGameState } from './game-model.ts'
import { GameSaveRuntime, type SaveBackupStorage } from './game-save.ts'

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

test('runtime export/import round trip persists the imported state', async () => {
  await withRuntime(async (runtime) => {
    const state = createInitialGameState()
    const bytes = runtime.export(state)

    const imported = await runtime.import(bytes)
    assert.deepEqual(imported, state)
    assert.equal(decodeSave(bytes).format, 'koryto-save')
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

function findBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let index = 0; index <= haystack.length - needle.length; index += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) continue outer
    }
    return index
  }
  return -1
}
