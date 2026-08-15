import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createApplicationIntegration,
  createCommandEnvelope,
  createEngineWorkerTransport,
  createInitialWorkerRequest,
  createApp,
  type AppAction,
  type AppCommand,
  type ApplicationViewModel,
} from '../src/index.ts'

const runtime = () => createEngineWorkerTransport({
  seed: 0x26,
  initialDate: '2025-01-01',
  issuedAt: '2026-08-13T00:00:00.000Z',
})

test('maps a UI action to a typed worker command and returns the projected result', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })

  const result = await app.dispatchAction({ type: 'advance-requested', unit: 'day', amount: 3 })

  assert.equal(result.ok, true)
  assert.deepEqual(worker.receivedRequests().map((request) => ({
    sequence: request.sequence,
    command: request.command.type,
    payload: request.command.payload,
    expectedSequence: request.command.expectedSequence,
  })), [{
    sequence: 1,
    command: 'advance',
    payload: { unit: 'day', amount: 3 },
    expectedSequence: 0,
  }])
})

test('serializes concurrent actions into deterministic command and transport sequences', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })

  const results = await Promise.all([
    app.dispatchAction({ type: 'treasury-adjustment-requested', delta: 10 }),
    app.dispatchAction({ type: 'treasury-adjustment-requested', delta: 5 }),
  ])

  assert.equal(results.every((result) => result.ok), true)
  assert.deepEqual(worker.receivedRequests().map((request) => ({
    sequence: request.sequence,
    commandId: request.command.commandId,
    expectedSequence: request.command.expectedSequence,
    delta: request.command.payload.delta,
  })), [
    { sequence: 1, commandId: 'app-command-1', expectedSequence: 0, delta: 10 },
    { sequence: 2, commandId: 'app-command-2', expectedSequence: 1, delta: 5 },
  ])
})

test('projects the worker response into an explicit ready state for the UI', async () => {
  const app = createApplicationIntegration({ transport: runtime() })

  const result = await app.dispatchAction({ type: 'advance-requested', unit: 'month', amount: 1 })

  assert.equal(result.ok, true)
  if (result.ok) {
    assert.deepEqual(result.value.viewModel, {
      date: '2025-02-01',
      dayIndex: 31,
      month: 2,
      year: 2025,
      paused: false,
      treasury: 0,
      phase: 'briefing',
    })
    assert.equal(result.value.state.status, 'ready')
  }
  assert.equal(app.getState().status, 'ready')
})

test('maps the typed open-agenda intent and returns the verified phase', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })
  const result = await app.dispatchAction({ type: 'open-agenda-requested' })
  assert.equal(result.ok, true)
  assert.equal(worker.receivedRequests()[0]?.command.type, 'open-agenda')
  if (result.ok) assert.equal(result.value.viewModel.phase, 'agenda')
})

test('rejects malformed worker envelopes without throwing or mutating engine state', () => {
  const worker = runtime()
  const responses: unknown[] = []
  worker.subscribe((message) => responses.push(message))

  worker.postMessage(null as never)
  worker.postMessage({ command: 'bad' } as never)
  assert.equal(responses.length, 2)
  assert.deepEqual(responses.map((response) => (response as { kind: string; requestId: string; sequence: number }).kind), ['ErrorEnvelope', 'ErrorEnvelope'])
  assert.deepEqual(worker.receivedRequests(), [])
})

test('rejects duplicate and out-of-order transport identities before engine mutation', () => {
  const worker = runtime()
  const responses: unknown[] = []
  worker.subscribe((message) => responses.push(message))
  const command = (commandId: string, idempotencyKey: string, expectedSequence: number, delta: number) => createInitialWorkerRequest({
    requestId: commandId,
    sequence: expectedSequence + 1,
    command: createCommandEnvelope({ commandId, idempotencyKey, issuedAt: '2026-08-13T00:00:00.000Z', expectedSequence, type: 'adjust-treasury', payload: { delta } }),
  })

  const first = command('command-1', 'key-1', 0, 10)
  worker.postMessage(command('command-2', 'key-2', 1, 5))
  worker.postMessage(first)
  worker.postMessage(first)
  worker.postMessage(command('command-3', 'key-1', 1, 5))

  assert.deepEqual(responses.filter((response) => (response as { kind: string }).kind === 'ErrorEnvelope').map((response) => (response as { error: { code: string; message: string } }).error), [
    { code: 'OUT_OF_ORDER', message: 'Expected transport sequence 1, received 2.' },
    { code: 'DUPLICATE_REQUEST', message: 'The worker already received this request identity.' },
    { code: 'DUPLICATE_REQUEST', message: 'The worker already received this request identity.' },
  ])
  assert.deepEqual(worker.receivedRequests().map((request) => request.sequence), [1])
})

test('domain rejection consumes its transport sequence while preserving state', () => {
  const worker = runtime()
  const responses: unknown[] = []
  worker.subscribe((message) => responses.push(message))
  worker.postMessage(createInitialWorkerRequest({
    requestId: 'invalid-1',
    sequence: 1,
    command: createCommandEnvelope({ commandId: 'invalid-command', idempotencyKey: 'invalid-key', issuedAt: '2026-08-13T00:00:00.000Z', expectedSequence: 0, type: 'advance', payload: { unit: 'day', amount: 0 } }),
  }))
  worker.postMessage(createInitialWorkerRequest({
    requestId: 'valid-2',
    sequence: 2,
    command: createCommandEnvelope({ commandId: 'valid-command', idempotencyKey: 'valid-key', issuedAt: '2026-08-13T00:00:00.000Z', expectedSequence: 1, type: 'adjust-treasury', payload: { delta: 7 } }),
  }))

  assert.equal((responses[0] as { kind: string; error: { code: string } }).kind, 'ErrorEnvelope')
  assert.equal((responses[0] as { error: { code: string } }).error.code, 'COMMAND_REJECTED')
  assert.equal((responses[1] as { kind: string }).kind, 'ViewModelEnvelope')
  assert.equal((responses[1] as { viewModel: { treasury: number } }).viewModel.treasury, 7)
  assert.deepEqual(worker.receivedRequests().map((request) => request.sequence), [1, 2])
})

test('rejects an invalid command before it reaches the worker and enters an error state', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })
  const invalidAction = { type: 'advance-requested', unit: 'day', amount: 0 } as unknown as AppAction

  const result = await app.dispatchAction(invalidAction)

  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.error.code, 'INVALID_COMMAND')
  assert.equal(worker.receivedRequests().length, 0)
  assert.equal(app.getState().status, 'error')
})

test('does not leak canonical worker state through the view-model or application state', async () => {
  const app = createApplicationIntegration({ transport: runtime() })

  const result = await app.dispatchAction({ type: 'treasury-adjustment-requested', delta: 9 })

  assert.equal(result.ok, true)
  if (result.ok) {
    const viewModel = result.value.viewModel as ApplicationViewModel
    assert.equal('seed' in viewModel, false)
    assert.equal('schemaVersion' in viewModel, false)
    assert.equal('canonicalState' in result.value, false)
    assert.equal('state' in viewModel, false)
  }
  const state = app.getState() as unknown as Record<string, unknown>
  assert.equal('canonicalState' in state, false)
  assert.equal('seed' in state, false)
})

test('freezes the active response view-model and prevents state mutation', async () => {
  const app = createApplicationIntegration({ transport: runtime() })
  const result = await app.dispatchAction({ type: 'treasury-adjustment-requested', delta: 9 })

  assert.equal(result.ok, true)
  if (result.ok) {
    assert.equal(Object.isFrozen(result.value.viewModel), true)
    const currentState = app.getState()
    assert.equal(currentState.status, 'ready')
    if (currentState.status !== 'ready') return
    assert.equal(Object.isFrozen(currentState.viewModel), true)
    const viewModel = result.value.viewModel as { phase: string }
    let mutationThrew = false
    try { viewModel.phase = 'agenda' } catch { mutationThrew = true }
    assert.equal(mutationThrew, true)
    assert.equal(currentState.viewModel.phase, 'briefing')
  }
})

function verticalApp() {
  return createApp({
    seed: 0x26,
    startDate: '2025-01-01',
    historicalPack: { status: 'unavailable', reason: 'historical fixture not supplied' },
  })
}

function runVerticalSlice(app: ReturnType<typeof verticalApp>) {
  const commands: readonly AppCommand[] = [
    { type: 'open-agenda' },
    { type: 'open-negotiation' },
    { type: 'make-offer', offerId: 'offer-1', actorId: 'actor-1', subject: 'support', expiresOn: '2025-01-05' },
    { type: 'respond-to-offer', outcome: 'accepted' },
    { type: 'propose-legislation', proposalId: 'law-1', title: 'A transparent budget', kind: 'ordinary' },
    { type: 'advance-legislation' },
    { type: 'advance-time', days: 7 },
    { type: 'publish-media', mediaId: 'media-1', headline: 'Implementation begins' },
    { type: 'record-poll', pollId: 'poll-1', subjectId: 'player', share: 51, marginOfError: 2, sampleSize: 1000 },
    { type: 'start-election' },
    { type: 'resolve-election', winner: 'player', seats: 101 },
  ]
  return commands.map((command) => app.dispatch(command))
}

test('createApp traverses every vertical-slice phase with explicit simulated boundaries', () => {
  const app = verticalApp()
  const results = runVerticalSlice(app)

  assert.equal(results.every((result) => result.ok), true)
  const projection = app.getProjection()
  assert.equal(projection.phase, 'complete')
  assert.equal(projection.sequence, 11)
  assert.deepEqual(projection.historicalData, {
    status: 'open',
    reason: 'historical fixture not supplied',
  })
  assert.equal(projection.implementation.status, 'complete')
  assert.equal(projection.implementation.outcome, 'open')
  assert.equal(projection.media.items[0]?.truth, 'simulated')
  assert.equal(projection.polls.items[0]?.truth, 'simulated')
  assert.deepEqual(projection.election, { status: 'resolved', winner: 'player', seats: 101 })
})

test('createApp rejects invalid commands without advancing the phase or sequence', () => {
  const app = verticalApp()
  const before = app.getProjection()

  const result = app.dispatch({ type: 'advance-time', days: 0 })

  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.error.code, 'INVALID_COMMAND')
  assert.deepEqual(app.getProjection(), before)
})

test('createApp reports unresolved election outcomes as OPEN instead of inventing results', () => {
  const app = verticalApp()
  for (const command of [
    { type: 'open-agenda' },
    { type: 'open-negotiation' },
    { type: 'make-offer', offerId: 'offer-1', actorId: 'actor-1', subject: 'support', expiresOn: '2025-01-05' },
    { type: 'respond-to-offer', outcome: 'accepted' },
    { type: 'propose-legislation', proposalId: 'law-1', title: 'A transparent budget', kind: 'budget' },
    { type: 'advance-legislation' },
    { type: 'advance-time', days: 7 },
    { type: 'start-election' },
  ] satisfies readonly AppCommand[]) {
    assert.equal(app.dispatch(command).ok, true)
  }

  const result = app.dispatch({ type: 'resolve-election' })

  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.error.code, 'OPEN_DATA')
  assert.equal(app.getProjection().phase, 'election')
})

test('createApp returns deterministic, deeply frozen projections for equal command logs', () => {
  const first = verticalApp()
  const second = verticalApp()
  const firstResults = runVerticalSlice(first)
  const secondResults = runVerticalSlice(second)

  assert.deepEqual(firstResults, secondResults)
  assert.deepEqual(first.getProjection(), second.getProjection())
  assert.equal(Object.isFrozen(first.getProjection()), true)
  assert.equal(Object.isFrozen(first.getProjection().legislation.events), true)
  assert.equal(Object.isFrozen(first.getProjection().media.items), true)
})
