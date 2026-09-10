import assert from 'node:assert/strict'
import test from 'node:test'
import { createEngineWorkerHandler } from '../src/engine-worker-handler.ts'
import { createCommandEnvelope, createInitialWorkerRequest } from '../src/engine-worker.ts'
import { parseProjectionSnapshot } from '../src/projection.ts'

const clone = (value: unknown): Record<string, any> => JSON.parse(JSON.stringify(value)) as Record<string, any>
function projection(): Record<string, any> {
  const handler = createEngineWorkerHandler(260426, '1993-02-02')
  const actions = [{ kind: 'start', mode: 'mandate', scenarioId: 'fictional-expanded-3.0.0-mandate' },
    { kind: 'choose', intent: 'budget', choice: 'balanced' }, { kind: 'choose', intent: 'vote', choice: 'submit' }]
  let output: unknown
  for (const [index, action] of actions.entries()) {
    const response = handler.handle(createInitialWorkerRequest({ requestId: `projection-${index}`, sequence: index + 1,
      command: createCommandEnvelope({ commandId: `projection-${index}`, idempotencyKey: `projection-${index}`, issuedAt: '2026-09-10T00:00:00.000Z', expectedSequence: index,
        type: 'expanded-action', payload: { schemaVersion: 1, rulesId: 'fictional-republic-3.0.0', action } }) }))
    if (response?.kind !== 'ViewModelEnvelope') throw new Error(`Expected real expanded snapshot: ${JSON.stringify(response)}`)
    output = response.projection
  }
  return clone(output)
}

test('actual expanded projection is detached, immutable and exact across nested public collections', () => {
  const raw = projection()
  assert.ok(raw.expanded.causes.length > 0)
  const parsed = parseProjectionSnapshot(raw)
  assert.equal(parsed.ok, true)
  if (!parsed.ok) throw new Error(parsed.error)
  const saved = JSON.stringify(parsed.value)
  raw.expanded.causes[0].kind = 'invented'
  raw.events[0].command.action.choice = 'withdraw'
  assert.equal(JSON.stringify(parsed.value), saved)
  assert.equal(Object.isFrozen(parsed.value.expanded?.causes[0].breakdown), true)
  assert.equal(Object.isFrozen(parsed.value.events?.[0]), true)
  assert.equal(parseProjectionSnapshot(clone(parsed.value)).ok, true)
})

test('expanded projection rejects private fields, mismatched envelopes and altered lifecycle data', () => {
  const original = projection()
  const mutations: Array<(value: Record<string, any>) => void> = [
    (value) => { value.extra = 1 },
    (value) => { value.expanded.base = {} },
    (value) => { value.expanded.simulation.seed = 1 },
    (value) => { value.expanded.causes[0].hiddenState = 1 },
    (value) => { value.expanded.causes[0].originOperationId = 'op:9999' },
    (value) => { value.expanded.causeCount += 1 },
    (value) => { value.expanded.pendingEffects.push({ ...value.expanded.causes[0], status: 'paid' }) },
    (value) => { value.expanded.identity.rulePackHash = `sha256:${'0'.repeat(64)}` },
    (value) => { value.kpis.seed = 1 },
    (value) => { value.kpis.treasury += 1 },
    (value) => { value.deltas.hiddenRisk = 1 },
    (value) => { value.metrics.find((item: any) => item.id === 'finance.treasury').delta += 1 },
    (value) => { value.metrics[0].validity.to = value.date },
    (value) => { value.date = '1993-03-02' },
    (value) => { value.tick += 1 },
    (value) => { value.sequence = 1 },
    (value) => { value.events[0].operationId = 'op:0002' },
    (value) => { value.events[0].command.rulesId = 'fictional-republic-3.1.0' },
    (value) => { value.events.push(clone(value.events[0])) },
    (value) => { value.changedDomains = [] },
    (value) => { value.uncertainty = 'unknown' },
    (value) => { delete value.expanded },
  ]
  for (const mutation of mutations) {
    const input = clone(original); mutation(input)
    assert.equal(parseProjectionSnapshot(input).ok, false)
  }
})

test('direct expanded projection parsing bounds hostile input before cloning and never invokes getters', () => {
  const original = projection()
  let calls = 0
  const accessor = clone(original)
  Object.defineProperty(accessor.expanded, 'simulation', { enumerable: true, get() { calls += 1; return {}; } })
  const nested = clone(original)
  Object.defineProperty(nested.expanded.causes[0], 'breakdown', { enumerable: true, get() { calls += 1; return []; } })
  const outer = clone(original)
  Object.defineProperty(outer, 'date', { enumerable: true, get() { calls += 1; return original.date; } })
  const cycle = clone(original); cycle.expanded.causes = [cycle]
  const deep = clone(original); let node: unknown = 0
  for (let index = 0; index < 20000; index += 1) node = { node }
  deep.expanded.simulation = node
  const broad = clone(original); broad.expanded.causes = Array(121).fill(original.expanded.causes[0])
  const text = clone(original); text.expanded.simulation.news = 'x'.repeat(600000)
  const sparse = clone(original); sparse.expanded.causes = new Array(120)
  const hidden = clone(original); Object.defineProperty(hidden.expanded, 'seed', { value: 1 })
  for (const input of [accessor, nested, outer, cycle, deep, broad, text, sparse, hidden, new Proxy(original, {})]) assert.equal(parseProjectionSnapshot(input).ok, false)
  assert.equal(calls, 0)
  assert.equal(parseProjectionSnapshot(original).ok, true)
})
