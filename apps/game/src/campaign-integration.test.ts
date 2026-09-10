import assert from 'node:assert/strict'
import test from 'node:test'
import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { createApplicationIntegration, createEngineWorkerTransport, createTrustedAction, deserializeTrustedAction, serializeTrustedAction, type AppAction } from '../../../packages/app-integration/src/index.ts'
import { createApplicationIntegration as createDirectApplication } from '../../../packages/app-integration/src/application.ts'
import { parseProjectionSnapshot, type CampaignIntent, type CampaignProjection } from '../../../packages/app-integration/src/projection.ts'
import { DexieSaveRepository } from '../../../packages/persistence/src/dexie.ts'
import { decodeSave, encodeSave } from '../../../packages/save-io/src/index.ts'
import { createEngineWorkerHandler } from './engine.worker.ts'
import { createWorkerBackedRuntime, type WorkerBackedRuntime } from './worker-runtime.ts'
import { createInitialGameState, gameReducer, persistedActionSequence, type GameState } from './game-model.ts'
import { GameSaveRuntime } from './game-save.ts'
import { replaySavedGame } from './game-replay.ts'

Dexie.dependencies.indexedDB = globalThis.indexedDB
Dexie.dependencies.IDBKeyRange = globalThis.IDBKeyRange
const seed = 260426
const initialDate = '1993-02-02'

function headless(): WorkerBackedRuntime {
  return createWorkerBackedRuntime({ seed, initialDate, transport: createEngineWorkerTransport({ seed, initialDate }) })
}

async function commit(runtime: WorkerBackedRuntime, state: GameState, intent: CampaignIntent, choice: string): Promise<GameState> {
  const action = createTrustedAction('campaign-action', intent, choice)
  assert.equal(await runtime.dispatchAction(action), true, JSON.stringify(runtime.getState()))
  const projection = runtime.getProjection()?.campaign
  assert.ok(projection)
  return gameReducer(state, { type: 'campaign-commit', projection, action })
}

type Strategy = 'investment' | 'relief'
function nextChoice(campaign: CampaignProjection, strategy: Strategy): { intent: CampaignIntent; choice: string } {
  const preferred: Partial<Record<CampaignIntent, string>> = {
    policy: strategy, negotiate: strategy === 'investment' ? 'birch:services' : 'cinder:tax-relief', vote: 'submit',
    advance: 'month', 'respond-event': strategy === 'investment' ? 'transparent' : 'conceal',
    communicate: strategy === 'investment' ? 'facts' : 'campaign', next: 'continue', election: 'run',
  }
  const action = campaign.actions.find((action) => action.intent === 'respond-event' && action.choice === preferred[action.intent])
    ?? campaign.actions.find((action) => action.choice === preferred[action.intent])
  assert.ok(action, `No usable action in ${campaign.phase}: ${JSON.stringify(campaign.actions)}`)
  return action
}

async function complete(runtime: WorkerBackedRuntime, initial: GameState, strategy: Strategy): Promise<GameState> {
  let state = initial
  for (let step = 0; step < 100; step += 1) {
    const campaign = runtime.getProjection()?.campaign
    assert.ok(campaign)
    if (campaign.phase === 'complete') return state
    const action = nextChoice(campaign, strategy)
    state = await commit(runtime, state, action.intent, action.choice)
  }
  assert.fail('Campaign did not finish within 100 commands.')
}

test('campaign intents use the branded, finite serialization boundary without caller-supplied results', async () => {
  const action = createTrustedAction('campaign-action', 'policy', 'investment')
  assert.deepEqual(deserializeTrustedAction(serializeTrustedAction(action)), action)
  assert.throws(() => createTrustedAction('campaign-action', 'election', '42,35,23'))
  assert.throws(() => deserializeTrustedAction('{"type":"campaign-action","intent":"election","choice":"run","votes":[42,35,23]}'))
  let touched = 0
  const forged = { get type() { touched += 1; return 'campaign-action' } }
  for (const create of [createApplicationIntegration, createDirectApplication]) {
    const transport = createEngineWorkerTransport({ seed, initialDate })
    const app = create({ transport })
    assert.equal((await app.dispatchAction(forged)).ok, false)
    assert.equal(touched, 0)
    assert.equal(transport.receivedRequests().length, 0)
    app.close()
  }
})

test('both Worker adapters and application entrypoints agree, including rejection recovery', async () => {
  const handler = createEngineWorkerHandler(seed, initialDate)
  const listeners = new Set<(value: unknown) => void>()
  const browserTransport = {
    postMessage(message: unknown) { const response = handler.handle(message); for (const listener of listeners) listener(response) },
    subscribe(listener: (value: unknown) => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
  const first = createApplicationIntegration({ transport: createEngineWorkerTransport({ seed, initialDate }) })
  const second = createDirectApplication({ transport: browserTransport })
  for (const [intent, choice] of [['start', 'standard'], ['vote', 'submit'], ['policy', 'investment'], ['negotiate', 'birch:services'], ['vote', 'submit']] as const) {
    const action = createTrustedAction('campaign-action', intent, choice)
    const a = await first.dispatchAction(action)
    const b = await second.dispatchAction(action)
    assert.equal(a.ok, b.ok)
    if (a.ok && b.ok) {
      assert.equal(a.value.stateHash, b.value.stateHash)
      assert.deepEqual(a.value.projection, b.value.projection)
      assert.ok(Object.isFrozen(a.value.projection.campaign?.economy))
      assert.equal(parseProjectionSnapshot(a.value.projection).ok, true)
    }
  }
  first.close(); second.close()
})

test('new campaign strategies change real projected finances and elections; legacy commands cannot overwrite them', async () => {
  const outcomes: CampaignProjection[] = []
  for (const strategy of ['investment', 'relief'] as const) {
    const runtime = headless()
    try {
      let state = await commit(runtime, createInitialGameState(), 'start', 'standard')
      const initial = runtime.getProjection()
      assert.equal(await runtime.dispatchAction(createTrustedAction('treasury-adjustment-requested', 999999)), false)
      assert.equal(runtime.getProjection(), initial)
      assert.equal(await runtime.dispatchAction(createTrustedAction('synthetic-open-agenda')), false)
      assert.equal(runtime.getProjection(), initial)
      state = await complete(runtime, state, strategy)
      const campaign = runtime.getProjection()!.campaign!
      assert.equal(state.phase, 'complete')
      assert.equal(campaign.election!.seats.reduce((a, b) => a + b, 0), 100)
      assert.equal(campaign.election!.votes.reduce((a, b) => a + b, 0), 10000)
      assert.notEqual(campaign.economy, initial!.campaign!.economy)
      assert.equal(campaign.economy.taxRevenue - campaign.economy.spending, campaign.economy.balance)
      assert.equal(campaign.actions.length, 0)
      outcomes.push(campaign)
      const restored = headless()
      try {
        await replaySavedGame(restored, state)
        assert.deepEqual(restored.getProjection()?.campaign, campaign, 'Rejected transport slots must not alter saved campaign outcomes.')
      } finally { restored.close() }
    } finally { runtime.close() }
  }
  assert.notDeepEqual(outcomes[0].economy, outcomes[1].economy)
  assert.notDeepEqual(outcomes[0].election!.votes, outcomes[1].election!.votes)
})

test('save export/import and cold replay preserve exact choice payloads and game date; bad replay never replaces valid save', async () => {
  const databaseName = 'koryto26-runtime-test-34001'
  const repository = new DexieSaveRepository({ databaseName })
  const storage = new Map<string, string>()
  const save = new GameSaveRuntime({ repository, backupStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => { storage.set(key, value) } },
    validateImportedState: async (state) => { const verifier = headless(); try { await replaySavedGame(verifier, state) } finally { verifier.close() } },
  })
  const runtime = headless()
  try {
    let state = await commit(runtime, createInitialGameState(), 'start', 'standard')
    state = await commit(runtime, state, 'policy', 'relief')
    state = await commit(runtime, state, 'negotiate', 'cinder:tax-relief')
    state = await commit(runtime, state, 'vote', 'submit')
    const campaign = runtime.getProjection()!.campaign!
    const eventAction = campaign.actions.find((action) => action.intent === 'respond-event')
    if (eventAction) state = await commit(runtime, state, 'respond-event', 'conceal')
    state = await commit(runtime, state, 'advance', 'month')
    const bytes = save.export(state)
    const payload = decodeSave(bytes).payload as { gameDate: string }
    assert.equal(payload.gameDate, state.campaign!.date)
    assert.equal(persistedActionSequence(state.actions[1])[0].type, 'campaign-action')
    assert.match(state.actions[1], /"choice":"relief"/)
    await save.save(state)
    assert.deepEqual(await save.load(), state)
    assert.deepEqual(await save.import(bytes), state)
    const restored = headless()
    try {
      await replaySavedGame(restored, state)
      assert.deepEqual(restored.getProjection()?.campaign, runtime.getProjection()?.campaign)
      const finalA = await complete(runtime, state, 'relief')
      const finalB = await complete(restored, state, 'relief')
      assert.deepEqual(finalA, finalB)
      assert.deepEqual(runtime.getProjection()?.campaign, restored.getProjection()?.campaign)
    } finally { restored.close() }
    const tampered = JSON.parse(new TextDecoder().decode(bytes))
    tampered.payload.state.actions[1] = 'campaign-v1:{"type":"campaign-action","intent":"policy","choice":"investment"}'
    delete tampered.checksum
    const corrupt = encodeSave(tampered)
    await assert.rejects(() => save.import(corrupt))
    assert.deepEqual(await save.load(), state)
    await assert.rejects(() => save.import(new TextEncoder().encode('{"invalid":true}')))
    assert.deepEqual(await save.load(), state)
  } finally {
    runtime.close(); save.close(); repository.close(); await Dexie.delete(databaseName)
  }
})

test('campaign projection validation rejects hidden fields and inconsistent command echoes', async () => {
  const runtime = headless()
  try {
    await commit(runtime, createInitialGameState(), 'start', 'standard')
    const projection = runtime.getProjection()!
    const hidden = structuredClone(projection) as any
    hidden.campaign.latentPreferences = [1, 2, 3]
    assert.equal(parseProjectionSnapshot(hidden).ok, false)
    const wrongDate = structuredClone(projection) as any
    wrongDate.campaign.date = '1999-01-01'
    assert.equal(parseProjectionSnapshot(wrongDate).ok, false)
    const wrongIntent = structuredClone(projection) as any
    wrongIntent.events[0].choice = 'force-win'
    assert.equal(parseProjectionSnapshot(wrongIntent).ok, false)
  } finally { runtime.close() }
})
