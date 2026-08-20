import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkerBackedRuntime } from './worker-runtime.ts'
import { createEngineWorkerTransport } from '../../../packages/app-integration/src/index.ts'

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
