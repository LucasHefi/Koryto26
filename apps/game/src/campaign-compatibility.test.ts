import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { createEngineWorkerTransport, createTrustedAction } from '../../../packages/app-integration/src/index.ts'
import { runSimulation, type SimulationPlan, type SimulationTraceEntry } from '../../../packages/app-integration/src/simulation.ts'
import type { CampaignProjection, GameMode } from '../../../packages/engine-core/src/game-campaign.ts'
import { DexieSaveRepository } from '../../../packages/persistence/src/dexie.ts'
import type { SaveRepository } from '../../../packages/persistence/src/index.ts'
import { decodeSave, encodeSave, type JsonObject, type JsonValue } from '../../../packages/save-io/src/index.ts'
import { createEngineWorkerHandler } from './engine.worker.ts'
import { createInitialGameState, gameReducer, type GameState } from './game-model.ts'
import { replaySavedGame } from './game-replay.ts'
import { GAME_SAVE_BACKUP_KEY, GameSaveRuntime, gameSaveIdentity } from './game-save.ts'
import { createWorkerBackedRuntime, type WorkerBackedRuntime } from './worker-runtime.ts'

Dexie.dependencies.indexedDB = globalThis.indexedDB
Dexie.dependencies.IDBKeyRange = globalThis.IDBKeyRange

const directory = new URL('../../../tests/golden-replays/campaign-v1-v2/', import.meta.url)
const modes = ['standard', 'mandate', 'crisis', 'career', 'sandbox'] as const
const positionNames = ['midgame', 'terminal'] as const
const origin = { seed: 260426, initialDate: '1993-02-02' }
// Changing historical expectations requires an explicit fixture review, including this pin.
const manifestSha256 = 'b23e09ba9dcba6700bc54bb173b906ab63775065c217adb798ce1f1dbf4855ca'
const sourceFingerprint = '2f5fc3bf2abbef6824bcb3c1fcc004ec717945a510166307f5e1890ea5598c59'
const bytesAt = (path: string): Buffer => readFileSync(new URL(path, directory))
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

interface FileIdentity { readonly path: string; readonly bytes: number; readonly sha256: string }
interface Position {
  readonly actionCount: number
  readonly description: string
  readonly stateHash: string
  readonly projection: CampaignProjection
  readonly state: GameState
  readonly identity: JsonObject
  readonly save: FileIdentity
}
interface Fixture {
  readonly schemaVersion: 1
  readonly provenance: 'simulated'
  readonly mode: GameMode
  readonly origin: typeof origin
  readonly plan: SimulationPlan
  readonly trace: readonly SimulationTraceEntry[]
  readonly positions: Readonly<Record<typeof positionNames[number], Position>>
}
interface Manifest {
  readonly schemaVersion: 1
  readonly provenance: 'simulated'
  readonly origin: typeof origin
  readonly modes: readonly GameMode[]
  readonly capture: { readonly sourceFileCount: number; readonly sourceFingerprint: string }
  readonly files: readonly FileIdentity[]
}

// These are repository-owned frozen data, checked against the pinned manifest below.
const manifest: Manifest = JSON.parse(bytesAt('manifest.json').toString('utf8'))
const fixtures: readonly Fixture[] = modes.map((mode) => JSON.parse(bytesAt(`${mode}.json`).toString('utf8')))

function backupStorage() {
  const entries = new Map<string, string>()
  return { entries, getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value) } }
}

function runtimeFor(route: 'headless' | 'worker', fixture: Fixture): WorkerBackedRuntime {
  if (route === 'headless') return createWorkerBackedRuntime({ ...fixture.origin,
    transport: createEngineWorkerTransport(fixture.origin) })
  const handler = createEngineWorkerHandler(fixture.origin.seed, fixture.origin.initialDate)
  const listeners = new Set<(message: unknown) => void>()
  return createWorkerBackedRuntime({ ...fixture.origin, transport: {
    postMessage(message: unknown) {
      const response = handler.handle(structuredClone(message))
      if (response !== undefined) for (const listener of listeners) listener(structuredClone(response))
    },
    subscribe(listener: (message: unknown) => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    close() { listeners.clear() },
  } })
}

function assertPosition(runtime: WorkerBackedRuntime, state: GameState, expected: Position): void {
  const actual = runtime.getState()
  assert.equal(actual.status, 'ready')
  if (actual.status !== 'ready') throw new Error('Expected an accepted Worker response')
  assert.equal(actual.stateHash, expected.stateHash)
  assert.equal(actual.date, expected.projection.date)
  assert.deepEqual(runtime.getProjection()?.campaign, expected.projection)
  assert.deepEqual(state, expected.state)
}

function assertExport(save: GameSaveRuntime, state: GameState, expected: Position): void {
  const actual = save.export(state)
  assert.deepEqual(Buffer.from(actual), bytesAt(expected.save.path), expected.save.path)
  assert.equal(actual.byteLength, expected.save.bytes)
  assert.equal(sha256(actual), expected.save.sha256)
  const document = decodeSave(actual)
  const { state: exportedState, ...identity } = document.payload
  assert.deepEqual(exportedState, expected.state)
  assert.deepEqual({ format: document.format, formatVersion: document.formatVersion, ...identity }, expected.identity)
  for (const [key, value] of Object.entries(gameSaveIdentity(state))) assert.equal(value, expected.identity[key])
}

async function replayActions(runtime: WorkerBackedRuntime, fixture: Fixture, initial: GameState,
  start: number, end: number, save: GameSaveRuntime): Promise<GameState> {
  let state = initial
  for (let index = start; index < end; index += 1) {
    const selected = fixture.plan.actions[index]
    const action = createTrustedAction('campaign-action', selected.intent, selected.choice)
    assert.equal(await runtime.dispatchAction(action), true, `${fixture.mode} action ${index}`)
    const actual = runtime.getState()
    assert.equal(actual.status, 'ready')
    if (actual.status !== 'ready') throw new Error('Expected an accepted Worker response')
    assert.deepEqual({ index, ...selected, stateHash: actual.stateHash, date: actual.date }, fixture.trace[index])
    const projection = runtime.getProjection()?.campaign
    assert.ok(projection)
    state = gameReducer(state, { type: 'campaign-commit', projection, action })
    for (const name of positionNames) {
      const expected = fixture.positions[name]
      if (expected.actionCount === index + 1) {
        assertPosition(runtime, state, expected)
        assertExport(save, state, expected)
      }
    }
  }
  return state
}

test('the original campaign archive has pinned provenance, all 15 exact data files and consistent checkpoints', () => {
  assert.equal(sha256(bytesAt('manifest.json')), manifestSha256)
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.provenance, 'simulated')
  assert.deepEqual(manifest.origin, origin)
  assert.deepEqual(manifest.modes, modes)
  assert.equal(manifest.capture.sourceFileCount, 793)
  assert.equal(manifest.capture.sourceFingerprint, sourceFingerprint)
  const paths = modes.flatMap((mode) => [`${mode}.json`, ...positionNames.map((name) => `${mode}.${name}.koryto`)]).sort()
  assert.deepEqual(manifest.files.map((file) => file.path), paths)
  assert.deepEqual(readdirSync(directory).sort(), [...paths, 'README.md', 'manifest.json'].sort())
  for (const file of manifest.files) {
    const bytes = bytesAt(file.path)
    assert.equal(bytes.length, file.bytes, file.path)
    assert.equal(sha256(bytes), file.sha256, file.path)
  }
  for (const [index, fixture] of fixtures.entries()) {
    assert.equal(fixture.schemaVersion, 1)
    assert.equal(fixture.provenance, 'simulated')
    assert.equal(fixture.mode, modes[index])
    assert.deepEqual(fixture.origin, origin)
    assert.deepEqual({ seed: fixture.plan.seed, initialDate: fixture.plan.initialDate }, origin)
    assert.equal(fixture.plan.schemaVersion, 1)
    assert.deepEqual(fixture.plan.actions[0], { intent: 'start', choice: fixture.mode })
    assert.deepEqual(fixture.trace.map(({ index: actionIndex, intent, choice }, expectedIndex) => {
      assert.equal(actionIndex, expectedIndex)
      return { intent, choice }
    }), fixture.plan.actions)
    assert.equal(fixture.positions.terminal.actionCount, fixture.plan.actions.length)
    assert.ok(fixture.positions.midgame.actionCount > 1)
    assert.ok(fixture.positions.midgame.actionCount < fixture.positions.terminal.actionCount)
    assert.equal(fixture.positions.midgame.projection.round, fixture.mode === 'standard' ? 2
      : fixture.mode === 'career' || fixture.mode === 'sandbox' ? 18 : 6)
    assert.equal(fixture.positions.midgame.projection.phase, 'media')
    assert.equal(fixture.plan.actions[fixture.positions.midgame.actionCount - 1].intent, 'advance')
    assert.equal(fixture.positions.terminal.projection.phase, 'complete')
    assert.deepEqual(fixture.positions.terminal.projection.actions, [])
    for (const name of positionNames) {
      const point = fixture.positions[name]
      assert.equal(point.projection.schemaVersion, fixture.mode === 'standard' ? 1 : 2)
      if (point.projection.schemaVersion === 2) assert.equal(point.projection.mode, fixture.mode)
      assert.equal(point.state.actions.length, point.actionCount)
      assert.equal(point.stateHash, fixture.trace[point.actionCount - 1].stateHash)
      assert.equal(point.projection.date, fixture.trace[point.actionCount - 1].date)
      assert.equal(point.save.path, `${fixture.mode}.${name}.koryto`)
      assert.deepEqual(point.save, manifest.files.find((file) => file.path === point.save.path))
    }
  }
  assert.equal(fixtures[0].positions.terminal.state.campaign?.checkpoint, 'MVP-6F8E44F9')
  assert.deepEqual(fixtures[0].positions.terminal.projection.election?.votes, [7078, 1455, 1467])
})

for (const fixture of fixtures) {
  test(`${fixture.mode}: simulation and headless/Worker-handler transports preserve the complete frozen trace and both exports`, async () => {
    const report = await runSimulation(fixture.plan)
    assert.deepEqual(report, { schemaVersion: 1, provenance: 'simulated', plan: fixture.plan,
      status: 'completed', trace: fixture.trace, projection: fixture.positions.terminal.projection })
    const midpointReport = await runSimulation({ ...fixture.plan, actions: fixture.plan.actions.slice(0, fixture.positions.midgame.actionCount) })
    assert.equal(midpointReport.status, 'paused')
    assert.deepEqual(midpointReport.trace, fixture.trace.slice(0, fixture.positions.midgame.actionCount))
    assert.deepEqual(midpointReport.projection, fixture.positions.midgame.projection)
    for (const route of ['headless', 'worker'] as const) {
      const runtime = runtimeFor(route, fixture)
      const save = new GameSaveRuntime({ databaseName: 'koryto26-runtime-test-39000', backupStorage: backupStorage() })
      try {
        const state = await replayActions(runtime, fixture, createInitialGameState(), 0, fixture.plan.actions.length, save)
        assertPosition(runtime, state, fixture.positions.terminal)
      } finally { runtime.close(); save.close() }
    }
  })
}

function jsonObject(value: JsonValue): JsonObject {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value))
  return value as JsonObject
}

function invalidImports(bytes: Uint8Array): readonly { readonly label: string; readonly bytes: Uint8Array; readonly reachesReplay: boolean }[] {
  const document = decodeSave(bytes)
  const payload = document.payload
  const state = jsonObject(payload.state)
  const campaign = jsonObject(state.campaign)
  assert.ok(Array.isArray(state.actions))
  const encode = (changed: JsonObject) => encodeSave({ format: document.format, formatVersion: document.formatVersion, payload: changed })
  // Recompute the outer checksum: these must fail semantic validation, not merely byte integrity.
  return [
    ...['engineVersion', 'scenarioPackId', 'scenarioPackHash', 'rulePackVersion', 'rootSeed'].map((field) => ({
      label: field, bytes: encode({ ...payload, [field]: `${String(payload[field])}-wrong` }), reachesReplay: false,
    })),
    { label: 'checkpoint', bytes: encode({ ...payload, state: { ...state, campaign: { ...campaign, checkpoint: 'MVP-00000000' } } }), reachesReplay: true },
    { label: 'truncated action log', bytes: encode({ ...payload, state: { ...state, actions: state.actions.slice(0, -1) } }), reachesReplay: true },
  ]
}

for (const [fixtureIndex, fixture] of fixtures.entries()) for (const [positionIndex, name] of positionNames.entries()) {
  test(`${fixture.mode} ${name}: import verifies before commit, rejects tampering, and cold restore reaches the fixed ending`, async () => {
    const point = fixture.positions[name]
    const bytes = bytesAt(point.save.path)
    const databaseName = `koryto26-runtime-test-${39010 + fixtureIndex * 2 + positionIndex}`
    const repository = new DexieSaveRepository({ databaseName })
    const backups = backupStorage()
    const events: string[] = []
    let permitCommit = true
    const guarded: SaveRepository = {
      readAll: () => repository.readAll(),
      readSnapshot: () => repository.readSnapshot(),
      replace: async () => { assert.fail('Import must use a conditional commit') },
      commit: (envelope, revision, checksum) => {
        events.push('commit')
        assert.equal(permitCommit, true, 'Fresh replay must finish before persistence')
        return repository.commit(envelope, revision, checksum)
      },
    }
    let beforeImport = await repository.readSnapshot()
    const save = new GameSaveRuntime({ repository: guarded, backupStorage: backups,
      validateImportedState: async (state) => {
        events.push('replay-start')
        assert.deepEqual(await repository.readSnapshot(), beforeImport)
        const verifier = runtimeFor('worker', fixture)
        try {
          await replaySavedGame(verifier, state)
          assert.deepEqual(await repository.readSnapshot(), beforeImport)
          events.push('replay-ok')
          permitCommit = true
        } finally { verifier.close() }
      },
    })
    try {
      await save.save(fixture.positions.midgame.state)
      beforeImport = await repository.readSnapshot()
      events.length = 0
      permitCommit = false
      assert.deepEqual(await save.import(bytes), point.state)
      assert.deepEqual(events, ['replay-start', 'replay-ok', 'commit'])
      assert.equal((await repository.readSnapshot()).revision, beforeImport.revision + 1)
      assert.deepEqual(await save.load(), point.state)
      assertExport(save, point.state, point)
      const importedBackup = backups.getItem(GAME_SAVE_BACKUP_KEY)
      assert.ok(importedBackup !== null)
      assert.deepEqual(JSON.parse(importedBackup), decodeSave(bytes))

      beforeImport = await repository.readSnapshot()
      const noVerifier = new GameSaveRuntime({ repository, backupStorage: backups })
      try { await assert.rejects(() => noVerifier.import(bytes), /ověření historie/) }
      finally { noVerifier.close() }
      assert.deepEqual(await repository.readSnapshot(), beforeImport)
      for (const invalid of invalidImports(bytes)) {
        events.length = 0
        permitCommit = false
        await assert.rejects(() => save.import(invalid.bytes), invalid.label)
        assert.deepEqual(events, invalid.reachesReplay ? ['replay-start'] : [], invalid.label)
        assert.deepEqual(await repository.readSnapshot(), beforeImport, invalid.label)
        assert.deepEqual(await save.load(), point.state, invalid.label)
        // Legacy migration backs up the incoming document before semantic validation.
        assert.deepEqual([...backups.entries.keys()], [GAME_SAVE_BACKUP_KEY], invalid.label)
        const rejectedBackup = backups.getItem(GAME_SAVE_BACKUP_KEY)
        assert.ok(rejectedBackup !== null, invalid.label)
        assert.deepEqual(JSON.parse(rejectedBackup), decodeSave(invalid.bytes), invalid.label)
      }

      save.close()
      repository.close()
      const coldRepository = new DexieSaveRepository({ databaseName })
      const coldSave = new GameSaveRuntime({ repository: coldRepository, backupStorage: backups })
      const coldRuntime = runtimeFor('worker', fixture)
      try {
        const restored = await coldSave.load()
        assert.deepEqual(restored, point.state)
        assert.ok(restored)
        await replaySavedGame(coldRuntime, restored)
        assertPosition(coldRuntime, restored, point)
        const completed = await replayActions(coldRuntime, fixture, restored, point.actionCount, fixture.plan.actions.length, coldSave)
        assertPosition(coldRuntime, completed, fixture.positions.terminal)
        assertExport(coldSave, completed, fixture.positions.terminal)
        await coldSave.save(completed)
        assert.deepEqual(await coldSave.load(), fixture.positions.terminal.state)
      } finally { coldRuntime.close(); coldSave.close(); coldRepository.close() }
    } finally { save.close(); repository.close(); await Dexie.delete(databaseName) }
  })
}
