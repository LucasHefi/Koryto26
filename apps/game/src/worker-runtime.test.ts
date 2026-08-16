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
