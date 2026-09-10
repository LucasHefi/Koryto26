import assert from 'node:assert/strict'
import test from 'node:test'
import { applyCanonicalCampaignCommand, createCanonicalTimeline, createCanonicalTimelineSnapshot } from '../../engine-core/src/index.ts'
import { toCampaignProjection, type CampaignIntent, type CampaignProjection, type GameMode } from '../../engine-core/src/game-campaign.ts'
import { MAX_SIMULATION_ACTIONS, parseSimulationPlan, runSimulation, type SimulationAction, type SimulationPlan, type SimulationTraceEntry } from '../src/simulation.ts'

function plan(actions: readonly SimulationAction[] = [{ intent: 'start', choice: 'standard' }]): SimulationPlan {
  return { schemaVersion: 1, seed: 42, initialDate: '2025-01-01', actions }
}

function invalid(input: unknown): void {
  let rejected = false
  try { parseSimulationPlan(input) } catch (error) { rejected = error instanceof TypeError }
  assert.equal(rejected, true)
}

function assertFrozen(value: unknown): void {
  if (value === null || typeof value !== 'object') return
  assert.equal(Object.isFrozen(value), true)
  for (const child of Object.values(value)) assertFrozen(child)
}

/** Fixture policy reads only public choices and projections, independently of the runner. */
function pick(projection: CampaignProjection): SimulationAction {
  const preferences: Partial<Record<CampaignIntent, string>> = {
    policy: 'investment', negotiate: 'birch:services', 'respond-event': 'transparent',
    advance: 'month', communicate: 'facts', next: 'continue', election: 'run',
    budget: projection.schemaVersion === 2 && projection.mode === 'crisis' ? 'prudent' : 'balanced',
    allocate: 'need', amend: 'balanced', institution: projection.schemaVersion === 2 && projection.stage === 'court' ? 'review' : 'accept',
    campaign: projection.schemaVersion === 2 && projection.career.resources >= 6 ? 'research' : 'rest',
    'form-government': 'birch:services', opposition: 'oversight',
  }
  if (projection.schemaVersion === 2) preferences.policy = projection.levels.education < 2 ? 'education' : projection.levels.investment < 2 ? 'investment' : projection.mode === 'crisis' && projection.levels.stability < 1 ? 'stability' : 'maintain'
  const action = projection.actions.find((action) => action.choice === preferences[action.intent]) ?? projection.actions.find((action) => action.choice !== 'retire')
  if (action === undefined) throw new Error('Fixture has no available action before completion.')
  return { intent: action.intent, choice: action.choice }
}

function completeFixture(mode: GameMode): { plan: SimulationPlan; trace: readonly SimulationTraceEntry[]; projection: CampaignProjection } {
  const seed = mode === 'standard' ? 42 : 260426
  const initialDate = mode === 'standard' ? '2025-01-01' : '2026-01-01'
  let timeline = createCanonicalTimeline(seed, initialDate)
  const actions: SimulationAction[] = []
  const trace: SimulationTraceEntry[] = []
  let action: SimulationAction = { intent: 'start', choice: mode }
  for (let index = 0; index < MAX_SIMULATION_ACTIONS; index += 1) {
    const result = applyCanonicalCampaignCommand(timeline, { type: 'campaign-action', ...action }, index + 1)
    assert.equal(result.accepted, true, result.errors.join('; '))
    timeline = result.timeline
    if (timeline.campaign === undefined) throw new Error('Fixture campaign did not start.')
    const projection = toCampaignProjection(timeline.campaign)
    actions.push(action)
    trace.push({ index, ...action, stateHash: createCanonicalTimelineSnapshot(timeline).hash, date: projection.date })
    if (projection.phase === 'complete') return { plan: { schemaVersion: 1, seed, initialDate, actions }, trace, projection }
    action = pick(projection)
  }
  throw new Error('Fixture exceeded the simulation limit.')
}

for (const mode of ['standard', 'mandate', 'crisis', 'career', 'sandbox'] as const) {
  test(`completes ${mode} with exact canonical hashes, public projection and deterministic replay`, async () => {
    const fixture = completeFixture(mode)
    const first = await runSimulation(fixture.plan)
    const second = await runSimulation(JSON.parse(JSON.stringify(fixture.plan)))
    assert.equal(first.status, 'completed')
    assert.equal(first.provenance, 'simulated')
    assert.equal(first.failure, undefined)
    assert.deepEqual(first.trace, fixture.trace)
    assert.deepEqual(first.projection, fixture.projection)
    assert.deepEqual(second, first)
    assertFrozen(first)
    for (const forbidden of ['cohorts', 'preference', 'canonical', 'startDayIndex', 'eventCost', 'integrityRisk']) assert.equal(JSON.stringify(first).includes(`"${forbidden}":`), false)
    if (mode === 'standard') assert.equal(first.trace[0].stateHash, 'fnv1a64:c19ddd39f83c481f')
    else {
      assert.equal(first.projection?.schemaVersion, 2)
      if (first.projection?.schemaVersion === 2) assert.equal(first.projection.mode, mode)
    }
  })
}

test('exhausting a valid finite prefix pauses and extending it preserves every prior canonical hash', async () => {
  const fixture = completeFixture('standard')
  const prefix = { ...fixture.plan, actions: fixture.plan.actions.slice(0, 11) }
  const partial = await runSimulation(prefix)
  const completed = await runSimulation(fixture.plan)
  assert.equal(partial.status, 'paused')
  assert.equal(partial.failure, undefined)
  assert.equal(partial.trace.length, 11)
  assert.deepEqual(completed.trace.slice(0, 11), partial.trace)
  assert.equal(partial.projection?.date, partial.trace[10].date)
  assert.equal(partial.projection?.phase === 'complete', false)
})

test('stops on the first supported but unavailable action and preserves the last accepted projection', async () => {
  const prefix = plan([{ intent: 'start', choice: 'standard' }, { intent: 'policy', choice: 'investment' }])
  const accepted = await runSimulation(prefix)
  const rejected = await runSimulation({ ...prefix, actions: [...prefix.actions, { intent: 'election', choice: 'run' }, { intent: 'negotiate', choice: 'birch:services' }] })
  assert.equal(rejected.status, 'rejected')
  assert.deepEqual(rejected.trace, accepted.trace)
  assert.deepEqual(rejected.projection, accepted.projection)
  assert.equal(rejected.failure?.index, 2)
  assert.equal(rejected.failure?.code, 'REMOTE_ERROR')
  assert.ok(rejected.failure?.message)
  assertFrozen(rejected)
  const incompatibleMode = await runSimulation(plan([{ intent: 'start', choice: 'standard' }, { intent: 'budget', choice: 'balanced' }]))
  assert.equal(incompatibleMode.status, 'rejected')
  assert.equal(incompatibleMode.failure?.index, 1)
  assert.equal(incompatibleMode.trace.length, 1)
})

test('rejects supplied commands after terminal completion instead of silently ignoring them', async () => {
  const fixture = completeFixture('standard')
  const report = await runSimulation({ ...fixture.plan, actions: [...fixture.plan.actions, { intent: 'start', choice: 'mandate' }] })
  assert.equal(report.status, 'rejected')
  assert.equal(report.failure?.index, fixture.plan.actions.length)
  assert.deepEqual(report.trace, fixture.trace)
  assert.deepEqual(report.projection, fixture.projection)
  assert.equal(report.projection?.phase, 'complete')
})

test('rejects invalid schemas, seeds, calendar dates, extra fields and unsupported action grammar', () => {
  for (const input of [null, undefined, false, 1, 'plan', [], () => plan(), new Date('2026-01-01T00:00:00.000Z'), Object.create(plan())]) invalid(input)
  for (const schemaVersion of [0, 2, '1', null]) invalid({ ...plan(), schemaVersion })
  for (const seed of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '42', {}, 42n]) invalid({ ...plan(), seed })
  for (const initialDate of ['', '2025-2-01', '2025-02-29', '2024-02-30', '2025-13-01', '2025-01-00', '0000-01-01', '9998-01-02', '2025-01-01T00:00:00Z', '2025-01-01'.repeat(100), null, new Date('2026-01-01T00:00:00.000Z')]) invalid({ ...plan(), initialDate })
  for (const actions of [[], null, {}, 'start', [null], [{ intent: 'policy', choice: 'investment' }], [{ intent: 'start', choice: 'server' }], [{ intent: '__proto__', choice: 'standard' }], [{ intent: 'start', choice: 'standard', code: 'execute()' }], [{ intent: 'start', choice: 'standard' }, { intent: 'unknown', choice: 'standard' }], [{ intent: 'start', choice: 'standard' }, { intent: 'policy', choice: 'investment'.repeat(100) }]]) invalid({ ...plan(), actions })
  invalid({ ...plan(), actions: [{ intent: 'start', choice: 'mandate' }], initialDate: '9994-10-02' })
  invalid({ ...plan(), extra: 1 })
  invalid({ ...plan(), [Symbol('hidden')]: 1 })
  invalid(Object.defineProperty(plan(), 'hidden', { value: 1 }))
  invalid(Object.defineProperty(plan(), 'seed', { value: 42, enumerable: false }))
  invalid({ schemaVersion: 1, seed: 42, actions: plan().actions })
})

test('accepts supported seed/date boundaries and normalizes copied immutable input', () => {
  for (const seed of [0, Number.MAX_SAFE_INTEGER]) assert.equal(parseSimulationPlan({ ...plan(), seed }).seed, seed)
  for (const initialDate of ['0001-01-01', '2024-02-29', '9998-01-01']) assert.equal(parseSimulationPlan({ ...plan(), initialDate }).initialDate, initialDate)
  assert.equal(parseSimulationPlan({ ...plan([{ intent: 'start', choice: 'sandbox' }]), initialDate: '9994-10-01' }).initialDate, '9994-10-01')
  const action = Object.freeze({ intent: 'start', choice: 'standard' })
  const input = Object.freeze({ schemaVersion: 1, seed: 42, initialDate: '2025-01-01', actions: Object.freeze([action]) })
  const before = JSON.stringify(input)
  const parsed = parseSimulationPlan(input)
  assert.equal(JSON.stringify(input), before)
  assert.equal(parsed === input, false)
  assert.equal(parsed.actions === input.actions, false)
  assert.equal(parsed.actions[0] === action, false)
  assertFrozen(parsed)
  const nullPrototype = Object.assign(Object.create(null), input)
  assert.deepEqual(parseSimulationPlan(nullPrototype), parsed)
})

test('enforces the action bound before dispatch and rejects sparse or decorated arrays', () => {
  const boundary = Array.from({ length: MAX_SIMULATION_ACTIONS }, () => ({ intent: 'start', choice: 'standard' }))
  assert.equal(parseSimulationPlan({ ...plan(), actions: boundary }).actions.length, MAX_SIMULATION_ACTIONS)
  invalid({ ...plan(), actions: [...boundary, boundary[0]] })
  invalid({ ...plan(), actions: Array(MAX_SIMULATION_ACTIONS + 1) })
  const hole = [boundary[0], boundary[0]]
  delete hole[1]
  invalid({ ...plan(), actions: hole })
  invalid({ ...plan(), actions: Object.assign([boundary[0]], { hidden: true }) })
  invalid({ ...plan(), actions: Object.assign([boundary[0]], { [Symbol('hidden')]: true }) })
  invalid({ ...plan(), actions: Object.setPrototypeOf([boundary[0]], null) })
  invalid({ ...plan(), actions: Object.defineProperty([boundary[0]], '0', { value: boundary[0], enumerable: false }) })
})

test('does not execute getters at any accepted input boundary, callbacks, or coercion methods', async () => {
  let reads = 0
  const getter = { enumerable: true, get() { reads += 1; return 'unsafe' } }
  for (const field of ['schemaVersion', 'seed', 'initialDate', 'actions']) invalid(Object.defineProperty(plan(), field, getter))
  for (const field of ['intent', 'choice']) invalid(plan([Object.defineProperty({ intent: 'start', choice: 'standard' }, field, getter)]))
  invalid({ ...plan(), actions: Object.defineProperty([{ intent: 'start', choice: 'standard' }], '0', getter) })
  const executable = { toString() { reads += 1; return 'standard' }, valueOf() { reads += 1; return 42 }, toJSON() { reads += 1; return plan() } }
  invalid(executable)
  invalid({ ...plan(), seed: executable })
  invalid({ ...plan(), actions: [{ intent: 'start', choice: executable }] })
  let rejected = false
  try { await runSimulation({ ...plan(), actions: [...plan().actions, Object.defineProperty({ intent: 'policy', choice: 'investment' }, 'choice', getter)] }) } catch (error) { rejected = error instanceof TypeError }
  assert.equal(rejected, true)
  assert.equal(reads, 0)
})

test('rejects cyclic, transparent Proxy and revoked Proxy input without running a simulation', () => {
  const cycle = plan() as unknown as Record<string, unknown>
  cycle.actions = [cycle]
  invalid(cycle)
  invalid(new Proxy(plan(), {}))
  invalid({ ...plan(), actions: new Proxy([...plan().actions], {}) })
  invalid({ ...plan(), actions: [new Proxy(plan().actions[0], {})] })
  const revoked = Proxy.revocable(plan(), {})
  revoked.revoke()
  invalid(revoked.proxy)
  invalid(new Proxy(plan(), { getPrototypeOf() { throw new Error('blocked inspection') } }))
})

test('copies a plan before the first await so subsequent caller mutation cannot alter its execution', async () => {
  const actions = [{ intent: 'start', choice: 'standard' }, { intent: 'policy', choice: 'investment' }]
  const input = { schemaVersion: 1, seed: 42, initialDate: '2025-01-01', actions }
  const expected = JSON.parse(JSON.stringify(input))
  const pending = runSimulation(input)
  input.seed = 99
  actions[1].choice = 'stability'
  actions.push({ intent: 'election', choice: 'run' })
  const report = await pending
  assert.equal(report.status, 'paused')
  assert.deepEqual(report.plan, expected)
  assert.equal(report.projection?.policy?.id, 'investment')
})
