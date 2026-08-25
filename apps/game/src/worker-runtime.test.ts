import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkerBackedRuntime } from './worker-runtime.ts'
import { createEngineWorkerTransport, createTrustedAction, type AppAction, type AppActionType } from '../../../packages/app-integration/src/index.ts'

// @ts-expect-error Plain structural objects must not satisfy the branded gameplay port.
const forgedAction: AppAction = { type: 'synthetic-open-agenda' }
void forgedAction

const gameplayAction = (type: AppActionType, ...values: unknown[]): AppAction => (createTrustedAction as (type: AppActionType, ...values: unknown[]) => AppAction)(type, ...values)

test('runtime exposes ordered daily authoritative projections without reload', async () => {
  const runtime = createWorkerBackedRuntime({ seed: 260426, initialDate: '2026-04-01', transport: createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01' }) })
  const received: number[] = []
  runtime.subscribeProjection((snapshot) => received.push(snapshot.sequence))
  assert.equal(await runtime.advanceDay(), true)
  assert.equal(await runtime.advanceDay(), true)
  await Promise.resolve()
  assert.deepEqual(received, [1, 2])
  assert.equal(runtime.getProjection()?.date, '2026-04-03')
  runtime.close()
})

test('runtime stays explicit when Worker construction throws', async () => {
  const previousWorker = (globalThis as { Worker?: unknown }).Worker
  class ThrowingWorker {
    constructor() {
      throw new Error('worker construction failed')
    }
  }
  ;(globalThis as { Worker?: unknown }).Worker = ThrowingWorker
  try {
    assert.doesNotThrow(() => createWorkerBackedRuntime())
    const runtime = createWorkerBackedRuntime()
    const states: string[] = []
    runtime.subscribe((state) => {
      if (state.status === 'error') states.push(`${state.code}:${state.message}`)
    })
    assert.equal(await runtime.advanceDay(), false)
    assert.equal(runtime.getState().status, 'error')
    assert.match(states[0] ?? '', /WORKER_UNAVAILABLE|unavailable/i)
    runtime.close()
  } finally {
    ;(globalThis as { Worker?: unknown }).Worker = previousWorker
  }
})

test('runtime reconciles a delayed real in-process worker response exactly once', async () => {
  const base = createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01' })
  const listeners = new Set<(message: unknown) => void>()
  let posts = 0
  base.subscribe((message) => { if (posts > 1) for (const listener of listeners) listener(message) })
  const transport = {
    postMessage(request: Parameters<typeof base.postMessage>[0]) { posts += 1; base.postMessage(request) },
    subscribe(listener: (message: unknown) => void) { listeners.add(listener); return () => listeners.delete(listener) },
  }
  const runtime = createWorkerBackedRuntime({ seed: 260426, initialDate: '2026-04-01', transport, timeoutMs: 2 })
  const states: string[] = []
  const projections: number[] = []
  runtime.subscribe((state) => states.push(state.status))
  runtime.subscribeProjection((snapshot) => projections.push(snapshot.sequence))

  assert.equal(await runtime.advanceDay(), false)
  assert.equal(runtime.getState().status, 'error')
  const timedOutState = runtime.getState()
  if (timedOutState.status === 'error') assert.equal(timedOutState.code, 'OPERATION_INDETERMINATE')
  assert.equal(await runtime.advanceDay(), true)
  assert.equal(runtime.getProjection()?.sequence, 1)
  assert.equal(runtime.getProjection()?.date, '2026-04-02')
  assert.equal(runtime.getProjection()?.events?.length, 1)
  assert.equal(await runtime.advanceDay(), true)
  assert.equal(runtime.getProjection()?.sequence, 2)
  assert.equal(runtime.getProjection()?.date, '2026-04-03')
  await Promise.resolve()
  assert.deepEqual(projections, [1, 2])
  assert.equal(states.includes('ready'), true)
  assert.equal('canonicalState' in (runtime.getState() as object), false)
  assert.equal('seed' in (runtime.getState() as object), false)
  const requests = base.receivedRequests()
  assert.deepEqual(requests.slice(0, 2).map((request) => [request.requestId, request.sequence, request.command.commandId, request.command.idempotencyKey]), [
    ['request-1', 1, 'app-command-1', 'app-command-1'],
    ['request-1', 1, 'app-command-1', 'app-command-1'],
  ])
  assert.equal(requests[2]?.sequence, 2)
  runtime.close()
  assert.equal(await runtime.advanceDay(), false)
})

test('runtime dispatches the complete typed synthetic loop with recovery and immutable projections', async () => {
  const base = createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01' })
  const runtime = createWorkerBackedRuntime({ seed: 260426, initialDate: '2026-04-01', transport: base })
  const phases: string[] = []
  const pollUncertainties: string[] = []
  runtime.subscribeProjection((projection) => {
    phases.push(projection.synthetic?.phase ?? 'legacy')
    if (projection.synthetic?.pollCount === 1) pollUncertainties.push(projection.uncertainty)
  })

  assert.equal(await runtime.dispatchAction(gameplayAction('synthetic-implement')), false)
  assert.equal(runtime.getProjection(), undefined)
  assert.equal(runtime.getState().status, 'error')

  const accepted: AppAction[] = [
    gameplayAction('synthetic-open-agenda'),
    gameplayAction('synthetic-open-negotiation'),
    gameplayAction('synthetic-make-offer', 'offer-1', 'party-birch', 'support'),
    gameplayAction('synthetic-respond-offer', 'accepted'),
    gameplayAction('synthetic-propose-legislation', 'law-1', 'A law'),
    gameplayAction('synthetic-approve-legislation'),
    gameplayAction('synthetic-advance-time', 7),
    gameplayAction('synthetic-implement'),
    gameplayAction('synthetic-publish-media', 'media-1', 'A headline'),
    gameplayAction('synthetic-publish-poll', 'poll-1', 'party-aurora', 51, 2),
    gameplayAction('synthetic-start-election'),
    gameplayAction('synthetic-resolve-election', 60, 25, 15),
  ]
  for (const action of accepted) assert.equal(await runtime.dispatchAction(action), true)
  await Promise.resolve()

  assert.deepEqual(phases, ['agenda', 'negotiation', 'negotiation', 'legislation', 'legislation', 'implementation', 'implementation', 'media', 'media', 'media', 'election', 'complete'])
  const projection = runtime.getProjection()
  assert.equal(projection?.synthetic?.phase, 'complete')
  assert.equal(pollUncertainties[0], 'uncertain')
  assert.deepEqual(projection?.synthetic?.election, { votes: [60, 25, 15], seats: [60, 25, 15], winner: 'player', reason: 'player plurality' })
  assert.equal(Object.isFrozen(projection), true)
  assert.equal(Object.isFrozen(projection?.synthetic), true)
  assert.deepEqual(base.receivedRequests().map((request) => request.command.type), [
    'synthetic-implement', 'synthetic-open-agenda', 'synthetic-open-negotiation', 'synthetic-make-offer', 'synthetic-respond-offer',
    'synthetic-propose-legislation', 'synthetic-approve-legislation', 'synthetic-advance-time', 'synthetic-implement', 'synthetic-publish-media',
    'synthetic-publish-poll', 'synthetic-start-election', 'synthetic-resolve-election',
  ])
  runtime.close()
})

test('distinct gameplay actions serialize in invocation order while compatibility operations coalesce', async () => {
  const base = createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01' })
  const runtime = createWorkerBackedRuntime({ transport: base })
  const first = runtime.dispatchAction(gameplayAction('synthetic-open-agenda'))
  const second = runtime.dispatchAction(gameplayAction('synthetic-open-negotiation'))
  assert.deepEqual(await Promise.all([first, second]), [true, true])
  assert.equal(runtime.getProjection()?.synthetic?.phase, 'negotiation')
  const agendaA = runtime.openAgenda()
  const agendaB = runtime.advanceDay()
  assert.equal(agendaA, agendaB)
  assert.equal(await agendaA, true)
  assert.equal(base.receivedRequests().filter((request) => request.command.type === 'advance').length, 1)
  runtime.close()
})

test('runtime closes a pending gameplay queue without publishing or continuing it', async () => {
  const base = createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01' })
  const heldResponses: unknown[] = []
  const listeners = new Set<(message: unknown) => void>()
  let firstResponse = true
  base.subscribe((message) => {
    if (firstResponse) {
      firstResponse = false
      heldResponses.push(message)
      return
    }
    for (const listener of listeners) listener(message)
  })
  let posts = 0
  let cleanups = 0
  const transport = {
    postMessage(request: Parameters<typeof base.postMessage>[0]) { posts += 1; base.postMessage(request) },
    subscribe(listener: (message: unknown) => void) { listeners.add(listener); return () => listeners.delete(listener) },
    close() { cleanups += 1; base.close?.() },
  }
  const runtime = createWorkerBackedRuntime({ transport })
  let callbackCount = 0
  let projectionCallbackCount = 0
  runtime.subscribe(() => { callbackCount += 1 })
  runtime.subscribeProjection(() => { projectionCallbackCount += 1 })

  const first = runtime.dispatchAction(gameplayAction('synthetic-open-agenda'))
  const second = runtime.dispatchAction(gameplayAction('synthetic-open-negotiation'))
  const third = runtime.dispatchAction(gameplayAction('synthetic-implement'))
  await Promise.resolve()
  assert.equal(posts, 1)
  assert.equal(heldResponses.length, 1)
  const stateBeforeClose = runtime.getState()
  const callbacksBeforeClose = callbackCount
  const projectionsBeforeClose = projectionCallbackCount
  runtime.close()
  runtime.close()

  const settled = await Promise.race([
    Promise.all([first, second, third]),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('runtime close did not settle gameplay queue')), 100)),
  ])
  assert.deepEqual(settled, [false, false, false])
  assert.equal(posts, 1)
  assert.equal(callbackCount, callbacksBeforeClose)
  assert.equal(projectionCallbackCount, projectionsBeforeClose)
  assert.equal(cleanups, 1)
  assert.strictEqual(runtime.getState(), stateBeforeClose)
  assert.equal(runtime.getState().status, 'dispatching')
})
