import assert from 'node:assert/strict'
import test from 'node:test'
import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { createEngineWorkerTransport, createTrustedAction, createApplicationIntegration } from '../../../packages/app-integration/src/index.ts'
import { createApplicationIntegration as createDirectApplication } from '../../../packages/app-integration/src/application.ts'
import { parseProjectionSnapshot } from '../../../packages/app-integration/src/projection.ts'
import type { MandateProjection, MandateIntent, MandateMode } from '../../../packages/engine-core/src/mandate-types.ts'
import { DexieSaveRepository } from '../../../packages/persistence/src/dexie.ts'
import { decodeSave, encodeSave } from '../../../packages/save-io/src/index.ts'
import { createWorkerBackedRuntime } from './worker-runtime.ts'
import { createEngineWorkerHandler } from './engine.worker.ts'
import { createInitialGameState, gameReducer, type GameState } from './game-model.ts'
import { GameSaveRuntime, gameSaveIdentity } from './game-save.ts'
import { replaySavedGame } from './game-replay.ts'

Dexie.dependencies.indexedDB = globalThis.indexedDB
Dexie.dependencies.IDBKeyRange = globalThis.IDBKeyRange
const seed = 260426, initialDate = '1993-02-02'
const headless = () => createWorkerBackedRuntime({ seed, initialDate, transport: createEngineWorkerTransport({ seed, initialDate }) })

function choose(c: MandateProjection) {
  const preferences: Partial<Record<MandateIntent, string>> = {
    budget: c.mode === 'crisis' ? 'prudent' : 'balanced', allocate: 'need',
    policy: c.levels.education < 2 ? 'education' : c.levels.investment < 2 ? 'investment' : 'maintain',
    amend: 'balanced', negotiate: 'birch:services', vote: 'submit', institution: c.stage === 'court' ? 'review' : 'accept',
    'respond-event': 'transparent', advance: 'month', communicate: 'facts', campaign: c.career.resources < 10 ? 'rest' : 'research',
    next: 'continue', election: 'run', 'form-government': 'birch:services', opposition: 'oversight',
  }
  const available = c.actions.find((a) => a.intent === 'respond-event' && a.choice === preferences[a.intent])
    ?? c.actions.find((a) => a.choice === preferences[a.intent])
  assert.ok(available, `Playable action missing in ${c.stage}`)
  return available
}

test('four long-game modes cross both application and Worker adapters with the same authoritative state', async () => {
  for (const mode of ['mandate', 'crisis', 'career', 'sandbox'] as const) {
    const handler = createEngineWorkerHandler(seed, initialDate)
    const listeners = new Set<(message: unknown) => void>()
    const browserTransport = {
      postMessage(message: unknown) { const response = handler.handle(message); for (const listener of listeners) listener(response) },
      subscribe(listener: (message: unknown) => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    }
    const first = createApplicationIntegration({ transport: createEngineWorkerTransport({ seed, initialDate }) })
    const second = createDirectApplication({ transport: browserTransport })
    try {
      let projection: MandateProjection | undefined
      for (let i = 0; i < 800; i += 1) {
        const selected = projection === undefined ? { intent: 'start' as const, choice: mode } : choose(projection)
        const action = createTrustedAction('campaign-action', selected.intent, selected.choice)
        const a = await first.dispatchAction(action), b = await second.dispatchAction(action)
        assert.equal(a.ok, true, JSON.stringify(a))
        assert.equal(b.ok, true, JSON.stringify(b))
        if (!a.ok || !b.ok) throw new Error('Unreachable rejection')
        assert.equal(a.value.stateHash, b.value.stateHash)
        assert.deepEqual(a.value.projection, b.value.projection)
        assert.equal(parseProjectionSnapshot(a.value.projection).ok, true)
        assert.equal(a.value.projection.campaign?.schemaVersion, 2)
        projection = a.value.projection.campaign as MandateProjection
        assert.ok(Object.isFrozen(projection.fiscal.budget))
        assert.equal(Object.hasOwn(projection, 'cohorts'), false)
        if (projection.phase === 'complete') break
      }
      assert.equal(projection?.phase, 'complete', `${mode} reaches a real ending`)
      assert.ok(projection.ending)
      assert.equal(projection.actions.length, 0)
      assert.ok(projection.history.length >= (mode === 'career' || mode === 'sandbox' ? 3 : 1))
      assert.equal(projection.economy.balance, projection.economy.taxRevenue - projection.economy.spending)
    } finally { first.close(); second.close() }
  }
})

test('version2 save identity, payload replay and cross-version tampering are enforced before persistence', async () => {
  const runtime = headless()
  const databaseName = 'koryto26-runtime-test-35001'
  const repository = new DexieSaveRepository({ databaseName })
  const backups = new Map<string, string>()
  const save = new GameSaveRuntime({ repository, backupStorage: { getItem: (key) => backups.get(key) ?? null, setItem: (key, value) => { backups.set(key, value) } },
    validateImportedState: async (state) => { const verifier = headless(); try { await replaySavedGame(verifier, state) } finally { verifier.close() } },
  })
  try {
    let state = createInitialGameState()
    for (let i = 0; i < 30; i += 1) {
      const c = runtime.getProjection()?.campaign as MandateProjection | undefined
      if (c?.round === 3) break
      const selected = c === undefined ? { intent: 'start' as const, choice: 'career' as MandateMode } : choose(c)
      const action = createTrustedAction('campaign-action', selected.intent, selected.choice)
      assert.equal(await runtime.dispatchAction(action), true)
      state = gameReducer(state, { type: 'campaign-commit', projection: runtime.getProjection()!.campaign!, action })
    }
    assert.equal(state.campaign?.schemaVersion, 2)
    assert.equal(gameSaveIdentity(state).engineVersion, 'mandate-2')
    assert.equal(gameSaveIdentity(state).scenarioPackId, 'fictional-mandate-2-career')
    const prior = runtime.getProjection()
    assert.equal(await runtime.dispatchAction(createTrustedAction('treasury-adjustment-requested', 100000)), false)
    assert.equal(runtime.getProjection(), prior)
    const bytes = save.export(state)
    const decoded = decodeSave(bytes)
    assert.equal((decoded.payload as { gameDate: string }).gameDate, state.campaign?.date)
    await save.save(state)
    assert.deepEqual(await save.import(bytes), state)
    const restored = headless()
    try { await replaySavedGame(restored, state); assert.deepEqual(restored.getProjection()?.campaign, prior?.campaign) }
    finally { restored.close() }
    const tampered = JSON.parse(new TextDecoder().decode(bytes))
    tampered.payload.state.campaign.schemaVersion = 1
    delete tampered.checksum
    await assert.rejects(() => save.import(encodeSave(tampered)))
    assert.deepEqual(await save.load(), state)
    const wrongMode = JSON.parse(new TextDecoder().decode(bytes))
    wrongMode.payload.state.actions[0] = 'campaign-v1:{"type":"campaign-action","intent":"start","choice":"crisis"}'
    delete wrongMode.checksum
    await assert.rejects(() => save.import(encodeSave(wrongMode)))
    assert.deepEqual(await save.load(), state)
    const hidden = structuredClone(prior) as any
    hidden.campaign.cohorts = [{ loyalty: 9999 }]
    assert.equal(parseProjectionSnapshot(hidden).ok, false)
  } finally { runtime.close(); save.close(); repository.close(); await Dexie.delete(databaseName) }
})

test('the original version1 campaign keeps its known outcome and checkpoint', async () => {
  const runtime = headless()
  try {
    let state: GameState = createInitialGameState()
    for (let i = 0; i < 70; i += 1) {
      const c = runtime.getProjection()?.campaign
      if (c?.phase === 'complete') break
      const preferences: Record<string, string> = { policy: 'investment', negotiate: 'birch:services', vote: 'submit', 'respond-event': 'transparent', advance: 'month', communicate: 'facts', next: 'continue', election: 'run' }
      const selected = c === undefined ? { intent: 'start' as const, choice: 'standard' }
        : c.actions.find((a) => a.intent === 'respond-event' && a.choice === 'transparent') ?? c.actions.find((a) => a.choice === preferences[a.intent])
      assert.ok(selected)
      const action = createTrustedAction('campaign-action', selected.intent, selected.choice)
      assert.equal(await runtime.dispatchAction(action), true)
      state = gameReducer(state, { type: 'campaign-commit', projection: runtime.getProjection()!.campaign!, action })
    }
    assert.equal(state.campaign?.schemaVersion, 1)
    assert.equal(state.campaign.checkpoint, 'MVP-6F8E44F9')
    assert.deepEqual(runtime.getProjection()?.campaign?.election?.votes, [7078, 1455, 1467])
    assert.equal(gameSaveIdentity(state).engineVersion, 'campaign-1')
  } finally { runtime.close() }
})
