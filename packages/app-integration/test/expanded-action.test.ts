import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createApplicationIntegration,
  createEngineWorkerTransport,
  createTrustedAction,
  createTrustedExpandedAction,
  deserializeTrustedAction,
  deserializeTrustedExpandedAction,
  isTrustedAction,
  isTrustedExpandedAction,
  serializeTrustedAction,
  serializeTrustedExpandedAction,
  type AppAction,
  type TrustedExpandedAction,
} from '../src/index.ts'
import { createApplicationIntegration as createDirectApplicationIntegration } from '../src/application.ts'
import { EXPANDED_COMMAND_LIMITS } from '../../engine-core/src/expanded/command.ts'
import { EXPANDED_DTO_BUDGET } from '../../worker-bridge/src/expanded-budget.ts'

const start = (mode = 'mandate') => ({
  type: 'expanded-action', schemaVersion: 1, rulesId: 'fictional-republic-3.0.0',
  action: { kind: 'start', mode, scenarioId: `fictional-expanded-3.0.0-${mode}` },
})
const choose = () => ({
  type: 'expanded-action', schemaVersion: 1, rulesId: 'fictional-republic-3.0.0',
  action: { kind: 'choose', intent: 'budget', choice: 'balanced' },
})
function expectTypeError(run: () => unknown): void {
  try { run() } catch (error) { assert.equal(error instanceof TypeError, true); return }
  assert.equal(true, false, 'Expected TypeError')
}

test('expanded factory fully validates all four starts and choose, returning detached deeply frozen tokens', () => {
  assert.deepEqual(EXPANDED_COMMAND_LIMITS, EXPANDED_DTO_BUDGET)
  for (const input of [...['mandate', 'crisis', 'career', 'sandbox'].map(start), choose()]) {
    const trusted = createTrustedExpandedAction(input)
    assert.deepEqual(trusted, input)
    assert.equal(trusted === input, false)
    assert.equal(trusted.action === input.action, false)
    assert.equal(Object.isFrozen(trusted), true)
    assert.equal(Object.isFrozen(trusted.action), true)
    assert.equal(isTrustedExpandedAction(trusted), true)
    assert.equal(isTrustedExpandedAction(input), false)
    const serialized = serializeTrustedExpandedAction(trusted)
    assert.equal(serialized, JSON.stringify(input))
    const restored = deserializeTrustedExpandedAction(serialized)
    assert.deepEqual(restored, trusted)
    assert.equal(restored === trusted, false)
    assert.equal(isTrustedExpandedAction(restored), true)
  }
  const mutable = choose()
  const detached = createTrustedExpandedAction(mutable)
  mutable.action.choice = 'fabricated'
  assert.equal(detached.action.kind === 'choose' && detached.action.choice, 'balanced')
})

test('expanded capability is neither transferable by copying nor accepted as an existing AppAction', () => {
  const trusted = createTrustedExpandedAction(start())
  for (const input of [start(), { ...trusted }, JSON.parse(JSON.stringify(trusted)), new Proxy(trusted, {}), createTrustedAction('pause-requested', true)]) {
    assert.equal(isTrustedExpandedAction(input), false)
    expectTypeError(() => serializeTrustedExpandedAction(input as TrustedExpandedAction))
  }
  assert.equal(isTrustedAction(trusted), false)
  expectTypeError(() => serializeTrustedAction(trusted as unknown as AppAction))
  expectTypeError(() => deserializeTrustedAction(serializeTrustedExpandedAction(trusted)))
  expectTypeError(() => (createTrustedAction as unknown as (...args: unknown[]) => unknown)('expanded-action', start()))
})

test('expanded trust predicate does not inspect hostile candidates or trigger traps', () => {
  let traps = 0
  const hostile = new Proxy({}, {
    get() { traps += 1; throw new Error('get') },
    getPrototypeOf() { traps += 1; throw new Error('prototype') },
    ownKeys() { traps += 1; throw new Error('keys') },
    getOwnPropertyDescriptor() { traps += 1; throw new Error('descriptor') },
  })
  assert.equal(isTrustedExpandedAction(hostile), false)
  expectTypeError(() => serializeTrustedExpandedAction(hostile as TrustedExpandedAction))
  assert.equal(traps, 0)
})

test('expanded factory rejects invalid exact schemas, unknown rules, mode/scenario mismatch and forbidden choices', () => {
  for (const input of [
    undefined, null, [], 1, 'expanded-action',
    { ...start(), schemaVersion: 2 }, { ...start(), schemaVersion: '1' },
    { ...start(), type: 'campaign-action' }, { ...start(), rulesId: 'fictional-republic-3.2.0' },
    { ...start(), effects: {} }, { ...start(), action: { ...start().action, mode: 'career' } },
    start('unknown'), { ...start(), action: { ...start().action, scenarioId: 'unknown' } },
    { ...choose(), action: { kind: 'choose', intent: 'start', choice: 'mandate' } },
    { ...choose(), action: { kind: 'choose', intent: 'budget', choice: 'fabricated' } },
    { ...choose(), action: { kind: 'choose', intent: 'budget', choice: {} } },
    { ...choose(), action: { kind: 'choose', intent: 'budget', choice: 'balanced', force: true } },
    { ...start(), action: { kind: 'configure-policy', policyId: 'policy:education', intensity: 2 } },
  ]) expectTypeError(() => createTrustedExpandedAction(input))
})

test('expanded factory rejects accessors without invoking getters or traversing unknown fields', () => {
  let getters = 0
  let traps = 0
  const accessor = (value: object, key: string) => Object.defineProperty(value, key, {
    enumerable: true, get() { getters += 1; throw new Error('unexpected getter') },
  })
  const forbidden = new Proxy({}, {
    getPrototypeOf() { traps += 1; throw new Error('unexpected traversal') },
    ownKeys() { traps += 1; throw new Error('unexpected traversal') },
    getOwnPropertyDescriptor() { traps += 1; throw new Error('unexpected traversal') },
  })
  for (const input of [
    accessor(start(), 'type'), accessor(start(), 'action'), accessor(start(), 'rulesId'),
    { ...start(), action: accessor(start().action, 'mode') },
    { ...start(), callback: forbidden }, { ...choose(), action: { ...choose().action, effects: forbidden } },
  ]) expectTypeError(() => createTrustedExpandedAction(input))
  assert.equal(getters, 0)
  assert.equal(traps, 0)
})

test('expanded factory rejects Proxy, nonenumerable, symbol, custom prototype, cycle and resource attacks', () => {
  let deep: unknown = 'end'
  for (let index = 0; index < 20000; index += 1) deep = { child: deep }
  const cycle: Record<string, unknown> = {}
  cycle.self = cycle
  const revocable = Proxy.revocable(start(), {})
  revocable.revoke()
  for (const input of [
    new Proxy(start(), {}), { ...start(), action: new Proxy(start().action, {}) }, revocable.proxy,
    new Proxy(start(), { ownKeys() { throw new Error('trap') } }),
    Object.defineProperty(start(), 'schemaVersion', { enumerable: false }),
    { ...start(), action: Object.defineProperty(start().action, 'mode', { enumerable: false }) },
    { ...start(), [Symbol('hidden')]: true }, Object.assign(Object.create({ inherited: true }), start()),
    { ...start(), action: Object.assign(Object.create({ inherited: true }), start().action) },
    { ...start(), action: cycle }, { ...start(), action: deep },
    { ...start(), action: new Array(100000) },
    { ...choose(), action: { kind: 'choose', intent: 'budget', choice: 'x'.repeat(100000) } },
    { ...choose(), action: { kind: 'choose', intent: 'budget', choice: '😀'.repeat(33) } },
    { ...choose(), action: { kind: 'choose', intent: 'budget', choice: '\u0000'.repeat(64) } },
    Object.fromEntries(Array.from({ length: 10000 }, (_, index) => [`k${index}`, 'x'])),
  ]) expectTypeError(() => createTrustedExpandedAction(input))
})

test('expanded serialized bytes are bounded before JSON.parse, including multibyte input', () => {
  const originalParse = JSON.parse
  let parses = 0
  JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
    parses += 1
    return originalParse(...args)
  }) as typeof JSON.parse
  try {
    for (const serialized of [' '.repeat(1025), 'x'.repeat(100000), '界'.repeat(400), new String('{}')]) {
      expectTypeError(() => deserializeTrustedExpandedAction(serialized as string))
    }
    assert.equal(parses, 0)
    const serialized = JSON.stringify(start())
    const atLimit = serialized + ' '.repeat(1024 - serialized.length)
    assert.equal(isTrustedExpandedAction(deserializeTrustedExpandedAction(atLimit)), true)
    assert.equal(parses, 1)
    expectTypeError(() => deserializeTrustedExpandedAction(atLimit + ' '))
    assert.equal(parses, 1)
  } finally { JSON.parse = originalParse }
  for (const serialized of ['null', '[]', '{}', '{', '['.repeat(100) + '0' + ']'.repeat(100), JSON.stringify({ ...start(), extra: 1 })]) {
    expectTypeError(() => deserializeTrustedExpandedAction(serialized))
  }
})

test('both dispatch adapters reject raw or copied expanded data and accept only the separate trusted capability', async () => {
  for (const createIntegration of [createApplicationIntegration, createDirectApplicationIntegration]) {
    const worker = createEngineWorkerTransport({ seed: 0x26, initialDate: '2025-01-01', issuedAt: '2026-09-10T00:00:00.000Z' })
    const app = createIntegration({ transport: worker })
    const trusted = createTrustedExpandedAction(start())
    for (const input of [start(), { ...trusted }, JSON.parse(JSON.stringify(trusted))]) {
      const result = await app.dispatchAction(input)
      assert.equal(result.ok, false)
      if (!result.ok) assert.equal(result.error.code, 'INVALID_COMMAND')
    }
    assert.equal(worker.receivedRequests().length, 0)
    const state = app.getState()
    assert.equal(state.status, 'error')
    if (state.status === 'error') assert.equal(state.sequence, 0)
    const recovered = await app.dispatchAction(trusted)
    assert.equal(recovered.ok, true)
    if (recovered.ok) assert.equal(recovered.value.projection.expanded?.operationId, 'op:0001')
    assert.equal(worker.receivedRequests()[0]?.command.commandId, 'app-command-1')
    assert.equal(worker.receivedRequests()[0]?.sequence, 1)
    app.close()
  }
})
