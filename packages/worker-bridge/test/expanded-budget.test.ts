import assert from 'node:assert/strict'
import test from 'node:test'
import { EXPANDED_DTO_BUDGET, EXPANDED_TRANSPORT_BUDGET } from '../src/expanded-budget.ts'
import { parseEngineCommand, parseWorkerBridgeRequest } from '../src/protocol.ts'

const startPayload = () => ({
  schemaVersion: 1, rulesId: 'fictional-republic-3.0.0',
  action: { kind: 'start', mode: 'mandate', scenarioId: 'fictional-expanded-3.0.0-mandate' },
})
const choosePayload = () => ({
  schemaVersion: 1, rulesId: 'fictional-republic-3.0.0',
  action: { kind: 'choose', intent: 'budget', choice: 'balanced' },
})
function command(payload: unknown = startPayload()): Record<string, unknown> {
  return {
    schemaVersion: 1, kind: 'EngineCommand', commandId: 'expanded-1', idempotencyKey: 'expanded-idempotency-1',
    issuedAt: '2026-09-10T00:00:00.000Z', expectedSequence: 0, type: 'expanded-action', payload,
  }
}
function request(rawCommand: unknown = command()): Record<string, unknown> {
  return { protocolVersion: 1, kind: 'EngineCommandRequest', requestId: 'request-1', sequence: 1, command: rawCommand }
}
function rejectBoth(rawCommand: unknown): void {
  assert.equal(parseEngineCommand(rawCommand).ok, false)
  assert.equal(parseWorkerBridgeRequest(request(rawCommand)).ok, false)
}
function jsonBytes(value: unknown): number {
  return encodeURIComponent(JSON.stringify(value)).replace(/%[A-F\d]{2}/gi, 'x').length
}
function chain(depth: number): unknown {
  let value: unknown = 'end'
  for (let index = 0; index < depth; index += 1) value = { nested: value }
  return value
}

test('expanded start/choose keep protocol one and detached complete wire payloads', () => {
  for (const payload of [startPayload(), choosePayload()]) {
    const rawCommand = command(payload)
    const parsed = parseEngineCommand(rawCommand)
    assert.equal(parsed.ok, true)
    if (parsed.ok) {
      assert.deepEqual(parsed.value, rawCommand)
      assert.equal(parsed.value.payload === payload, false)
    }
    const rawRequest = request(rawCommand)
    const envelope = parseWorkerBridgeRequest(rawRequest)
    assert.equal(envelope.ok, true)
    if (envelope.ok) assert.deepEqual(envelope.value, rawRequest)
  }
})

test('expanded exact shapes reject unknown root/payload/action fields before inspecting their values', () => {
  let traps = 0
  const forbidden = new Proxy({}, {
    ownKeys() { traps += 1; throw new Error('unreachable') },
    getPrototypeOf() { traps += 1; throw new Error('unreachable') },
    getOwnPropertyDescriptor() { traps += 1; throw new Error('unreachable') },
  })
  assert.equal(parseWorkerBridgeRequest({ ...request(), extra: forbidden }).ok, false)
  rejectBoth({ ...command(), extra: forbidden })
  rejectBoth(command({ ...choosePayload(), effects: forbidden }))
  rejectBoth(command({ ...choosePayload(), type: 'expanded-action' }))
  rejectBoth(command({ ...choosePayload(), action: { ...choosePayload().action, force: forbidden } }))
  assert.equal(traps, 0)
})

test('expanded early preflight rejects huge/deep/aggregate/broad/sparse/cyclic values on both entrypoints', () => {
  const cycle: Record<string, unknown> = {}
  cycle.self = cycle
  const broad = Object.fromEntries(Array.from({ length: 10000 }, (_, index) => [`key${index}`, index]))
  const aggregate = Array.from({ length: 16 }, () => Array.from({ length: 16 }, () => 'x'.repeat(64)))
  for (const value of ['x'.repeat(100000), chain(20000), broad, aggregate, new Array(17), cycle, [], null, 2.5, Infinity]) {
    rejectBoth(command({ ...choosePayload(), action: value }))
    rejectBoth(command({ ...choosePayload(), action: { kind: 'choose', intent: 'budget', choice: value } }))
    assert.equal(parseWorkerBridgeRequest({ ...request(), extra: value }).ok, false)
    assert.equal(parseWorkerBridgeRequest({ ...request(), requestId: value }).ok, false)
  }
})

test('expanded data-only validation never invokes ordinary accessors at any level', () => {
  let reads = 0
  const accessor = (value: object, key: string) => Object.defineProperty(value, key, {
    enumerable: true, get() { reads += 1; throw new Error('getter must not execute') },
  })
  rejectBoth(accessor(command(), 'type'))
  rejectBoth(accessor(command(), 'payload'))
  rejectBoth(command(accessor(startPayload(), 'rulesId')))
  rejectBoth(command({ ...startPayload(), action: accessor(startPayload().action, 'mode') }))
  assert.equal(parseWorkerBridgeRequest(accessor(request(), 'command')).ok, false)
  assert.equal(parseWorkerBridgeRequest(accessor(request(), 'requestId')).ok, false)
  assert.equal(parseWorkerBridgeRequest(accessor({ ...request(), extra: 0 }, 'extra')).ok, false)
  assert.equal(reads, 0)
})

test('expanded rejects nonenumerable fields, symbols, custom prototypes and transparent/throwing/revoked Proxies', () => {
  for (const payload of [
    Object.defineProperty(startPayload(), 'rulesId', { enumerable: false }),
    { ...startPayload(), [Symbol('hidden')]: 1 },
    Object.assign(Object.create({ inherited: true }), startPayload()),
    new Proxy(startPayload(), {}),
    { ...startPayload(), action: new Proxy(startPayload().action, {}) },
    new Proxy(startPayload(), { ownKeys() { throw new Error('trap') } }),
  ]) rejectBoth(command(payload))
  rejectBoth(new Proxy(command(), {}))
  assert.equal(parseWorkerBridgeRequest(new Proxy(request(), {})).ok, false)
  assert.equal(parseWorkerBridgeRequest(Object.defineProperty(request(), 'sequence', { enumerable: false })).ok, false)
  const revocable = Proxy.revocable(command(), {})
  revocable.revoke()
  rejectBoth(revocable.proxy)
})

function dtoWithBytes(target: number): ReturnType<typeof choosePayload> {
  // These structurally valid strings deliberately are not domain registry IDs.
  // This isolates the bridge byte budget from the engine's enum validation.
  for (let removed = 0; removed < 5; removed += 1) {
    for (let controls = 0; controls <= 192 - removed; controls += 1) {
      const characters = '\u0000'.repeat(controls) + 'a'.repeat(192 - removed - controls)
      const payload = {
        schemaVersion: 1, rulesId: characters.slice(0, 64),
        action: { kind: 'choose', intent: characters.slice(64, 128), choice: characters.slice(128) },
      }
      if (jsonBytes({ type: 'expanded-action', ...payload }) === target) return payload
    }
  }
  throw new Error(`Cannot construct ${target}-byte DTO`)
}

test('expanded DTO budget counts the complete type-bearing JSON including escaped strings', () => {
  assert.equal(EXPANDED_DTO_BUDGET.maxUtf8Bytes, 1024)
  const atLimit = dtoWithBytes(1024)
  assert.equal(jsonBytes({ type: 'expanded-action', ...atLimit }), 1024)
  assert.equal(parseEngineCommand(command(atLimit)).ok, true)
  assert.equal(parseWorkerBridgeRequest(request(command(atLimit))).ok, true)
  const overLimit = dtoWithBytes(1025)
  assert.equal(jsonBytes(overLimit) < 1024, true)
  rejectBoth(command(overLimit))
})

test('expanded DTO string units and UTF-8 bytes handle multibyte, escapes and lone surrogates', () => {
  for (const text of ['ž'.repeat(64), '界'.repeat(64), '😀'.repeat(32), '\n'.repeat(64), '"'.repeat(64), '\\'.repeat(64)]) {
    const payload = { ...choosePayload(), action: { kind: 'choose', intent: 'budget', choice: text } }
    assert.equal(parseEngineCommand(command(payload)).ok, true)
  }
  for (const text of ['ž'.repeat(65), '😀'.repeat(33)]) {
    rejectBoth(command({ ...choosePayload(), action: { kind: 'choose', intent: 'budget', choice: text } }))
  }
  for (const text of ['\u0000'.repeat(64), '\ud800'.repeat(64), '\udc00'.repeat(64)]) {
    rejectBoth(command({ schemaVersion: 1, rulesId: text, action: { kind: 'choose', intent: text, choice: text } }))
  }
})

function transportWithBytes(target: number, envelope: boolean): Record<string, unknown> {
  const slots = envelope ? 4 : 3
  for (let removed = 0; removed < 5; removed += 1) {
    for (let controls = 0; controls <= slots * 256 - removed; controls += 1) {
      const characters = '\u0000'.repeat(controls) + 'a'.repeat(slots * 256 - removed - controls)
      const rawCommand = {
        ...command(choosePayload()), commandId: characters.slice(0, 256),
        idempotencyKey: characters.slice(256, 512), issuedAt: characters.slice(512, 768),
      }
      if (!envelope && removed > 0) rawCommand.issuedAt = characters.slice(512)
      const candidate = envelope ? { ...request(rawCommand), requestId: characters.slice(768) } : rawCommand
      if (jsonBytes(candidate) === target) return candidate
    }
  }
  throw new Error(`Cannot construct ${target}-byte transport`)
}

test('expanded complete transport budget includes request siblings and all command headers', () => {
  assert.equal(EXPANDED_TRANSPORT_BUDGET.maxUtf8Bytes, 4096)
  for (const envelope of [false, true]) {
    const parse = envelope ? parseWorkerBridgeRequest : parseEngineCommand
    const atLimit = transportWithBytes(4096, envelope)
    const overLimit = transportWithBytes(4097, envelope)
    assert.equal(jsonBytes(atLimit), 4096)
    assert.equal(parse(atLimit).ok, true)
    assert.equal(parse(overLimit).ok, false)
  }
  rejectBoth({ ...command(), commandId: 'a'.repeat(257) })
  assert.equal(parseWorkerBridgeRequest({ ...request(), requestId: 'a'.repeat(257) }).ok, false)
})

test('expanded payload/header malformed scalar metadata is rejected without coercion', () => {
  for (const value of [NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, '0', {}, []]) {
    rejectBoth({ ...command(), expectedSequence: value })
  }
  for (const value of [2, '1', null, undefined]) rejectBoth(command({ ...startPayload(), schemaVersion: value }))
  for (const value of [{ kind: 'configure-policy' }, { kind: 'choose', intent: 'budget' }, { kind: 'start', mode: 'mandate' }]) {
    rejectBoth(command({ ...startPayload(), action: value }))
  }
  const unsupported = parseWorkerBridgeRequest({ ...request(), protocolVersion: 2 })
  assert.equal(unsupported.ok, false)
  if (!unsupported.ok) assert.equal(unsupported.error.code, 'UNSUPPORTED_VERSION')
})

test('original campaign and generic command limits/serialization stay on the original branch', () => {
  for (const rawCommand of [
    { ...command(), type: 'campaign-action', payload: { intent: 'budget', choice: 'balanced' } },
    { ...command(), type: 'previous-generic', commandId: 'h'.repeat(300), payload: { long: '界'.repeat(5000), fractional: 1.5 } },
  ]) {
    const direct = parseEngineCommand(rawCommand)
    const envelope = parseWorkerBridgeRequest(request(rawCommand))
    assert.equal(direct.ok, true)
    assert.equal(envelope.ok, true)
    if (direct.ok) assert.equal(JSON.stringify(direct.value), JSON.stringify(rawCommand))
    if (envelope.ok) assert.equal(JSON.stringify(envelope.value), JSON.stringify(request(rawCommand)))
  }
})
