import assert from 'node:assert/strict'
import test from 'node:test'
import { EXPANDED_RESPONSE_LIMITS, EXPANDED_PUBLIC_MODEL_LIMITS, preflightExpandedProjection, preflightExpandedResponse } from '../src/expanded-response-budget.ts'
import { parseWorkerBridgeResponse } from '../src/protocol.ts'

const projection = (extra: unknown = null) => ({
  expanded: { schemaVersion: 3, extra },
  events: [{ type: 'expanded-command', schemaVersion: 1, command: { type: 'expanded-action', schemaVersion: 1, rulesId: 'fictional-republic-3.0.0', action: { kind: 'choose', intent: 'budget', choice: 'balanced' } }, operationId: 'op:0002', date: '1993-02-02' }],
})
const envelope = (value: unknown = projection()) => ({ protocolVersion: 1, kind: 'ViewModelEnvelope', requestId: 'request-2', sequence: 2, stateHash: 'fnv1a64:123456789abcdef0', viewModel: { date: '1993-02-02' }, projection: value })
function rejects(value: unknown): void {
  assert.equal(preflightExpandedProjection(value).status, 'invalid')
  assert.equal(preflightExpandedResponse(envelope(value)).status, 'invalid')
  assert.equal(parseWorkerBridgeResponse(envelope(value)).ok, false)
}
function jsonBytes(value: unknown): number { return encodeURIComponent(JSON.stringify(value)).replace(/%[A-F\d]{2}/gi, 'x').length }

test('expanded response preflight produces detached data before the generic parser', () => {
  const value = projection({ sample: ['ě', '😀', '\ud800', '\n'] })
  const direct = preflightExpandedProjection(value)
  assert.equal(direct.status, 'valid')
  if (direct.status === 'valid') {
    assert.equal(JSON.stringify(direct.value), JSON.stringify(value))
    assert.equal(direct.value.expanded === value.expanded, false)
  }
  assert.equal(preflightExpandedResponse(envelope(value)).status, 'valid')
  assert.equal(parseWorkerBridgeResponse(envelope(value)).ok, true)
  const byEvent = { events: value.events }
  assert.equal(preflightExpandedProjection(byEvent).status, 'valid')
})

test('new response guard rejects excessive depth, breadth, strings and arrays before general traversal', () => {
  let deep: unknown = 0
  for (let index = 0; index < 20000; index += 1) deep = { nested: deep }
  const cycle: Record<string, unknown> = {}; cycle.self = cycle
  for (const value of [deep, cycle, 'x'.repeat(100000), Array.from({ length: 121 }, () => 0), new Array(120),
    Object.fromEntries(Array.from({ length: 65 }, (_, index) => [`k${index}`, 0])),
    Array.from({ length: 60 }, () => 'a'.repeat(2500)),
    Array.from({ length: 120 }, () => Object.fromEntries(Array.from({ length: 64 }, (_, index) => [`k${index}`, [0, 1, 2]]))),
  ]) rejects(projection(value))
  assert.equal(preflightExpandedResponse({ ...envelope(), unrelated: deep }).status, 'invalid')
})

test('expanded response getters never run and Proxy/custom/symbol/nonenumerable fields fail closed', () => {
  let reads = 0
  const getter = (value: object, key: string) => Object.defineProperty(value, key, { enumerable: true, get() { reads += 1; throw new Error('must not execute') } })
  rejects(getter(projection(), 'expanded'))
  rejects(projection(getter({}, 'private')))
  assert.equal(preflightExpandedResponse(getter(envelope(), 'projection')).status, 'invalid')
  for (const value of [new Proxy(projection(), {}), projection(new Proxy({}, {})), Object.assign(Object.create({ inherited: true }), projection()),
    { ...projection(), [Symbol('hidden')]: 0 }, Object.defineProperty(projection(), 'expanded', { enumerable: false }),
    projection(JSON.parse('{"__proto__":{"polluted":true}}')),
  ]) rejects(value)
  assert.equal(reads, 0)
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false)
})

function withBytes(target: number): ReturnType<typeof envelope> {
  // Padding belongs to the outer projection wrapper; nested model has a smaller cap.
  const padded = (padding: string[]) => envelope({ ...projection(), resourcePadding: padding })
  const empty = padded(Array.from({ length: 36 }, () => ''))
  let remaining = target - jsonBytes(empty)
  const strings: string[] = []
  for (let index = 0; index < 36; index += 1) {
    const controls = Math.min(2500, Math.floor(remaining / 6))
    remaining -= controls * 6
    const ascii = Math.min(2500 - controls, remaining)
    remaining -= ascii
    strings.push('\u0000'.repeat(controls) + 'a'.repeat(ascii))
  }
  assert.equal(remaining, 0)
  return padded(strings)
}

function modelWithBytes(target: number): { schemaVersion: number; padding: string[] } {
  const model = { schemaVersion: 3, padding: Array.from({ length: 18 }, () => '') }
  let remaining = target - jsonBytes(model)
  model.padding = model.padding.map(() => {
    const controls = Math.min(2500, Math.floor(remaining / 6)); remaining -= controls * 6
    const ascii = Math.min(2500 - controls, remaining); remaining -= ascii
    return '\u0000'.repeat(controls) + 'a'.repeat(ascii)
  })
  assert.equal(remaining, 0)
  return model
}

test('nested public budget is enforced before inspecting or cloning the outer wrapper', () => {
  const at = { ...projection(), expanded: modelWithBytes(EXPANDED_PUBLIC_MODEL_LIMITS.maxUtf8Bytes) }
  const above = { ...projection(), expanded: modelWithBytes(EXPANDED_PUBLIC_MODEL_LIMITS.maxUtf8Bytes + 1) }
  assert.equal(jsonBytes(at.expanded), 262144)
  assert.equal(preflightExpandedProjection(at).status, 'valid')
  assert.equal(preflightExpandedResponse(envelope(at)).status, 'valid')
  rejects(above)
  let visited = 0
  const lateSibling = new Proxy({}, { ownKeys() { visited += 1; return [] } })
  assert.equal(preflightExpandedProjection({ ...above, lateSibling }).status, 'invalid')
  assert.equal(preflightExpandedResponse({ ...envelope(above), lateSibling }).status, 'invalid')
  assert.equal(visited, 0)
  // Positive control: a within-budget model reaches inspection of the sibling.
  assert.equal(preflightExpandedProjection({ ...at, lateSibling }).status, 'invalid')
  assert.equal(visited > 0, true)
})

test('whole expanded response limit counts escaped UTF-8 and rejects one byte above it', () => {
  const atLimit = withBytes(EXPANDED_RESPONSE_LIMITS.maxUtf8Bytes)
  const above = withBytes(EXPANDED_RESPONSE_LIMITS.maxUtf8Bytes + 1)
  assert.equal(jsonBytes(atLimit), 524288)
  assert.equal(preflightExpandedResponse(atLimit).status, 'valid')
  assert.equal(parseWorkerBridgeResponse(atLimit).ok, true)
  assert.equal(preflightExpandedResponse(above).status, 'invalid')
  assert.equal(parseWorkerBridgeResponse(above).ok, false)
})

test('legacy response branches retain existing data and limits', () => {
  const legacy = envelope({ campaign: { text: 'a'.repeat(4000), fractional: 1.5 } })
  assert.equal(preflightExpandedProjection(legacy.projection).status, 'other')
  assert.equal(preflightExpandedResponse(legacy).status, 'other')
  const parsed = parseWorkerBridgeResponse(legacy)
  assert.equal(parsed.ok, true)
  if (parsed.ok) assert.equal(JSON.stringify(parsed.value), JSON.stringify(legacy))
})
