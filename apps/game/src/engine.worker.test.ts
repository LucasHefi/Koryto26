import assert from 'node:assert/strict'
import test from 'node:test'
import { createEngineCommand, createEngineCommandRequest } from '../../../packages/worker-bridge/src/index.ts'
import { createEngineWorkerBootstrap, createEngineWorkerHandler } from './engine.worker.ts'
import type { ProjectionSnapshot } from '../../../packages/app-integration/src/projection.ts'

function request(sequence: number, idempotencyKey: string) {
  return createEngineCommandRequest({ requestId: `r-${sequence}`, sequence, command: createEngineCommand({ commandId: `c-${sequence}`, idempotencyKey, issuedAt: '2026-08-16T00:00:00.000Z', expectedSequence: sequence - 1, type: 'advance', payload: { unit: 'day', amount: 1 } }) })
}

test('worker owns canonical state and exposes only immutable KPI projection', () => {
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  const response = handler.handle(request(1, 'one'))
  assert.equal(response?.kind, 'ViewModelEnvelope')
  if (response?.kind === 'ViewModelEnvelope') {
    const viewModel = response.viewModel as Record<string, unknown>
    assert.equal(viewModel.date, '2026-04-02')
    assert.equal('seed' in viewModel, false)
    assert.equal('state' in viewModel, false)
    assert.equal((response.projection as Record<string, unknown>).provenance, 'simulated')
    assert.equal(response.projection?.dayIndex, 1)
    assert.equal(response.projection?.sequence, 1)
  }
})

test('worker publishes typed treasury and explicit unavailable domain metrics', () => {
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  const response = handler.handle(request(1, 'typed-metrics'))
  assert.equal(response?.kind, 'ViewModelEnvelope')
  if (response?.kind === 'ViewModelEnvelope') {
    const projection = response.projection as { readonly metrics: readonly Record<string, unknown>[] }
    assert.deepEqual(projection.metrics.map((metric) => metric.id), [
      'finance.treasury',
      'finance.public-debt',
      'finance.debt-to-gdp',
      'economy.gdp',
      'economy.inflation',
    ])
    assert.deepEqual(projection.metrics[0], {
      id: 'finance.treasury',
      status: 'known',
      value: 0,
      unit: 'currency',
      period: 'as-of',
      validity: { from: '2026-04-02', to: null },
      delta: 0,
      provenance: 'engine-core',
    })
    assert.equal(projection.metrics[1]?.status, 'unavailable')
    assert.equal('value' in (projection.metrics[1] ?? {}), false)
    assert.equal(projection.metrics[1]?.unavailableReason, 'not-modeled')
  }
})

test('worker rejects duplicate and stale requests before canonical mutation', () => {
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  const first = handler.handle(request(1, 'one'))
  const duplicate = handler.handle(request(1, 'one'))
  const stale = handler.handle(request(3, 'three'))
  assert.equal(first?.kind, 'ViewModelEnvelope')
  assert.equal(duplicate?.kind, 'ErrorEnvelope')
  assert.equal(stale?.kind, 'ErrorEnvelope')
  assert.equal((stale as { readonly error?: { readonly code: string } }).error?.code, 'OUT_OF_ORDER')
})

test('worker boundary fails closed for malformed input', () => {
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  assert.equal(handler.handle({ kind: 'EngineCommandRequest', protocolVersion: 1 }), undefined)
})

test('domain rejection consumes ordered transport identity but does not mutate state', () => {
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  const rejected = handler.handle({ ...request(1, 'one'), command: { ...request(1, 'one').command, type: 'advance', payload: { unit: 'day', amount: 0 } } })
  const accepted = handler.handle(request(2, 'two'))
  assert.equal(rejected?.kind, 'ErrorEnvelope')
  assert.equal((rejected as { readonly error?: { readonly code: string } }).error?.code, 'COMMAND_REJECTED')
  assert.equal(accepted?.kind, 'ViewModelEnvelope')
  if (accepted?.kind === 'ViewModelEnvelope') assert.equal((accepted.viewModel as Record<string, unknown>).date, '2026-04-02')
})

test('worker bootstrap accepts validated custom seed and date initialization', () => {
  const bootstrap = createEngineWorkerBootstrap(1, '2025-01-01')
  assert.equal(bootstrap.handle({ kind: 'EngineWorkerInit', seed: 2, initialDate: '2030-05-06' }), undefined)
  const response = bootstrap.handle(request(1, 'custom'))
  assert.equal(response?.kind, 'ViewModelEnvelope')
  if (response?.kind === 'ViewModelEnvelope') assert.equal((response.viewModel as Record<string, unknown>).date, '2030-05-07')
})

test('worker bootstrap fails closed for hostile init proxies', () => {
  const bootstrap = createEngineWorkerBootstrap(1, '2025-01-01')
  const hostile = new Proxy(Object.create({ kind: 'EngineWorkerInit' }), {
    ownKeys() {
      throw new Error('hostile ownKeys')
    },
    get() {
      throw new Error('hostile accessor')
    },
    getPrototypeOf() {
      throw new Error('hostile prototype')
    },
  })

  assert.doesNotThrow(() => assert.equal(bootstrap.handle(hostile), undefined))
})

test('worker bootstrap safely copies valid init data before consuming it', () => {
  const bootstrap = createEngineWorkerBootstrap(1, '2025-01-01')
  const init = Object.create(null)
  Object.defineProperties(init, {
    kind: { value: 'EngineWorkerInit', enumerable: true },
    seed: { value: 2, enumerable: true },
    initialDate: { value: '2030-05-06', enumerable: true },
  })
  const hostile = new Proxy(init, {
    get() {
      throw new Error('hostile accessor')
    },
  })

  assert.doesNotThrow(() => assert.equal(bootstrap.handle(hostile), undefined))
  const response = bootstrap.handle(request(1, 'proxy-custom'))
  assert.equal(response?.kind, 'ViewModelEnvelope')
  if (response?.kind === 'ViewModelEnvelope') assert.equal((response.viewModel as Record<string, unknown>).date, '2030-05-07')
})

test('worker bootstrap rejects a negative seed without replacing the active handler', () => {
  const bootstrap = createEngineWorkerBootstrap(1, '2025-01-01')
  assert.equal(bootstrap.handle({ kind: 'EngineWorkerInit', seed: -1, initialDate: '2030-05-06' }), undefined)
  const response = bootstrap.handle(request(1, 'negative-seed'))
  assert.equal(response?.kind, 'ViewModelEnvelope')
  if (response?.kind === 'ViewModelEnvelope') assert.equal((response.viewModel as Record<string, unknown>).date, '2025-01-02')
})


test('worker maps exact immutable events for every variant and deterministically', () => {
  const commands = [
    ['advance', { unit: 'day', amount: 1 }],
    ['adjust-treasury', { delta: 4 }],
    ['set-paused', { paused: true }],
    ['record-fiscal-period', { taxRevenue: 10, spending: 3, debtChange: 2 }],
  ] as const
  const expected = [
    { type: 'advance', unit: 'day', amount: 1, fromDate: '2026-04-01', toDate: '2026-04-02', fromDayIndex: 0, toDayIndex: 1 },
    { type: 'adjust-treasury', delta: 4, fromTreasury: 0, toTreasury: 4 },
    { type: 'set-paused', fromPaused: false, toPaused: true },
    { type: 'record-fiscal-period', taxRevenue: 10, spending: 3, balance: 7, debtChange: 2, fromPublicDebt: 0, toPublicDebt: 2 },
  ] as const
  const run = () => {
    const handler = createEngineWorkerHandler(260426, '2026-04-01')
    return commands.map(([type, payload], index) => {
      const sequence = index + 1
      const response = handler.handle(createEngineCommandRequest({ requestId: `event-${sequence}`, sequence, command: createEngineCommand({ commandId: `event-command-${sequence}`, idempotencyKey: `event-key-${sequence}`, issuedAt: '2026-08-17T00:00:00.000Z', expectedSequence: index, type, payload }) }))
      assert.equal(response?.kind, 'ViewModelEnvelope')
      if (response?.kind !== 'ViewModelEnvelope') throw new Error('Expected view-model response')
      const projection = response.projection as unknown as ProjectionSnapshot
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
