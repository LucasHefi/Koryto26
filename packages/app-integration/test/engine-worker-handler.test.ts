import assert from 'node:assert/strict'
import test from 'node:test'
import { createEngineWorkerHandler } from '../src/engine-worker-handler.ts'
import { createCommandEnvelope, createEngineWorkerTransport, createInitialWorkerRequest } from '../src/engine-worker.ts'
import { parseProjectionSnapshot } from '../src/projection.ts'
import { applyCanonicalCampaignCommand, consumeCanonicalTimelineSlot, createCanonicalTimeline, createCanonicalTimelineSnapshot } from '../../engine-core/src/index.ts'
import { toCampaignProjection, type CampaignAction } from '../../engine-core/src/game-campaign.ts'
import type { EngineCommandRequest, WorkerBridgeResponse } from '../../worker-bridge/src/protocol.ts'

const seed = 260426
const initialDate = '1993-02-02'

function request(sequence: number, type = 'adjust-treasury', payload: Record<string, unknown> = { delta: 1 }, identity = `${sequence}`): EngineCommandRequest {
  return createInitialWorkerRequest({ requestId: `request-${identity}`, sequence, command: createCommandEnvelope({ commandId: `command-${identity}`, idempotencyKey: `key-${identity}`, issuedAt: '2026-09-09T00:00:00.000Z', expectedSequence: sequence - 1, type, payload }) })
}

function isDeeplyFrozen(value: unknown): boolean {
  return value === null || typeof value !== 'object' || (Object.isFrozen(value) && Reflect.ownKeys(value).every((key) => isDeeplyFrozen((value as Record<string | symbol, unknown>)[key])))
}

/** Run each assertion through both the direct boundary and its headless transport adapter. */
function runtime() {
  const handler = createEngineWorkerHandler(seed, initialDate)
  const transport = createEngineWorkerTransport({ seed, initialDate })
  const delivered: unknown[] = []
  transport.subscribe((message) => delivered.push(message))
  return {
    transport,
    send(message: unknown): WorkerBridgeResponse | undefined {
      const before = delivered.length
      const response = handler.handle(message)
      transport.postMessage(message as EngineCommandRequest)
      assert.deepEqual(delivered.slice(before), response === undefined ? [] : [response])
      if (response !== undefined) assert.equal(isDeeplyFrozen(response), true)
      return response
    },
  }
}

function ready(response: WorkerBridgeResponse | undefined) {
  if (response?.kind !== 'ViewModelEnvelope') throw new Error(`Expected accepted response: ${JSON.stringify(response)}`)
  assert.equal(parseProjectionSnapshot(response.projection).ok, true)
  return response
}

function rejected(response: WorkerBridgeResponse | undefined, code: string, sequenceConsumed = false) {
  if (response?.kind !== 'ErrorEnvelope') throw new Error('Expected error response')
  assert.equal(response.error.code, code)
  // Existing consumed domain errors omit the marker; adapters treat them as consumed.
  assert.equal(response.error.details?.sequenceConsumed !== false, sequenceConsumed)
  return response
}

test('shared boundary discards malformed envelopes before recording requests or consuming identity', () => {
  const worker = runtime()
  let getterCalls = 0
  const accessor = { ...request(1), get command() { getterCalls += 1; throw new Error('must not execute') } }
  const cyclic: Record<string, unknown> = {}
  cyclic.self = cyclic
  const malformed = [
    null, [], { kind: 'EngineCommandRequest' }, { ...request(1), protocolVersion: 2 },
    { ...request(1), sequence: 0 }, { ...request(1), unexpected: true }, accessor,
    { ...request(1), command: { ...request(1).command, payload: cyclic } },
    { ...request(1), command: { ...request(1).command, payload: { delta: Number.NaN } } },
  ]
  for (const message of malformed) assert.equal(worker.send(message), undefined)
  assert.equal(getterCalls, 0)
  assert.equal(worker.transport.receivedRequests().length, 0)
  const accepted = ready(worker.send(request(1)))
  assert.equal(accepted.sequence, 1)
  assert.equal((accepted.viewModel as Record<string, unknown>).treasury, 1)
  assert.equal(worker.transport.receivedRequests().length, 1)
})

test('equivalent key order replays the immutable result, while altered request identity never overwrites it', () => {
  const worker = runtime()
  const original = request(1, 'advance', { unit: 'day', amount: 1 })
  const first = ready(worker.send(original))
  const reordered = { ...original, command: { ...original.command, payload: { amount: 1, unit: 'day' } } }
  assert.equal(worker.send(reordered), first)
  rejected(worker.send({ ...original, command: { ...original.command, commandId: 'altered-command' } }), 'DUPLICATE_REQUEST')
  rejected(worker.send({ ...original, command: { ...original.command, payload: { amount: 2, unit: 'day' } } }), 'DUPLICATE_REQUEST')
  assert.equal(worker.send(original), first)
  const next = ready(worker.send(request(2, 'advance', { unit: 'day', amount: 1 })))
  assert.equal((next.viewModel as Record<string, unknown>).date, '1993-02-04')
  assert.equal((first.viewModel as Record<string, unknown>).date, '1993-02-03')
})

test('out-of-order errors retain their exact retry result after a sequence gap closes', () => {
  const worker = runtime()
  const premature = request(2)
  const firstError = rejected(worker.send(premature), 'OUT_OF_ORDER')
  const first = ready(worker.send(request(1)))
  assert.equal(worker.send(premature), firstError)
  const next = ready(worker.send(request(2, 'adjust-treasury', { delta: 2 }, 'corrected-second')))
  assert.equal((first.viewModel as Record<string, unknown>).treasury, 1)
  assert.equal((next.viewModel as Record<string, unknown>).treasury, 3)
})

test('malformed commands keep a reusable slot, while domain rejection consumes and caches it once', () => {
  for (const [type, malformed, unavailable, available] of [
    ['campaign-action', { intent: 'start', choice: 'invented' }, { intent: 'vote', choice: 'submit' }, { intent: 'start', choice: 'standard' }],
    ['synthetic-open-agenda', { extra: true }, undefined, {}],
  ] as const) {
    const worker = runtime()
    rejected(worker.send(request(1, type, malformed)), 'INVALID_COMMAND')
    const command = unavailable === undefined ? request(1, 'synthetic-implement', {}) : request(1, type, unavailable)
    const error = rejected(worker.send(command), 'COMMAND_REJECTED', true)
    assert.equal(worker.send(command), error)
    rejected(worker.send(request(1, type, available)), 'DUPLICATE_REQUEST')
    const accepted = ready(worker.send(request(2, type, available)))
    assert.equal(accepted.sequence, 2)
    assert.equal((accepted.viewModel as Record<string, unknown>).date, initialDate)
  }
})

test('error-driven FIFO eviction never forgets consumed idempotency keys or reapplies an old request', () => {
  const worker = runtime()
  const original = request(1, 'adjust-treasury', { delta: 7 })
  const first = ready(worker.send(original))
  for (let index = 0; index < 63; index += 1) rejected(worker.send(request(100 + index)), 'OUT_OF_ORDER')
  assert.equal(worker.send(original), first)
  // Exact retries do not refresh insertion order in the 64-result FIFO ledger.
  rejected(worker.send(request(200)), 'OUT_OF_ORDER')
  rejected(worker.send(original), 'OUT_OF_ORDER')
  const reused = request(2, 'adjust-treasury', { delta: 100 }, 'old-key-new-request')
  rejected(worker.send({ ...reused, command: { ...reused.command, idempotencyKey: original.command.idempotencyKey } }), 'OUT_OF_ORDER')
  const next = ready(worker.send(request(2, 'adjust-treasury', { delta: 2 }, 'fresh-key')))
  assert.equal((next.viewModel as Record<string, unknown>).treasury, 9)
  assert.equal((first.viewModel as Record<string, unknown>).treasury, 7)
})

test('campaign v1 and every v2 mode match direct canonical hashes, public projection and rejection slots', () => {
  for (const mode of ['standard', 'mandate', 'crisis', 'career', 'sandbox'] as const) {
    const worker = runtime()
    let timeline = createCanonicalTimeline(seed, initialDate)
    for (let sequence = 1; sequence <= 8; sequence += 1) {
      const selection = sequence === 1 ? { intent: 'start', choice: mode }
        : sequence === 2 ? { intent: 'election', choice: 'run' }
          : timeline.campaign === undefined ? undefined : toCampaignProjection(timeline.campaign).actions[0]
      if (selection === undefined) throw new Error('Expected available campaign action')
      const command = { type: 'campaign-action', intent: selection.intent, choice: selection.choice } as CampaignAction
      const result = applyCanonicalCampaignCommand(timeline, command, sequence)
      const message = request(sequence, command.type, { intent: command.intent, choice: command.choice })
      const response = worker.send(message)
      if (!result.accepted) {
        assert.equal(sequence, 2)
        rejected(response, 'COMMAND_REJECTED', true)
        timeline = consumeCanonicalTimelineSlot(timeline, sequence)
      } else {
        timeline = result.timeline
        const accepted = ready(response)
        assert.equal(accepted.stateHash, createCanonicalTimelineSnapshot(timeline).hash)
        if (timeline.campaign === undefined) throw new Error('Expected canonical campaign')
        assert.deepEqual(accepted.projection?.campaign, toCampaignProjection(timeline.campaign))
        const campaign = accepted.projection?.campaign as Record<string, unknown>
        assert.equal(campaign.schemaVersion, mode === 'standard' ? 1 : 2)
        assert.equal(Object.hasOwn(campaign, 'cohorts'), false)
        assert.equal(Object.hasOwn(campaign, 'seed'), false)
        assert.equal(Object.hasOwn(accepted, 'canonicalState'), false)
      }
      assert.equal(worker.send(message), response)
    }
  }
})
