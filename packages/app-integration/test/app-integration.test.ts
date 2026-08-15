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
  assert.deepEqual(worker.receivedRequests().map((request) => {
    if (request.command.type !== 'adjust-treasury') throw new Error('Expected adjust-treasury command.')
    return {
      sequence: request.sequence,
      commandId: request.command.commandId,
      expectedSequence: request.command.expectedSequence,
      delta: request.command.payload.delta,
    }
  }), [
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

test('rejects malformed wire negotiation input without advancing worker ledger', () => {
  const worker = runtime()
  const before = worker.receivedRequests()
  const messages: unknown[] = []
  const unsubscribe = worker.subscribe((message) => messages.push(message))
  worker.postMessage({
    protocolVersion: 1, kind: 'EngineCommandRequest', requestId: 'invalid-offer', sequence: 1,
    command: {
      schemaVersion: 1, kind: 'EngineCommand', commandId: 'invalid-offer-command', idempotencyKey: 'invalid-offer-key',
      issuedAt: '2026-08-13T00:00:00.000Z', expectedSequence: 0, type: 'make-offer',
      payload: { offerId: ' ', actorId: 'party:river', subject: 'support', expiresOn: '2025-01-05' },
    },
  })
  unsubscribe()
  assert.deepEqual(worker.receivedRequests(), before)
  assert.equal(messages.length, 1)
  assert.equal((messages[0] as { readonly kind: string }).kind, 'ErrorEnvelope')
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

test('rejects malformed response actions without throwing or reaching the worker', async () => {
  const malformedActions: readonly unknown[] = [
    { type: 'respond-to-offer-requested' },
    { type: 'respond-to-offer-requested', offerId: null },
    { type: 'respond-to-offer-requested', offerId: 42 },
  ]

  for (const malformed of malformedActions) {
    const worker = runtime()
    const app = createApplicationIntegration({ transport: worker })
    const result = await app.dispatchAction(malformed as AppAction)

    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.error.code, 'INVALID_COMMAND')
      assert.equal(result.state.status, 'error')
      assert.equal(result.state.sequence, 0)
    }
    assert.equal(app.getState().status, 'error')
    assert.equal(worker.receivedRequests().length, 0)
  }
})

test('rejects null and primitive application actions without throwing or advancing state', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })

  for (const malformed of [null, 42]) {
    const result = await app.dispatchAction(malformed as unknown as AppAction)
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.error.code, 'INVALID_COMMAND')
      assert.equal(result.state.status, 'error')
      assert.equal(result.state.sequence, 0)
    }
    const state = app.getState()
    assert.equal(state.status, 'error')
    if (state.status === 'error') assert.equal(state.sequence, 0)
    assert.equal(worker.receivedRequests().length, 0)
  }
})

test('rejects unknown, cyclic, and inherited application actions without mutation', async () => {
  const cyclic = { type: 'open-agenda-requested' } as Record<string, unknown>
  cyclic.self = cyclic

  const inheritedOffer = Object.create({ offerId: 'offer-1' }) as Record<string, unknown>
  inheritedOffer.type = 'respond-to-offer-requested'

  const symbolExtra = { type: 'open-agenda-requested' } as Record<string | symbol, unknown>
  symbolExtra[Symbol('unexpected')] = true

  const malformedActions: readonly unknown[] = [
    { type: 'unsupported-action' },
    { type: 'open-agenda-requested', unexpected: true },
    symbolExtra,
    cyclic,
    inheritedOffer,
  ]

  for (const malformed of malformedActions) {
    const worker = runtime()
    const app = createApplicationIntegration({ transport: worker })
    const result = await app.dispatchAction(malformed as AppAction)

    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.error.code, 'INVALID_COMMAND')
      assert.equal(result.state.status, 'error')
      assert.equal(result.state.sequence, 0)
    }
    assert.equal(app.getState().status, 'error')
    assert.equal(worker.receivedRequests().length, 0)
  }
})

test('accepts a valid null-prototype application action', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })
  const action = Object.create(null) as { type: 'open-agenda-requested' }
  action.type = 'open-agenda-requested'

  const result = await app.dispatchAction(action)

  assert.equal(result.ok, true)
  assert.equal(worker.receivedRequests().length, 1)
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

test('deeply freezes the active negotiation view-model projection', async () => {
  const app = createApplicationIntegration({ transport: runtime() })
  await app.dispatchAction({ type: 'open-agenda-requested' })
  await app.dispatchAction({ type: 'open-negotiation-requested' })
  await app.dispatchAction({ type: 'make-offer-requested', offerId: 'offer-1', actorId: 'party:river', subject: 'support', expiresOn: '2025-01-05' })

  const result = await app.dispatchAction({ type: 'respond-to-offer-requested', offerId: 'offer-1' })

  assert.equal(result.ok, true)
  if (!result.ok) return
  const viewModel: ApplicationViewModel = result.value.viewModel
  if (viewModel.scenario === undefined || viewModel.negotiation === undefined || viewModel.negotiation.offer === undefined || viewModel.negotiation.resolution === undefined) return
  const scenario = viewModel.scenario
  const negotiation = viewModel.negotiation
  assert.equal(Object.isFrozen(viewModel), true)
  assert.equal(Object.isFrozen(viewModel.scenario), true)
  assert.equal(Object.isFrozen(viewModel.scenario.parties), true)
  assert.equal(Object.isFrozen(viewModel.scenario.parties[0]), true)
  assert.equal(Object.isFrozen(viewModel.negotiation), true)
  assert.equal(Object.isFrozen(viewModel.negotiation.offer), true)
  assert.equal(Object.isFrozen(viewModel.negotiation.resolution), true)

  assertMutationThrows(() => { Object.defineProperty(viewModel, 'phase', { value: 'agenda' }) })
  assertMutationThrows(() => { Object.defineProperty(scenario, 'title', { value: 'mutated' }) })
  assertMutationThrows(() => { Object.defineProperty(scenario.parties, '0', { value: { label: 'mutated' } }) })
  assertMutationThrows(() => { Object.defineProperty(scenario.parties[0], 'label', { value: 'mutated' }) })
  assertMutationThrows(() => { Object.defineProperty(negotiation, 'status', { value: 'open' }) })
  assertMutationThrows(() => { Object.defineProperty(negotiation.offer, 'offerId', { value: 'mutated' }) })
  assertMutationThrows(() => { Object.defineProperty(negotiation.resolution, 'reason', { value: 'mutated' }) })
  assert.equal(viewModel.phase, 'negotiation')
  assert.equal(viewModel.negotiation.offer.offerId, 'offer-1')
})

test('keeps the active worker and application negotiation projection narrow', async () => {
  const worker = runtime()
  const responses: unknown[] = []
  worker.subscribe((message) => responses.push(message))
  const app = createApplicationIntegration({ transport: worker })

  await app.dispatchAction({ type: 'open-agenda-requested' })
  await app.dispatchAction({ type: 'open-negotiation-requested' })
  await app.dispatchAction({ type: 'make-offer-requested', offerId: 'offer-1', actorId: 'party:river', subject: 'support', expiresOn: '2025-01-05' })
  const result = await app.dispatchAction({ type: 'respond-to-offer-requested', offerId: 'offer-1' })

  assert.equal(result.ok, true)
  const workerView = (responses.at(-1) as { readonly viewModel: Record<string, unknown> }).viewModel
  const applicationView = result.ok ? result.value.viewModel as unknown as Record<string, unknown> : undefined
  for (const view of [workerView, applicationView]) {
    if (view === undefined) throw new Error('Expected an active application negotiation view.')
    const negotiation = view.negotiation as Record<string, unknown>
    const offer = negotiation.offer as Record<string, unknown>
    const resolution = negotiation.resolution as Record<string, unknown>
    assert.deepEqual(Object.keys(view).sort(), ['date', 'dayIndex', 'month', 'negotiation', 'paused', 'phase', 'scenario', 'treasury', 'year'])
    assert.deepEqual(Object.keys(negotiation).sort(), ['offer', 'resolution', 'status'])
    assert.deepEqual(Object.keys(offer).sort(), ['actorId', 'expiresOn', 'offerId', 'subject'])
    assert.deepEqual(Object.keys(resolution).sort(), ['offerId', 'outcome', 'reason', 'supportEffect'])
    assert.equal('issuedDayIndex' in offer, false)
  }
})

function assertMutationThrows(action: () => void): void {
  let threw = false
  try { action() } catch { threw = true }
  assert.equal(threw, true)
}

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
