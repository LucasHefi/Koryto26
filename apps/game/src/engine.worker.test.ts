import assert from 'node:assert/strict'
import test from 'node:test'
import { createEngineCommand, createEngineCommandRequest } from '../../../packages/worker-bridge/src/index.ts'
import { createCommandEnvelope, createEngineWorkerTransport } from '../../../packages/app-integration/src/index.ts'
import { createEngineWorkerBootstrap, createEngineWorkerHandler } from './engine.worker.ts'
import type { ProjectionSnapshot } from '../../../packages/app-integration/src/projection.ts'
import { createCanonicalTimeline, replayCanonicalTimeline } from '../../../packages/engine-core/src/index.ts'

function request(sequence: number, idempotencyKey: string) {
  return createEngineCommandRequest({ requestId: `r-${sequence}`, sequence, command: createEngineCommand({ commandId: `c-${sequence}`, idempotencyKey, issuedAt: '2026-08-16T00:00:00.000Z', expectedSequence: sequence - 1, type: 'advance', payload: { unit: 'day', amount: 1 } }) })
}

function syntheticRequest(sequence: number, type: string, payload: Record<string, unknown> = {}) {
  return createEngineCommandRequest({
    requestId: `synthetic-r-${sequence}`,
    sequence,
    command: createCommandEnvelope({
      commandId: `synthetic-c-${sequence}`,
      idempotencyKey: `synthetic-key-${sequence}`,
      issuedAt: '2026-08-16T00:00:00.000Z',
      expectedSequence: sequence - 1,
      type,
      payload,
    }),
  })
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
  const altered = handler.handle({ ...request(1, 'one'), command: { ...request(1, 'one').command, payload: { unit: 'day', amount: 2 } } })
  const stale = handler.handle(request(3, 'three'))
  assert.equal(first?.kind, 'ViewModelEnvelope')
  assert.deepEqual(duplicate, first)
  assert.equal(altered?.kind, 'ErrorEnvelope')
  if (altered?.kind === 'ErrorEnvelope') assert.equal(altered.error.details?.sequenceConsumed, false)
  assert.equal(stale?.kind, 'ErrorEnvelope')
  assert.equal((stale as { readonly error?: { readonly code: string } }).error?.code, 'OUT_OF_ORDER')
  assert.equal((stale as { readonly error?: { readonly details?: { readonly sequenceConsumed?: boolean } } }).error?.details?.sequenceConsumed, false)
})

test('browser and in-process adapters replay only exact cached request results', () => {
  for (const adapter of [
    createEngineWorkerHandler(260426, '2026-04-01'),
    createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01' }),
  ]) {
    const responses: unknown[] = []
    if ('subscribe' in adapter) adapter.subscribe((message) => responses.push(message))
    const firstRequest = request(1, 'exact')
    const first = 'handle' in adapter ? adapter.handle(firstRequest) : (adapter.postMessage(firstRequest), responses.at(-1))
    const replay = 'handle' in adapter ? adapter.handle(firstRequest) : (adapter.postMessage(firstRequest), responses.at(-1))
    assert.deepEqual(replay, first)
    const forged = { ...firstRequest, command: { ...firstRequest.command, payload: { unit: 'day', amount: 2 } } }
    const forgedResponse = 'handle' in adapter ? adapter.handle(forged) : (adapter.postMessage(forged), responses.at(-1))
    assert.equal((forgedResponse as { readonly kind: string }).kind, 'ErrorEnvelope')
    const second = request(2, 'next')
    const secondResponse = 'handle' in adapter ? adapter.handle(second) : (adapter.postMessage(second), responses.at(-1))
    assert.equal((secondResponse as { readonly kind: string }).kind, 'ViewModelEnvelope')
    assert.equal((secondResponse as { readonly sequence: number }).sequence, 2)
  }
})

test('worker result ledgers freeze every envelope and evict exact duplicates FIFO without mutation', () => {
  const deeplyFrozen = (value: unknown): boolean => {
    if (value === null || typeof value !== 'object') return true
    return Object.isFrozen(value) && Reflect.ownKeys(value).every((key) => deeplyFrozen((value as Record<string | symbol, unknown>)[key]))
  }
  for (const adapter of [
    createEngineWorkerHandler(260426, '2026-04-01'),
    createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01' }),
  ]) {
    const responses: unknown[] = []
    if ('subscribe' in adapter) adapter.subscribe((message) => responses.push(message))
    for (let sequence = 1; sequence <= 65; sequence += 1) {
      const message = request(sequence, `ledger-${sequence}`)
      const response = 'handle' in adapter ? adapter.handle(message) : (adapter.postMessage(message), responses.at(-1))
      assert.equal(deeplyFrozen(response), true)
    }
    const evicted = request(1, 'ledger-1')
    const rejected = 'handle' in adapter ? adapter.handle(evicted) : (adapter.postMessage(evicted), responses.at(-1))
    assert.equal((rejected as { readonly kind: string }).kind, 'ErrorEnvelope')
    assert.equal(deeplyFrozen(rejected), true)
    const next = request(66, 'ledger-66')
    const accepted = 'handle' in adapter ? adapter.handle(next) : (adapter.postMessage(next), responses.at(-1))
    assert.equal((accepted as { readonly kind: string }).kind, 'ViewModelEnvelope')
    assert.equal((accepted as { readonly sequence: number }).sequence, 66)
  }
})

test('invalid synthetic requests are non-consuming and explicitly marked across worker adapters', () => {
  for (const adapter of [
    createEngineWorkerHandler(260426, '2026-04-01'),
    createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01' }),
  ]) {
    const responses: unknown[] = []
    if ('subscribe' in adapter) adapter.subscribe((message) => responses.push(message))
    const invalid = syntheticRequest(1, 'synthetic-unknown', { unexpected: true })
    const first = 'handle' in adapter ? adapter.handle(invalid) : (adapter.postMessage(invalid), responses.at(-1))
    const replay = 'handle' in adapter ? adapter.handle(invalid) : (adapter.postMessage(invalid), responses.at(-1))
    assert.equal(JSON.stringify(replay), JSON.stringify(first))
    assert.equal((first as { readonly kind: string }).kind, 'ErrorEnvelope')
    assert.equal((first as { readonly error?: { readonly code: string; readonly details?: { readonly sequenceConsumed?: boolean } } }).error?.code, 'INVALID_COMMAND')
    assert.equal((first as { readonly error?: { readonly details?: { readonly sequenceConsumed?: boolean } } }).error?.details?.sequenceConsumed, false)
    const valid = syntheticRequest(1, 'synthetic-open-agenda')
    const recovered = 'handle' in adapter ? adapter.handle(valid) : (adapter.postMessage(valid), responses.at(-1))
    assert.equal((recovered as { readonly kind: string }).kind, 'ViewModelEnvelope')
    assert.equal((recovered as { readonly sequence: number }).sequence, 1)
  }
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

test('worker completes the synthetic loop with event metadata and explicit uncertainty', () => {
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  const commands: readonly [string, Record<string, unknown>][] = [
    ['synthetic-open-agenda', {}],
    ['synthetic-open-negotiation', {}],
    ['synthetic-make-offer', { offerId: 'offer-1', actorId: 'party-birch', subject: 'support' }],
    ['synthetic-respond-offer', { outcome: 'accepted' }],
    ['synthetic-propose-legislation', { proposalId: 'law-1', title: 'A law' }],
    ['synthetic-approve-legislation', {}],
    ['synthetic-implement', {}],
    ['synthetic-advance-time', { days: 7 }],
    ['synthetic-implement', {}],
    ['synthetic-publish-media', { mediaId: 'media-1', headline: 'A headline' }],
    ['synthetic-publish-poll', { pollId: 'poll-1', subjectId: 'party-aurora', share: 51, marginOfError: 2 }],
    ['synthetic-start-election', {}],
    ['synthetic-resolve-election', { votes: [60, 25, 15] }],
  ]
  const responses = commands.map(([type, payload], index) => handler.handle(syntheticRequest(index + 1, type, payload)))
  assert.equal(responses[6]?.kind, 'ErrorEnvelope')
  assert.equal((responses[6] as { readonly error?: { readonly code: string } }).error?.code, 'COMMAND_REJECTED')
  const finalResponse = responses.at(-1)
  assert.equal(finalResponse?.kind, 'ViewModelEnvelope')
  if (finalResponse?.kind === 'ViewModelEnvelope') {
    const projection = finalResponse.projection as Record<string, unknown>
    const synthetic = projection.synthetic as Record<string, unknown>
    assert.equal(synthetic.phase, 'complete')
    assert.equal(synthetic.pollCount, 1)
    assert.deepEqual(synthetic.election, {
      votes: [60, 25, 15],
      seats: [60, 25, 15],
      winner: 'player',
      reason: 'player plurality',
    })
    assert.equal((projection.events as readonly unknown[]).length, 1)
  }
})

test('both worker adapters publish uncertain poll projections with identical frozen event metadata', () => {
  const commands: readonly [string, Record<string, unknown>][] = [
    ['synthetic-open-agenda', {}], ['synthetic-open-negotiation', {}], ['synthetic-make-offer', { offerId: 'o', actorId: 'a', subject: 's' }],
    ['synthetic-respond-offer', { outcome: 'accepted' }], ['synthetic-propose-legislation', { proposalId: 'p', title: 'A law' }],
    ['synthetic-approve-legislation', {}], ['synthetic-advance-time', { days: 7 }], ['synthetic-implement', {}],
    ['synthetic-publish-media', { mediaId: 'm', headline: 'A headline' }], ['synthetic-publish-poll', { pollId: 'poll', subjectId: 'a', share: 51, marginOfError: 2 }],
  ]
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  const browserResponse = commands.map(([type, payload], index) => handler.handle(syntheticRequest(index + 1, type, payload))).at(-1)
  const transport = createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01' })
  const responses: unknown[] = []
  transport.subscribe((message) => responses.push(message))
  commands.forEach(([type, payload], index) => transport.postMessage(syntheticRequest(index + 1, type, payload)))
  const inProcessResponse = responses.at(-1) as { readonly kind?: string; readonly projection?: ProjectionSnapshot }
  assert.equal(browserResponse?.kind, 'ViewModelEnvelope')
  assert.equal(inProcessResponse.kind, 'ViewModelEnvelope')
  const browserProjection = (browserResponse as unknown as { readonly projection: ProjectionSnapshot }).projection
  const inProcessProjection = inProcessResponse.projection!
  assert.equal(browserProjection.uncertainty, 'uncertain')
  assert.equal(inProcessProjection.uncertainty, 'uncertain')
  assert.deepEqual(browserProjection.events, inProcessProjection.events)
  assert.deepEqual(browserProjection.events?.[0], { type: 'synthetic-command', commandType: 'synthetic-publish-poll', date: '2026-04-08' })
  assert.equal(Object.isFrozen(browserProjection), true)
  assert.equal(Object.isFrozen(browserProjection.events), true)
  assert.equal(Object.isFrozen(inProcessProjection), true)
})

test('unknown synthetic commands fail closed before consuming sequence or transport state', () => {
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  const invalid = handler.handle(syntheticRequest(1, 'synthetic-unknown', { unexpected: true }))
  assert.equal(invalid?.kind, 'ErrorEnvelope')
  assert.equal((invalid as { readonly error?: { readonly code: string } }).error?.code, 'INVALID_COMMAND')
  const valid = handler.handle(syntheticRequest(1, 'synthetic-open-agenda'))
  assert.equal(valid?.kind, 'ViewModelEnvelope')
})

test('browser-worker handler and in-process transport produce equal synthetic responses', () => {
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  const transport = createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01' })
  const commands: readonly [string, Record<string, unknown>][] = [
    ['synthetic-open-agenda', {}],
    ['synthetic-open-negotiation', {}],
    ['synthetic-make-offer', { offerId: 'offer-1', actorId: 'party-birch', subject: 'support' }],
    ['synthetic-respond-offer', { outcome: 'rejected', reason: 'insufficient support' }],
    ['synthetic-propose-legislation', { proposalId: 'law-1', title: 'A law' }],
  ]
  const inProcess: unknown[] = []
  transport.subscribe((message) => inProcess.push(message))
  for (const [type, payload] of commands) {
    const sequence = inProcess.length + 1
    const message = syntheticRequest(sequence, type, payload)
    const browserResponse = handler.handle(message)
    transport.postMessage(message)
    assert.equal(JSON.stringify(browserResponse), JSON.stringify(inProcess.at(-1)))
  }
})

test('mixed synthetic and legacy commands retain one authoritative projection timeline', () => {
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  const synthetic = handler.handle(syntheticRequest(1, 'synthetic-open-agenda'))
  const legacy = handler.handle(request(2, 'legacy-after-synthetic'))
  assert.equal(synthetic?.kind, 'ViewModelEnvelope')
  assert.equal(legacy?.kind, 'ViewModelEnvelope')
  if (synthetic?.kind === 'ViewModelEnvelope') {
    assert.equal(synthetic.sequence, 1)
    assert.equal(synthetic.projection?.sequence, synthetic.sequence)
    assert.equal(synthetic.projection?.stateHash, synthetic.stateHash)
    assert.equal((synthetic.viewModel as Record<string, unknown>).date, '2026-04-01')
  }
  if (legacy?.kind === 'ViewModelEnvelope') {
    const projection = legacy.projection as Record<string, unknown>
    assert.equal(projection.date, '2026-04-02')
    assert.equal(legacy.sequence, 2)
    assert.equal(projection.sequence, legacy.sequence)
    assert.equal(projection.stateHash, legacy.stateHash)
    assert.notEqual(legacy.stateHash, synthetic?.kind === 'ViewModelEnvelope' ? synthetic.stateHash : undefined)
    assert.equal((legacy.viewModel as Record<string, unknown>).date, projection.date)
    assert.deepEqual(projection.synthetic, {
      phase: 'agenda', sequence: 1, provenance: 'synthetic-test', negotiation: 'idle',
      legislation: 'idle', implementation: 'pending', mediaCount: 0, pollCount: 0, election: null,
    })
    assert.equal(Object.isFrozen(projection), true)
    assert.equal(Object.isFrozen(projection.synthetic), true)
  }
})

test('browser, in-process, and canonical replay agree after a rejected mixed transport slot', () => {
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  const transport = createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01' })
  const messages = [
    syntheticRequest(1, 'synthetic-open-agenda'),
    syntheticRequest(2, 'synthetic-open-agenda'),
    request(3, 'legacy-after-rejection'),
  ]
  const inProcess: unknown[] = []
  transport.subscribe((message) => inProcess.push(message))
  const browser = messages.map((message) => handler.handle(message))
  for (const message of messages) transport.postMessage(message)

  assert.equal(browser[1]?.kind, 'ErrorEnvelope')
  assert.deepEqual(inProcess[1], browser[1])
  assert.equal(browser[2]?.kind, 'ViewModelEnvelope')
  assert.deepEqual(inProcess[2], browser[2])
  if (browser[2]?.kind === 'ViewModelEnvelope') {
    const replay = replayCanonicalTimeline(createCanonicalTimeline(260426, '2026-04-01'), [
      { kind: 'synthetic', command: { type: 'synthetic-open-agenda' } },
      { kind: 'synthetic', command: { type: 'synthetic-open-agenda' } },
      { kind: 'legacy', command: { type: 'advance', unit: 'day', amount: 1 } },
    ])
    assert.equal(replay.steps[1]?.accepted, false)
    assert.equal(replay.finalSnapshot.timeline.sequence, browser[2].sequence)
    assert.equal(replay.finalSnapshot.hash, browser[2].stateHash)
    assert.equal((browser[2].projection as Record<string, unknown>).sequence, replay.finalSnapshot.timeline.sequence)
  }
})

test('published worker projections are recursively immutable', () => {
  const handler = createEngineWorkerHandler(260426, '2026-04-01')
  const response = handler.handle(syntheticRequest(1, 'synthetic-open-agenda'))
  assert.equal(response?.kind, 'ViewModelEnvelope')
  if (response?.kind === 'ViewModelEnvelope') {
    const projection = response.projection as Record<string, any>
    assert.equal(Object.isFrozen(projection.kpis), true)
    assert.equal(Object.isFrozen(projection.changedDomains), true)
    assert.equal(Object.isFrozen(projection.synthetic), true)
    assert.throws(() => { projection.synthetic.phase = 'complete' })
  }
})
