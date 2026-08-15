import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkerBackedRuntime } from './worker-runtime.ts'
import { FakeWorker, createErrorEnvelope } from '../../../packages/worker-bridge/src/index.ts'

test('openAgenda sends the typed intent and succeeds only after agenda is verified', async () => {
  const transport = new FakeWorker({
    reduce: (state: Record<string, never>, command) => ({
      state,
      stateHash: 'hash-agenda',
      viewModel: { date: '2026-04-01', phase: command.type === 'open-agenda' ? 'agenda' : 'briefing' },
    }),
  })
  const runtime = createWorkerBackedRuntime({ transport })
  assert.equal(await runtime.openAgenda(), true)
  assert.equal(transport.receivedRequests()[0]?.command.type, 'open-agenda')
  assert.equal(runtime.getState().status, 'ready')
})

test('bridge errors remain visible and do not report success', async () => {
  const transport = new FakeWorker({ autoRespond: false })
  const runtime = createWorkerBackedRuntime({ transport })
  const pending = runtime.openAgenda()
  transport.deliverResponse(createErrorEnvelope({
    requestId: 'request-1', sequence: 1,
    error: { code: 'COMMAND_REJECTED', message: 'INVALID_PHASE_TRANSITION' },
  }))
  assert.equal(await pending, false)
  assert.equal(runtime.getState().status, 'error')
})
