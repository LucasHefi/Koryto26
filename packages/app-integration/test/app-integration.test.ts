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
  type ApplicationState,
  type ProjectionSnapshot,
  createProjectionCoalescer,
  createTrustedAction,
  deserializeTrustedAction,
  serializeTrustedAction,
} from '../src/index.ts'
import { interpolatePresentation } from '../src/index.ts'
import { createApplicationIntegration as createDirectApplicationIntegration } from '../src/application.ts'
import { parseProjectionSnapshot } from '../src/projection.ts'
import type { WorkerBridgeRequest } from '../../worker-bridge/src/protocol.ts'

const runtime = () => createEngineWorkerTransport({
  seed: 0x26,
  initialDate: '2025-01-01',
  issuedAt: '2026-08-13T00:00:00.000Z',
})

function fakeResponseTransport(response: (request: WorkerBridgeRequest) => unknown) {
  const listeners = new Set<(message: unknown) => void>()
  return {
    postMessage(request: WorkerBridgeRequest) {
      Promise.resolve().then(() => {
        for (const listener of listeners) listener(response(request))
      })
    },
    subscribe(listener: (message: unknown) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

function expectTypeError(run: () => unknown): void {
  try { run() } catch (error) { assert.equal(error instanceof TypeError, true); return }
  assert.equal(true, false)
}

type HostileCounters = { get: number; getPrototypeOf: number; ownKeys: number; getOwnPropertyDescriptor: number; getter: number; setter: number }

function hostileCounters(): HostileCounters {
  return { get: 0, getPrototypeOf: 0, ownKeys: 0, getOwnPropertyDescriptor: 0, getter: 0, setter: 0 }
}

function hostileScalar(counters: HostileCounters): unknown {
  return new Proxy({}, {
    get() { counters.get += 1; throw new Error('get trap') },
    getPrototypeOf() { counters.getPrototypeOf += 1; throw new Error('prototype trap') },
    ownKeys() { counters.ownKeys += 1; throw new Error('keys trap') },
    getOwnPropertyDescriptor() { counters.getOwnPropertyDescriptor += 1; throw new Error('descriptor trap') },
  })
}

function accessorScalar(counters: HostileCounters): object {
  const value = {}
  Object.defineProperty(value, 'value', {
    get() { counters.getter += 1; return 'hostile' },
    set() { counters.setter += 1 },
  })
  return value
}

function assertUntouched(counters: HostileCounters): void {
  assert.equal(counters.get, 0)
  assert.equal(counters.getPrototypeOf, 0)
  assert.equal(counters.ownKeys, 0)
  assert.equal(counters.getOwnPropertyDescriptor, 0)
  assert.equal(counters.getter, 0)
  assert.equal(counters.setter, 0)
}

const validProjection = {
  sequence: 1,
  tick: 1,
  dayIndex: 1,
  stateHash: 'fake-hash',
  date: '2025-01-02',
  kpis: { treasury: 0 },
  deltas: { treasury: 0 },
  changedDomains: [],
  uncertainty: 'known',
  provenance: 'simulated',
} as const

const validViewModel = {
  date: '2025-01-02',
  dayIndex: 1,
  month: 1,
  year: 2025,
  paused: false,
  treasury: 0,
} as const

test('maps a UI action to a typed worker command and returns the projected result', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })

  const result = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 3))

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

test('factory serializes every trusted action variant deterministically and detaches callers', () => {
  const actions = [
    createTrustedAction('advance-requested', 'day', 1), createTrustedAction('treasury-adjustment-requested', 2), createTrustedAction('pause-requested', true),
    createTrustedAction('synthetic-open-agenda'), createTrustedAction('synthetic-open-negotiation'), createTrustedAction('synthetic-make-offer', 'o', 'a', 's'),
    createTrustedAction('synthetic-respond-offer', 'rejected', 'reason'), createTrustedAction('synthetic-propose-legislation', 'p', 'title'),
    createTrustedAction('synthetic-approve-legislation'), createTrustedAction('synthetic-advance-time', 7), createTrustedAction('synthetic-implement'),
    createTrustedAction('synthetic-publish-media', 'm', 'headline'), createTrustedAction('synthetic-publish-poll', 'p', 's', 50, 2),
    createTrustedAction('synthetic-start-election'), createTrustedAction('synthetic-resolve-election', 20, 45, 35),
  ]
  for (const action of actions) {
    const encoded = serializeTrustedAction(action)
    assert.equal(serializeTrustedAction(deserializeTrustedAction(encoded)), encoded)
    assert.equal(Object.isFrozen(action), true)
    if (action.type === 'synthetic-resolve-election') assert.equal(Object.isFrozen(action.votes), true)
    assert.equal('seed' in action, false)
  }
})

test('trusted factory rejects malformed arity and every hostile scalar position without get/getPrototypeOf/ownKeys/getOwnPropertyDescriptor traps or getter/setter calls', () => {
  const call = (...args: unknown[]) => (createTrustedAction as unknown as (...values: unknown[]) => unknown)(...args)
  const counters = hostileCounters()
  const hostile = hostileScalar(counters)
  const accessor = accessorScalar(counters)
  const malformed: unknown[][] = [
    ['synthetic-publish-poll', '', 'party', 120, -1], ['synthetic-publish-poll', 'poll', 'party', 50, Infinity],
    ['synthetic-respond-offer', 'accepted', hostile], ['synthetic-respond-offer', 'rejected'],
    ['advance-requested', 'day', hostile], ['advance-requested', 'day', accessor],
    ['treasury-adjustment-requested', hostile], ['treasury-adjustment-requested', accessor],
    ['pause-requested', hostile], ['pause-requested', accessor], ['synthetic-open-agenda', hostile],
    ['synthetic-make-offer', hostile, 'actor', 'subject'], ['synthetic-make-offer', 'offer', accessor, 'subject'],
    ['synthetic-propose-legislation', hostile, 'title'], ['synthetic-publish-media', 'media', accessor],
    ['synthetic-advance-time', hostile], ['synthetic-resolve-election', 20, 45, 34], ['synthetic-resolve-election', hostile, 50, 30],
  ]
  for (const args of malformed) expectTypeError(() => call(...args))
  assertUntouched(counters)
})

test('trusted deserialization is exact-key and canonical for every action shape', () => {
  const valid = [
    serializeTrustedAction(createTrustedAction('advance-requested', 'day', 1)),
    serializeTrustedAction(createTrustedAction('synthetic-respond-offer', 'accepted')),
    serializeTrustedAction(createTrustedAction('synthetic-respond-offer', 'rejected', 'reason')),
    serializeTrustedAction(createTrustedAction('synthetic-resolve-election', 20, 45, 35)),
  ]
  for (const encoded of valid) assert.equal(serializeTrustedAction(deserializeTrustedAction(encoded)), encoded)
  for (const encoded of valid) {
    const parsed = JSON.parse(encoded) as Record<string, unknown>
    expectTypeError(() => deserializeTrustedAction(JSON.stringify({ ...parsed, extra: true })))
    const missing = { ...parsed }
    const key = Object.keys(missing).find((candidate) => candidate !== 'type')!
    delete missing[key]
    expectTypeError(() => deserializeTrustedAction(JSON.stringify(missing)))
  }
  expectTypeError(() => deserializeTrustedAction('{"type":"synthetic-resolve-election","votes":[20,45,35],"extra":1}'))
  expectTypeError(() => deserializeTrustedAction('{"type":"synthetic-resolve-election","votes":[20,,35]}'))
})

test('barrel createApplicationIntegration rejects transparent proxy, accessor, and malformed actions without get/getPrototypeOf/ownKeys/getOwnPropertyDescriptor traps or getter/setter calls, transport, or sequence mutation, then recovers', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })
  const candidates = [
    (() => { const counters = hostileCounters(); return { value: hostileScalar(counters), counters } })(),
    (() => { const counters = hostileCounters(); return { value: accessorScalar(counters), counters } })(),
    (() => { const counters = hostileCounters(); return { value: { type: 'advance-requested', unit: 'day', amount: 0 }, counters } })(),
  ]
  for (const candidate of candidates) {
    const rejected = await app.dispatchAction(candidate.value as AppAction)
    assert.equal(rejected.ok, false)
    if (!rejected.ok) assert.equal(rejected.error.code, 'INVALID_COMMAND')
    assertUntouched(candidate.counters)
  }
  assert.equal(worker.receivedRequests().length, 0)
  const barrelState = app.getState()
  assert.equal(barrelState.status, 'error')
  if (barrelState.status === 'error') assert.equal(barrelState.sequence, 0)
  const accepted = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
  assert.equal(accepted.ok, true)
  assert.equal(worker.receivedRequests()[0]?.command.commandId, 'app-command-1')
  assert.equal(worker.receivedRequests()[0]?.sequence, 1)
})

test('direct compatibility adapter rejects transparent proxy, accessor, and malformed actions without get/getPrototypeOf/ownKeys/getOwnPropertyDescriptor traps or getter/setter calls, transport, or sequence mutation, then recovers with app-command-1', async () => {
  const worker = runtime()
  const app = createDirectApplicationIntegration({ transport: worker })
  const candidates = [
    (() => { const counters = hostileCounters(); return { value: hostileScalar(counters), counters } })(),
    (() => { const counters = hostileCounters(); return { value: accessorScalar(counters), counters } })(),
    (() => { const counters = hostileCounters(); return { value: { type: 'advance-requested', unit: 'day', amount: 0 }, counters } })(),
  ]
  for (const candidate of candidates) {
    const rejected = await app.dispatchAction(candidate.value as AppAction)
    assert.equal(rejected.ok, false)
    if (!rejected.ok) assert.equal(rejected.error.code, 'INVALID_COMMAND')
    assertUntouched(candidate.counters)
  }
  assert.equal(worker.receivedRequests().length, 0)
  const directState = app.getState()
  assert.equal(directState.status, 'error')
  if (directState.status === 'error') assert.equal(directState.sequence, 0)
  const accepted = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
  assert.equal(accepted.ok, true)
  assert.equal(worker.receivedRequests()[0]?.command.commandId, 'app-command-1')
  assert.equal(worker.receivedRequests()[0]?.sequence, 1)
})

test('rejects a protocol-valid response with an empty view model before publishing ready', async () => {
  const app = createApplicationIntegration({
    transport: fakeResponseTransport((request) => ({
      protocolVersion: 1,
      kind: 'ViewModelEnvelope',
      requestId: request.requestId,
      sequence: request.sequence,
      stateHash: 'fake-hash',
      viewModel: {},
    })),
  })
  const states: string[] = []
  app.subscribe((state) => states.push(state.status))

  const result = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))

  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.error.code, 'BRIDGE_PROTOCOL')
  assert.equal(app.getState().status, 'error')
  assert.equal(states.includes('ready'), false)
})

test('rejects a projection whose sequence or state hash disagrees with the response envelope', async () => {
  for (const projection of [
    { ...validProjection, sequence: 99 },
    { ...validProjection, stateHash: 'different-hash' },
  ]) {
    const app = createApplicationIntegration({
      transport: fakeResponseTransport((request) => ({
        protocolVersion: 1,
        kind: 'ViewModelEnvelope',
        requestId: request.requestId,
        sequence: request.sequence,
        stateHash: 'fake-hash',
        viewModel: validViewModel,
        projection,
      })),
    })

     const result = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.code, 'BRIDGE_PROTOCOL')
    assert.equal(app.getState().status, 'error')
  }
})

test('requires exactly one coherent synthetic event and recovers the same public adapter after boundary rejection', async () => {
  const syntheticState = {
    phase: 'agenda', sequence: 1, provenance: 'synthetic-test', negotiation: 'idle', legislation: 'idle', implementation: 'pending', mediaCount: 0, pollCount: 0, election: null,
  } as const
  const responseFor = (request: WorkerBridgeRequest, invalid: 'missing' | 'legacy-synthetic' | undefined) => ({
    protocolVersion: 1, kind: 'ViewModelEnvelope', requestId: request.requestId, sequence: request.sequence, stateHash: 'fake-hash',
    viewModel: request.sequence === 1 ? validViewModel : { ...validViewModel, date: '2025-01-03', dayIndex: 2 },
    projection: request.sequence === 1
      ? invalid === 'missing'
        ? { ...validProjection, synthetic: syntheticState }
        : { ...validProjection, events: [{ type: 'synthetic-command', commandType: 'synthetic-publish-poll', date: validProjection.date }] }
      : { ...validProjection, sequence: 2, tick: 2, dayIndex: 2, date: '2025-01-03' },
  })
  for (const [invalid, firstAction] of [
    ['missing', createTrustedAction('synthetic-open-agenda')],
    ['legacy-synthetic', createTrustedAction('advance-requested', 'day', 1)],
  ] as const) {
    let calls = 0
    const received: WorkerBridgeRequest[] = []
    const transport = fakeResponseTransport((request) => {
      calls += 1
      received.push(request)
      return responseFor(request, calls === 1 ? invalid : undefined)
    })
    const app = createApplicationIntegration({ transport })
    const first = await app.dispatchAction(firstAction)
    assert.equal(first.ok, false)
    if (!first.ok) assert.equal(first.error.code, 'BRIDGE_PROTOCOL')
    assert.equal(app.getState().status === 'ready', false)
    const second = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
    assert.equal(second.ok, true)
    assert.equal(app.getState().status, 'ready')
    assert.deepEqual(received.map((request) => ({ sequence: request.sequence, commandId: request.command.commandId, expectedSequence: request.command.expectedSequence })), [
      { sequence: 1, commandId: 'app-command-1', expectedSequence: 0 },
      { sequence: 2, commandId: 'app-command-2', expectedSequence: 1 },
    ])
  }
})

test('rejects invalid or unknown application view-model fields before ready', async () => {
  for (const viewModel of [
    { ...validViewModel, treasury: 'not-a-number' },
    { ...validViewModel, extra: true },
  ]) {
    const app = createApplicationIntegration({
      transport: fakeResponseTransport((request) => ({
        protocolVersion: 1,
        kind: 'ViewModelEnvelope',
        requestId: request.requestId,
        sequence: request.sequence,
        stateHash: 'fake-hash',
        viewModel,
        projection: validProjection,
      })),
    })
    const states: string[] = []
    app.subscribe((state) => states.push(state.status))

     const result = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))

    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.code, 'BRIDGE_PROTOCOL')
    assert.equal(states.includes('ready'), false)
  }
})

test('serializes concurrent actions into deterministic command and transport sequences', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })

  const results = await Promise.all([
    app.dispatchAction(createTrustedAction('treasury-adjustment-requested', 10)),
    app.dispatchAction(createTrustedAction('treasury-adjustment-requested', 5)),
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

  const result = await app.dispatchAction(createTrustedAction('advance-requested', 'month', 1))

  assert.equal(result.ok, true)
  if (result.ok) {
    assert.deepEqual(result.value.viewModel, {
      date: '2025-02-01',
      dayIndex: 31,
      month: 2,
      year: 2025,
      paused: false,
      treasury: 0,
    })
    assert.equal(result.value.state.status, 'ready')
  }
  assert.equal(app.getState().status, 'ready')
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

test('rejects an unsupported advance unit before transport or command sequencing', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })

  const result = await app.dispatchAction({ type: 'advance-requested', unit: 'hour', amount: 1 } as unknown as AppAction)

  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.error.code, 'INVALID_COMMAND')
  assert.deepEqual(worker.receivedRequests(), [])
  const accepted = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
  assert.equal(accepted.ok, true)
  assert.equal(worker.receivedRequests()[0]?.sequence, 1)
  assert.equal(worker.receivedRequests()[0]?.command.commandId, 'app-command-1')
})

test('does not leak canonical worker state through the view-model or application state', async () => {
  const app = createApplicationIntegration({ transport: runtime() })

   const result = await app.dispatchAction(createTrustedAction('treasury-adjustment-requested', 9))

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

test('presentation interpolation is pure, reduced-motion aware, and never authoritative', () => {
  const previous: ProjectionSnapshot = Object.freeze({ sequence: 1, tick: 1, dayIndex: 1, stateHash: 'a', date: '2025-01-01', kpis: Object.freeze({ treasury: 10 }), deltas: Object.freeze({ treasury: 5 }), changedDomains: Object.freeze(['finance']), uncertainty: 'known', provenance: 'simulated' })
  const next: ProjectionSnapshot = Object.freeze({ sequence: 2, tick: 2, dayIndex: 2, stateHash: 'b', date: '2025-01-02', kpis: Object.freeze({ treasury: 20 }), deltas: Object.freeze({ treasury: 10 }), changedDomains: Object.freeze(['finance']), uncertainty: 'known', provenance: 'simulated' })
  assert.deepEqual(interpolatePresentation(previous, next, 0.5, false), { treasury: 15 })
  assert.deepEqual(interpolatePresentation(previous, next, 0.5, true), { treasury: 20 })
  assert.deepEqual(interpolatePresentation(previous, next, 0, false), { treasury: 10 })
})

test('in-process transport returns the same immutable projection metadata as the worker boundary', async () => {
  const transport = runtime()
  const app = createApplicationIntegration({ transport })
   const result = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
  assert.equal(result.ok, true)
  if (result.ok) {
    assert.equal(result.value.projection?.dayIndex, 1)
    assert.equal(Object.isFrozen(result.value.projection), true)
    assert.equal(Object.isFrozen(result.value.projection?.kpis), true)
    assert.equal('seed' in (result.value.projection as object), false)
  }
})

test('projection coalescer keeps only the newest authoritative snapshot per microtask', async () => {
  const snapshots: ProjectionSnapshot[] = []
  const coalescer = createProjectionCoalescer()
  coalescer.subscribe((snapshot) => snapshots.push(snapshot))
  const first = { sequence: 1, tick: 1, dayIndex: 1, stateHash: 'a', date: '2025-01-02', kpis: { treasury: 1 }, deltas: { treasury: 1 }, changedDomains: ['finance'], uncertainty: 'known', provenance: 'simulated' } as const
  const newest = { ...first, sequence: 3, tick: 3, dayIndex: 3, stateHash: 'c', date: '2025-01-04', kpis: { treasury: 3 }, deltas: { treasury: 2 } } as const
  coalescer.publish(first)
  coalescer.publish({ ...first, sequence: 2, tick: 2, dayIndex: 2, stateHash: 'b', date: '2025-01-03' })
  coalescer.publish(newest)
  await Promise.resolve()
  assert.deepEqual(snapshots.map((snapshot) => snapshot.sequence), [3])
  coalescer.publish(first)
  await Promise.resolve()
  assert.deepEqual(snapshots.map((snapshot) => snapshot.sequence), [3])
  coalescer.publish({ ...newest, sequence: 4, tick: 4, dayIndex: 4, stateHash: 'd', date: '2025-01-05' })
  await Promise.resolve()
  assert.deepEqual(snapshots.map((snapshot) => snapshot.sequence), [3, 4])
})

test('projection parser rejects hidden fields and deeply freezes accepted data', () => {
  const valid = { sequence: 1, tick: 1, dayIndex: 1, stateHash: 'h', date: '2025-01-02', kpis: { treasury: 1 }, deltas: { treasury: 1 }, changedDomains: ['finance'], uncertainty: 'known', provenance: 'simulated' }
  assert.equal(parseProjectionSnapshot({ ...valid, seed: 99 }).ok, false)
  const parsed = parseProjectionSnapshot(valid)
  assert.equal(parsed.ok, true)
  if (parsed.ok) {
    assert.equal(Object.isFrozen(parsed.value), true)
    assert.equal(Object.isFrozen(parsed.value.kpis), true)
    assert.equal(Object.isFrozen(parsed.value.changedDomains), true)
    let threw = false
    try { (parsed.value.kpis as Record<string, number>).treasury = 2 } catch { threw = true }
    assert.equal(threw, true)
  }
})

test('projection parser rejects non-calendar ISO dates', () => {
  const invalidDate = { sequence: 1, tick: 1, dayIndex: 1, stateHash: 'h', date: '2025-02-29', kpis: { treasury: 1 }, deltas: { treasury: 1 }, changedDomains: ['finance'], uncertainty: 'known', provenance: 'simulated' }
  assert.equal(parseProjectionSnapshot(invalidDate).ok, false)
})

test('projection parser rejects an unsupported schema version without metrics', () => {
  assert.equal(parseProjectionSnapshot({ ...validProjection, schemaVersion: 999 }).ok, false)
})

test('projection parser rejects schema version without metrics', () => {
  assert.equal(parseProjectionSnapshot({ ...validProjection, schemaVersion: 1 }).ok, false)
})

test('projection parser rejects metrics without schema version', () => {
  assert.equal(parseProjectionSnapshot({ ...validProjection, metrics: [] }).ok, false)
})

test('projection parser rejects changed domains with a custom array prototype', () => {
  const changedDomains = ['finance']
  Object.setPrototypeOf(changedDomains, Object.assign(Object.create(Array.prototype), { inherited: true }))
  assert.equal(parseProjectionSnapshot({ ...validProjection, changedDomains }).ok, false)
})

const completeTypedMetrics = [
  { id: 'finance.treasury', status: 'known', value: 1, unit: 'currency', period: 'as-of', validity: { from: '2025-01-02', to: null }, delta: 0, provenance: 'engine-core' },
  { id: 'finance.public-debt', status: 'unavailable', unit: 'currency', period: 'as-of', validity: { from: '2025-01-02', to: null }, provenance: 'not-modeled', unavailableReason: 'not-modeled' },
  { id: 'finance.debt-to-gdp', status: 'unavailable', unit: 'percent', period: 'as-of', validity: { from: '2025-01-02', to: null }, provenance: 'not-modeled', unavailableReason: 'not-modeled' },
  { id: 'economy.gdp', status: 'unavailable', unit: 'currency', period: 'as-of', validity: { from: '2025-01-02', to: null }, provenance: 'not-modeled', unavailableReason: 'not-modeled' },
  { id: 'economy.inflation', status: 'unavailable', unit: 'percent', period: 'as-of', validity: { from: '2025-01-02', to: null }, provenance: 'not-modeled', unavailableReason: 'not-modeled' },
] as const

test('projection parser rejects incomplete or reordered typed metric arrays', () => {
  for (const metrics of [[], completeTypedMetrics.slice(0, 1), [...completeTypedMetrics].reverse()]) {
    assert.equal(parseProjectionSnapshot({ ...validProjection, schemaVersion: 1, metrics }).ok, false)
  }
})

test('projection parser rejects semantically invalid typed metric statuses and values', () => {
  const treasuryUnavailable = completeTypedMetrics.map((metric) => metric.id === 'finance.treasury'
    ? { ...metric, status: 'unavailable', value: undefined, delta: undefined, provenance: 'not-modeled', unavailableReason: 'not-modeled' }
    : metric)
  const publicDebtKnown = completeTypedMetrics.map((metric) => metric.id === 'finance.public-debt'
    ? { ...metric, status: 'known', value: 1, delta: 0, provenance: 'engine-core', unavailableReason: undefined }
    : metric)
  const publicDebtWithValue = completeTypedMetrics.map((metric) => metric.id === 'finance.public-debt'
    ? { ...metric, value: 1 }
    : metric)
  for (const metrics of [treasuryUnavailable, publicDebtKnown, publicDebtWithValue]) {
    assert.equal(parseProjectionSnapshot({ ...validProjection, schemaVersion: 1, metrics }).ok, false)
  }
})

test('projection parser rejects typed metrics with invalid validity dates', () => {
  const invalidMetricDate = {
    ...validProjection,
    schemaVersion: 1,
    metrics: [{
      id: 'finance.treasury', status: 'known', value: 1, unit: 'currency', period: 'as-of',
      validity: { from: 'not-a-date', to: null }, delta: 0, provenance: 'engine-core',
    }],
  }
  assert.equal(parseProjectionSnapshot(invalidMetricDate).ok, false)
})

test('projection parser accepts valid typed metrics and freezes them deeply', () => {
  const typed = {
    ...validProjection,
    schemaVersion: 1,
    metrics: completeTypedMetrics,
  }
  const parsed = parseProjectionSnapshot(typed)
  assert.equal(parsed.ok, true)
  if (parsed.ok) {
    assert.equal(parsed.value.schemaVersion, 1)
    assert.equal(Object.isFrozen(parsed.value.metrics), true)
    assert.equal(Object.isFrozen(parsed.value.metrics?.[0]), true)
    assert.equal(Object.isFrozen(parsed.value.metrics?.[0]?.validity), true)
  }
})

test('projection parser rejects a transparent proxy around a valid projection', () => {
  assert.equal(parseProjectionSnapshot(new Proxy(validProjection, {})).ok, false)
})

test('projection parser rejects metrics wrapped in a transparent proxy', () => {
  const typed = { ...validProjection, schemaVersion: 1, metrics: new Proxy(completeTypedMetrics, {}) }
  assert.equal(parseProjectionSnapshot(typed).ok, false)
})

test('projection parser strictly validates and normalizes the nested synthetic projection', () => {
  const validSynthetic = {
    phase: 'complete',
    sequence: 13,
    provenance: 'synthetic-test',
    negotiation: 'accepted',
    legislation: 'approved',
    implementation: 'complete',
    mediaCount: 1,
    pollCount: 1,
    election: {
      votes: [60, 25, 15],
      seats: [60, 25, 15],
      winner: 'player',
      reason: 'player plurality',
    },
  } as const
   const parsed = parseProjectionSnapshot({ ...validProjection, sequence: 13, synthetic: validSynthetic })
  assert.equal(parsed.ok, true)
  if (parsed.ok) {
    assert.equal(Object.isFrozen(parsed.value.synthetic), true)
    const normalizedSynthetic = parsed.value.synthetic as unknown as Record<string, unknown>
    const normalizedElection = normalizedSynthetic.election as Record<string, unknown>
    assert.equal(Object.isFrozen(normalizedElection), true)
    assert.equal(Object.isFrozen(normalizedElection.votes), true)
    assert.deepEqual(parsed.value.synthetic, validSynthetic)
  }

  const extra = { ...validSynthetic, extra: true }
  const invalidPhase = { ...validSynthetic, phase: 'unknown' }
  const invalidCounter = { ...validSynthetic, mediaCount: -1 }
  const invalidElection = { ...validSynthetic, election: { ...validSynthetic.election, secret: true } }
  const sparseVotes = [60, , 15] as unknown as readonly [number, number, number]
  const cyclicElection: Record<string, unknown> = { votes: [60, 25, 15], seats: [60, 25, 15], winner: 'player', reason: 'player plurality' }
  cyclicElection.self = cyclicElection
  let getterInvoked = 0
  const accessorElection = {
    votes: [60, 25, 15],
    seats: [60, 25, 15],
    winner: 'player',
    get reason() {
      getterInvoked += 1
      return 'player plurality'
    },
  }
  const hostileProxy = new Proxy(validSynthetic, {})

  for (const synthetic of [extra, invalidPhase, invalidCounter, invalidElection, { ...validSynthetic, election: { ...validSynthetic.election, votes: sparseVotes } }, { ...validSynthetic, election: cyclicElection }, { ...validSynthetic, election: accessorElection }, hostileProxy]) {
    assert.equal(parseProjectionSnapshot({ ...validProjection, synthetic }).ok, false)
  }
  assert.equal(getterInvoked, 0)
})

test('projection parser rejects election data that is inconsistent with phase or result semantics', () => {
  const forgedElection = {
    votes: [20, 45, 35], seats: [20, 45, 35], winner: 'player', reason: 'player plurality',
  }
  const briefing = {
    phase: 'briefing', sequence: 0, provenance: 'synthetic-test', negotiation: 'idle', legislation: 'idle',
    implementation: 'pending', mediaCount: 0, pollCount: 0, election: forgedElection,
  }
  assert.equal(parseProjectionSnapshot({ ...validProjection, synthetic: briefing }).ok, false)
})

test('projection parser rejects forged synthetic events and invalid transitions', () => {
  const event = (value: Record<string, unknown>) => parseProjectionSnapshot({ ...validProjection, events: [value] }).ok
  assert.equal(event({ type: 'synthetic-command', commandType: 'synthetic-evil', date: '2025-01-02' }), false)
  assert.equal(event({ type: 'synthetic-phase-transition', fromPhase: 'briefing', toPhase: 'complete', date: '2025-01-02' }), false)
  assert.equal(event({ type: 'synthetic-phase-transition', fromPhase: 'briefing', toPhase: 'agenda', date: '2025-01-02' }), true)
})

test('projection parser rejects synthetic history, event correlation, and uncertainty mismatches', () => {
  const synthetic = { phase: 'media', sequence: 8, provenance: 'synthetic-test', negotiation: 'accepted', legislation: 'approved', implementation: 'complete', mediaCount: 1, pollCount: 0, election: null }
  assert.equal(parseProjectionSnapshot({ ...validProjection, sequence: 8, synthetic }).ok, false)
  assert.equal(parseProjectionSnapshot({ ...validProjection, sequence: 10, uncertainty: 'known', synthetic: { ...synthetic, sequence: 10, mediaCount: 1 }, events: [{ type: 'synthetic-command', commandType: 'synthetic-publish-poll', date: validProjection.date }] }).ok, false)
  assert.equal(parseProjectionSnapshot({ ...validProjection, sequence: 9, synthetic: { ...synthetic, sequence: 9 }, events: [{ type: 'synthetic-command', commandType: 'synthetic-publish-media', date: '2025-01-03' }] }).ok, false)
  assert.equal(parseProjectionSnapshot({ ...validProjection, sequence: 9, synthetic: { ...synthetic, phase: 'election', sequence: 9 }, events: [{ type: 'synthetic-command', commandType: 'synthetic-make-offer', date: validProjection.date }] }).ok, false)
})

test('application rejects semantically invalid synthetic actions before transport and recovers', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })
  const invalid = await app.dispatchAction({ type: 'synthetic-publish-poll', pollId: 'poll', subjectId: 'party', share: 120, marginOfError: 2 })
  assert.equal(invalid.ok, false)
  if (!invalid.ok) assert.equal(invalid.error.code, 'INVALID_COMMAND')
  assert.equal(worker.receivedRequests().length, 0)
   const valid = await app.dispatchAction(createTrustedAction('synthetic-open-agenda'))
  assert.equal(valid.ok, true)
  assert.equal(worker.receivedRequests().length, 1)
})

test('application completes the accepted synthetic loop and retains cumulative media and poll counters', async () => {
  const app = createApplicationIntegration({ transport: runtime() })
  const commands: readonly AppAction[] = [
     createTrustedAction('synthetic-open-agenda'),
     createTrustedAction('synthetic-open-negotiation'),
     createTrustedAction('synthetic-make-offer', 'offer-1', 'party-birch', 'support'),
     createTrustedAction('synthetic-respond-offer', 'accepted'),
     createTrustedAction('synthetic-propose-legislation', 'law-1', 'A law'),
     createTrustedAction('synthetic-approve-legislation'),
     createTrustedAction('synthetic-advance-time', 7),
     createTrustedAction('synthetic-implement'),
     createTrustedAction('synthetic-publish-media', 'media-1', 'A headline'),
     createTrustedAction('synthetic-publish-poll', 'poll-1', 'party-aurora', 51, 2),
  ]
  for (const command of commands) assert.equal((await app.dispatchAction(command)).ok, true)
  const state = app.getState()
  assert.equal(state.status, 'ready')
   const result = await app.dispatchAction(createTrustedAction('synthetic-start-election'))
  assert.equal(result.ok, true)
  if (result.ok) assert.deepEqual(result.value.projection?.synthetic && {
    phase: result.value.projection.synthetic.phase,
    mediaCount: result.value.projection.synthetic.mediaCount,
    pollCount: result.value.projection.synthetic.pollCount,
  }, { phase: 'election', mediaCount: 1, pollCount: 1 })
})

test('both application adapters complete the full synthetic loop through election resolution', async () => {
  const actions: readonly AppAction[] = [
    createTrustedAction('synthetic-open-agenda'),
    createTrustedAction('synthetic-open-negotiation'),
    createTrustedAction('synthetic-make-offer', 'offer-1', 'party-birch', 'support'),
    createTrustedAction('synthetic-respond-offer', 'accepted'),
    createTrustedAction('synthetic-propose-legislation', 'law-1', 'A law'),
    createTrustedAction('synthetic-approve-legislation'),
    createTrustedAction('synthetic-advance-time', 7),
    createTrustedAction('synthetic-implement'),
    createTrustedAction('synthetic-publish-media', 'media-1', 'A headline'),
    createTrustedAction('synthetic-publish-poll', 'poll-1', 'party-aurora', 51, 2),
    createTrustedAction('synthetic-start-election'),
    createTrustedAction('synthetic-resolve-election', 20, 45, 35),
  ]
  for (const makeApp of [
    () => createApplicationIntegration({ transport: runtime() }),
    () => createDirectApplicationIntegration({ transport: runtime() }),
  ]) {
    const app = makeApp()
    let result: Awaited<ReturnType<typeof app.dispatchAction>> | undefined
    for (const action of actions) result = await app.dispatchAction(action)
    assert.equal(result?.ok, true)
    assert.equal(app.getState().status, 'ready')
    if (result?.ok) {
      assert.equal(result.value.sequence, 12)
      assert.equal(result.value.projection?.synthetic?.phase, 'complete')
      assert.deepEqual(result.value.projection?.synthetic?.election?.winner, 'defeat')
    }
  }
})

test('both adapters preserve authoritative response sequence on correlation rejection and recover', async () => {
  const parity: Array<{
    readonly priorViewModel: ApplicationViewModel
    readonly published: readonly { readonly status: string; readonly sequence?: number }[]
    readonly errorState: unknown
    readonly recoveredState: unknown
  }> = []
  for (const makeApp of [
    () => createApplicationIntegration({ transport: sequence18CorrelationTransport() }),
    () => createDirectApplicationIntegration({ transport: sequence18CorrelationTransport() }),
  ]) {
    const app = makeApp()
    for (let index = 0; index < 17; index += 1) {
      assert.equal((await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))).ok, true)
    }
    const before = app.getState()
    assert.equal(before.status, 'ready')
    if (before.status !== 'ready') throw new Error('expected a ready state before the deliberate rejection')
    const priorViewModel = before.viewModel
    const published: Array<{ readonly status: string; readonly sequence?: number }> = []
    app.subscribe((state) => published.push({ status: state.status, ...(state.status === 'idle' ? {} : { sequence: state.sequence }) }))
    const rejected = await app.dispatchAction(createTrustedAction('synthetic-open-agenda'))
    assert.equal(rejected.ok, false)
    assert.equal(app.getState().status, 'error')
    if (!rejected.ok) {
      assert.equal(rejected.state.sequence, 18)
      assert.deepEqual(rejected.state.lastViewModel, priorViewModel)
      assert.deepEqual(rejected.state.lastViewModel, before.viewModel)
    }
    const publishedErrors = published.filter((state) => state.status === 'error')
    assert.deepEqual(publishedErrors, [{ status: 'error', sequence: 18 }])
    assert.equal(published.some((state) => state.status === 'error' && state.sequence !== 18), false)
    const errorState = app.getState()
    assert.deepEqual(errorState, rejected.ok ? undefined : rejected.state)
    const recovered = await app.dispatchAction(createTrustedAction('synthetic-open-negotiation'))
    assert.equal(recovered.ok, true)
    assert.equal(app.getState().status, 'ready')
    if (recovered.ok) {
      assert.equal(recovered.value.sequence, 19)
      assert.deepEqual(recovered.value.viewModel, priorViewModel)
    }
    parity.push({ priorViewModel, published, errorState, recoveredState: app.getState() })
  }
  assert.deepEqual(parity[0], parity[1])
})

function sequence18CorrelationTransport() {
  const base = runtime()
  const listeners = new Set<(message: unknown) => void>()
  base.subscribe((message) => {
    const response = message as { readonly sequence?: number; readonly projection?: Record<string, unknown> }
    if (response.sequence !== 18 || response.projection === undefined) {
      for (const listener of listeners) listener(message)
      return
    }
    for (const listener of listeners) listener({
      ...response,
      projection: {
        ...response.projection,
        events: [{ type: 'synthetic-command', commandType: 'synthetic-publish-poll', date: '2025-01-18' }],
      },
    })
  })
  return {
    postMessage: (request: WorkerBridgeRequest) => base.postMessage(request),
    subscribe(listener: (message: unknown) => void) { listeners.add(listener); return () => listeners.delete(listener) },
    close() { base.close?.(); listeners.clear() },
  }
}

test('projection parser rejects accessor-backed KPI, delta, and metric fields without invoking getters', () => {
  let getterCount = 0
  const kpis = { get treasury() { getterCount += 1; return 1 } }
  const deltas = { get treasury() { getterCount += 1; return 0 } }
  const metrics = completeTypedMetrics.map((metric, index) => index === 0
    ? { ...metric, get value() { getterCount += 1; return 1 } }
    : metric)

  assert.equal(parseProjectionSnapshot({ ...validProjection, schemaVersion: 1, kpis, deltas, metrics }).ok, false)
  assert.equal(getterCount, 0)
})

test('projection parser rejects sparse, inherited, accessor, and symbol domain entries without throwing', () => {
  const base = { sequence: 1, tick: 1, dayIndex: 1, stateHash: 'h', date: '2025-01-02', kpis: { treasury: 1 }, deltas: { treasury: 1 }, uncertainty: 'known', provenance: 'simulated' }
  const sparse = new Array(1)
  const inherited = new Array(1)
  Object.setPrototypeOf(inherited, { 0: 'finance' })
  const accessor = ['finance']
  Object.defineProperty(accessor, '0', { get() { throw new Error('domain trap') } })
  const symbol = ['finance']
  Object.defineProperty(symbol, Symbol('unknown'), { value: true })

  for (const changedDomains of [sparse, inherited, accessor, symbol]) {
    let threw = false
    try { assert.equal(parseProjectionSnapshot({ ...base, changedDomains }).ok, false) } catch { threw = true }
    assert.equal(threw, false)
  }
})

test('invalid action shapes remain stable and never reach transport', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })
  for (const action of [null, [], Object.create({ type: 'advance-requested' }), { type: 'advance-requested', unit: 'day', amount: 1, extra: true }, { type: 'advance-requested', unit: 'day', amount: 1, get extra() { throw new Error() } }] as unknown[]) {
    const result = await app.dispatchAction(action as AppAction)
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.code, 'INVALID_COMMAND')
  }
  assert.equal(worker.receivedRequests().length, 0)
})

test('rejects custom-prototype, symbol, accessor, and hostile-proxy actions without inspection errors', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })
  const customPrototype = Object.create({ inherited: true }) as Record<string, unknown>
  Object.assign(customPrototype, { type: 'advance-requested', unit: 'day', amount: 1 })
  const symbolAction = { type: 'advance-requested', unit: 'day', amount: 1, [Symbol('unknown')]: true }
  const accessorAction = { type: 'advance-requested', unit: 'day', amount: 1 }
  Object.defineProperty(accessorAction, 'amount', { get() { throw new Error('amount trap') } })
  const hostileProxy = new Proxy({}, {
    getPrototypeOf() { throw new Error('prototype trap') },
    ownKeys() { throw new Error('keys trap') },
  })

  for (const action of [customPrototype, symbolAction, accessorAction, hostileProxy] as unknown[]) {
    const result = await app.dispatchAction(action as AppAction)
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.code, 'INVALID_COMMAND')
  }
  assert.deepEqual(worker.receivedRequests(), [])
})

test('does not re-read a validated action proxy while mapping its command', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })
  const action = new Proxy({ type: 'advance-requested', unit: 'day', amount: 1 }, {
    get() { throw new Error('action-get-trap') },
  }) as unknown as AppAction

  let threw = false
  let result: Awaited<ReturnType<typeof app.dispatchAction>> | undefined
  try {
    result = await app.dispatchAction(action)
  } catch {
    threw = true
  }

  assert.equal(threw, false)
  assert.equal(result?.ok, false)
  if (result !== undefined && !result.ok) assert.equal(result.error.code, 'INVALID_COMMAND')
  assert.equal(app.getState().status, 'error')
  assert.deepEqual(worker.receivedRequests(), [])
})

test('rejects transparent action proxies without trap execution or transport, then recovers', async () => {
  const worker = runtime()
  const app = createApplicationIntegration({ transport: worker })
  let traps = 0
  const action = new Proxy({ type: 'advance-requested', unit: 'day', amount: 1 }, {
    get() { traps += 1; throw new Error('action get trap') },
  }) as unknown as AppAction
  const rejected = await app.dispatchAction(action)
  assert.equal(rejected.ok, false)
  if (!rejected.ok) assert.equal(rejected.error.code, 'INVALID_COMMAND')
  assert.equal(traps, 0)
  assert.equal(worker.receivedRequests().length, 0)
   assert.equal((await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))).ok, true)
})


test('projection parser validates and deeply freezes one mapped event', () => {
  const parsed = parseProjectionSnapshot({ ...validProjection, events: [{ type: 'adjust-treasury', delta: 2, fromTreasury: 0, toTreasury: 2 }] })
  assert.equal(parsed.ok, true)
  if (parsed.ok) {
    assert.equal(Object.isFrozen(parsed.value.events), true)
    assert.equal(Object.isFrozen(parsed.value.events?.[0]), true)
  }
  assert.equal(parseProjectionSnapshot({ ...validProjection, events: [{ type: 'adjust-treasury', delta: Number.NaN, fromTreasury: 0, toTreasury: 2 }] }).ok, false)
  assert.equal(parseProjectionSnapshot({ ...validProjection, events: [{ type: 'adjust-treasury', delta: 2, fromTreasury: 0, toTreasury: 2, seed: 1 }] }).ok, false)
})


test('in-process transport maps exact immutable events for all typed requests deterministically', () => {
  const commands = [
    ['advance', { unit: 'day', amount: 1 }],
    ['adjust-treasury', { delta: 4 }],
    ['set-paused', { paused: true }],
    ['record-fiscal-period', { taxRevenue: 10, spending: 3, debtChange: 2 }],
  ] as const
  const expected = [
    { type: 'advance', unit: 'day', amount: 1, fromDate: '2025-01-01', toDate: '2025-01-02', fromDayIndex: 0, toDayIndex: 1 },
    { type: 'adjust-treasury', delta: 4, fromTreasury: 0, toTreasury: 4 },
    { type: 'set-paused', fromPaused: false, toPaused: true },
    { type: 'record-fiscal-period', taxRevenue: 10, spending: 3, balance: 7, debtChange: 2, fromPublicDebt: 0, toPublicDebt: 2 },
  ] as const
  const run = () => {
    const transport = createEngineWorkerTransport({ seed: 0x26, initialDate: '2025-01-01', issuedAt: '2026-08-17T00:00:00.000Z' })
    const responses: unknown[] = []
    transport.subscribe((message) => responses.push(message))
    for (const [index, [type, payload]] of commands.entries()) {
      const sequence = index + 1
      transport.postMessage(createInitialWorkerRequest({ requestId: `in-process-${sequence}`, sequence, command: createCommandEnvelope({ commandId: `in-process-command-${sequence}`, idempotencyKey: `in-process-key-${sequence}`, issuedAt: '2026-08-17T00:00:00.000Z', expectedSequence: index, type, payload }) }))
    }
    return responses.map((message, index) => {
      assert.equal((message as { readonly kind: string }).kind, 'ViewModelEnvelope')
      const projection = (message as { readonly projection: unknown }).projection as ProjectionSnapshot
      assert.equal(projection.events?.length, 1)
      assert.deepEqual(projection.events?.[0], expected[index])
      assert.equal(Object.isFrozen(projection), true)
      assert.equal(Object.isFrozen(projection.events), true)
      assert.equal(Object.isFrozen(projection.events?.[0]), true)
      assert.equal('seed' in (projection.events?.[0] ?? {}), false)
      assert.equal('canonicalState' in (projection.events?.[0] ?? {}), false)
      assert.equal('requestId' in (projection.events?.[0] ?? {}), false)
      return projection
    })
  }
  assert.deepEqual(run(), run())
})

test('both application adapters reconcile a timed-out trusted action exactly once before allowing a distinct action', async () => {
  for (const makeApp of [createApplicationIntegration, createDirectApplicationIntegration]) {
    const base = runtime()
    const listeners = new Set<(message: unknown) => void>()
    let posts = 0
    base.subscribe((message) => { if (posts > 1) for (const listener of listeners) listener(message) })
    const transport = {
      postMessage(request: WorkerBridgeRequest) { posts += 1; base.postMessage(request) },
      subscribe(listener: (message: unknown) => void) { listeners.add(listener); return () => listeners.delete(listener) },
    }
    const app = makeApp({ transport, timeoutMs: 2 })
    const action = createTrustedAction('advance-requested', 'day', 1)
    const first = await app.dispatchAction(action)
    assert.equal(first.ok, false)
    if (!first.ok) assert.equal(first.error.code, 'OPERATION_INDETERMINATE')
    const blocked = await app.dispatchAction(createTrustedAction('treasury-adjustment-requested', 1))
    assert.equal(blocked.ok, false)
    if (!blocked.ok) assert.equal(blocked.error.code, 'OPERATION_INDETERMINATE')
    const retry = await app.dispatchAction(action)
    assert.equal(retry.ok, true)
    if (retry.ok) assert.equal(retry.value.sequence, 1)
    const next = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
    assert.equal(next.ok, true)
    assert.deepEqual([...base.receivedRequests()].map((request) => [request.requestId, request.sequence, request.command.commandId]), [
      ['request-1', 1, 'app-command-1'], ['request-1', 1, 'app-command-1'], ['request-2', 2, 'app-command-2'],
    ])
  }
})

test('both adapters preserve the last ready view through timeout and local indeterminate blocking', async () => {
  for (const makeApp of [createApplicationIntegration, createDirectApplicationIntegration]) {
    const base = runtime()
    const listeners = new Set<(message: unknown) => void>()
    let posts = 0
    let drop = false
    base.subscribe((message) => { if (!drop || posts > 2) for (const listener of listeners) listener(message) })
    const transport = {
      postMessage(request: WorkerBridgeRequest) { posts += 1; base.postMessage(request) },
      subscribe(listener: (message: unknown) => void) { listeners.add(listener); return () => listeners.delete(listener) },
    }
    const app = makeApp({ transport, timeoutMs: 2 })
    assert.equal((await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))).ok, true)
    const before = app.getState()
    assert.equal(before.status, 'ready')
    if (before.status !== 'ready') throw new Error('expected ready state')
    const states: ApplicationState[] = []
    app.subscribe((state) => states.push(state))
    drop = true
    const timedOut = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
    assert.equal(timedOut.ok, false)
    if (!timedOut.ok) {
      assert.equal(timedOut.state.sequence, 1)
      assert.deepEqual(timedOut.state.lastViewModel, before.viewModel)
    }
    const blocked = await app.dispatchAction(createTrustedAction('treasury-adjustment-requested', 1))
    assert.equal(blocked.ok, false)
    if (!blocked.ok) {
      assert.equal(blocked.error.code, 'OPERATION_INDETERMINATE')
      assert.equal(blocked.state.sequence, 1)
      assert.deepEqual(blocked.state.lastViewModel, before.viewModel)
    }
    assert.equal(states.some((state) => state.status === 'ready' && state.sequence === 2), false)
    assert.equal((await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))).ok, true)
  }
})

test('both adapters recover from non-consuming INVALID_COMMAND without reusing command identity', async () => {
  for (const makeApp of [createApplicationIntegration, createDirectApplicationIntegration]) {
    let calls = 0
    const received: WorkerBridgeRequest[] = []
    const transport = fakeResponseTransport((request) => {
      received.push(request)
      calls += 1
      if (calls === 1) return { protocolVersion: 1, kind: 'ErrorEnvelope', requestId: request.requestId, sequence: request.sequence, error: { code: 'INVALID_COMMAND', message: 'unsupported', details: { sequenceConsumed: false } } }
      return { protocolVersion: 1, kind: 'ViewModelEnvelope', requestId: request.requestId, sequence: request.sequence, stateHash: 'fake-hash', viewModel: validViewModel, projection: validProjection }
    })
    const app = makeApp({ transport })
    const first = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
    assert.equal(first.ok, false)
    if (!first.ok) assert.equal(first.error.code, 'REMOTE_ERROR')
    const recovered = await app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
    assert.equal(recovered.ok, true)
    assert.deepEqual(received.map((request) => ({ requestId: request.requestId, sequence: request.sequence, commandId: request.command.commandId, expectedSequence: request.command.expectedSequence })), [
      { requestId: 'request-1', sequence: 1, commandId: 'app-command-1', expectedSequence: 0 },
      { requestId: 'request-2', sequence: 1, commandId: 'app-command-2', expectedSequence: 0 },
    ])
  }
})

test('both adapters supersede multiple higher sequences and recover with a fresh sequence-one command', async () => {
  for (const makeApp of [createApplicationIntegration, createDirectApplicationIntegration]) {
    const listeners = new Set<(message: unknown) => void>()
    const received: WorkerBridgeRequest[] = []
    const transport = {
      postMessage(request: WorkerBridgeRequest) { received.push(request) },
      subscribe(listener: (message: unknown) => void) { listeners.add(listener); return () => listeners.delete(listener) },
    }
    const app = makeApp({ transport, timeoutMs: 20 })
    const first = app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
    const second = app.dispatchAction(createTrustedAction('treasury-adjustment-requested', 1))
    const third = app.dispatchAction(createTrustedAction('pause-requested', true))
    assert.equal(received.length, 3)
    for (const listener of listeners) listener({ protocolVersion: 1, kind: 'ErrorEnvelope', requestId: received[0]!.requestId, sequence: 1, error: { code: 'INVALID_COMMAND', message: 'unsupported', details: { sequenceConsumed: false } } })
    const results = await Promise.all([first, second, third])
    assert.equal(results[0]?.ok, false)
    assert.equal(results[1]?.ok, false)
    assert.equal(results[2]?.ok, false)
    if (!results[0]!.ok) assert.equal(results[0]!.error.code, 'REMOTE_ERROR')
    if (!results[1]!.ok) assert.equal(results[1]!.error.code, 'OPERATION_INDETERMINATE')
    if (!results[2]!.ok) assert.equal(results[2]!.error.code, 'OPERATION_INDETERMINATE')
    const fourth = app.dispatchAction(createTrustedAction('advance-requested', 'day', 1))
    assert.equal(received.length, 4)
    assert.deepEqual(received.map((request) => ({ requestId: request.requestId, sequence: request.sequence, commandId: request.command.commandId, expectedSequence: request.command.expectedSequence })), [
      { requestId: 'request-1', sequence: 1, commandId: 'app-command-1', expectedSequence: 0 },
      { requestId: 'request-2', sequence: 2, commandId: 'app-command-2', expectedSequence: 1 },
      { requestId: 'request-3', sequence: 3, commandId: 'app-command-3', expectedSequence: 2 },
      { requestId: 'request-4', sequence: 1, commandId: 'app-command-4', expectedSequence: 0 },
    ])
    for (const request of [received[1]!, received[2]!]) for (const listener of listeners) listener({ protocolVersion: 1, kind: 'ViewModelEnvelope', requestId: request.requestId, sequence: request.sequence, stateHash: 'late-hash', viewModel: validViewModel, projection: validProjection })
    for (const listener of listeners) listener({ protocolVersion: 1, kind: 'ViewModelEnvelope', requestId: received[3]!.requestId, sequence: 1, stateHash: 'fake-hash', viewModel: validViewModel, projection: validProjection })
    const recovered = await fourth
    assert.equal(recovered.ok, true)
    const finalState = app.getState()
    assert.equal(finalState.status, 'ready')
    if (finalState.status === 'ready') assert.equal(finalState.sequence, 1)
  }
})
