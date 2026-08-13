import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CrisisEventsError,
  advanceEventState,
  applyMitigation,
  createSeededRng,
  createEventState,
  evaluateTrigger,
  resolveEvent,
  type EventDefinition,
  type EventState,
  type RngPort,
} from '../src/index.ts'

const definitions: readonly EventDefinition[] = [
  {
    eventId: 'power-grid-failure',
    kind: 'crisis',
    label: 'Power grid failure',
    trigger: { indicator: 'grid-stress', atLeast: 70 },
    severity: 2,
    duration: 2,
    cooldown: 2,
    outcome: { low: 'blackout-local', high: 'blackout-wide' },
    mitigations: [
      { mitigationId: 'dispatch-generators', label: 'Dispatch generators', effort: 1, severityReduction: 1 },
    ],
    consequences: [
      { consequenceId: 'supply-shortage', targetEventId: 'supply-shortage', chance: 1, severity: 1 },
    ],
  },
  {
    eventId: 'street-protest',
    kind: 'protest',
    label: 'Street protest',
    trigger: { indicator: 'public-grievance', atLeast: 20 },
    severity: 1,
    duration: 5,
    cooldown: 1,
    escalation: { step: 1, max: 3, atIndicator: 'unrest' },
    outcome: { low: 'peaceful-march', high: 'clashes' },
    mitigations: [],
    consequences: [],
  },
]

class SequenceRng implements RngPort {
  private index = 0
  private readonly values: readonly number[]

  constructor(values: readonly number[]) {
    this.values = values
  }

  nextFloat(): number {
    const value = this.values[this.index] ?? this.values[this.values.length - 1] ?? 0
    this.index += 1
    return value
  }
}

function baseState(overrides: Partial<EventState> = {}): EventState {
  return {
    tick: 1,
    nextSequence: 1,
    definitions,
    active: [],
    cooldowns: {},
    consequences: [],
    ...overrides,
  }
}

test('uses only the injected RNG and produces the same outcome for the same seed stream', () => {
  const first = advanceEventState(baseState(), { indicators: { 'grid-stress': 80 } }, new SequenceRng([0.25]))
  const second = advanceEventState(baseState(), { indicators: { 'grid-stress': 80 } }, new SequenceRng([0.25]))

  assert.deepEqual(first, second)
  assert.equal(first.effects[0]?.type, 'event-triggered')
  assert.equal(first.state.active[0]?.outcomeId, 'blackout-local')
})

test('replays the same event outcome from the same deterministic seed', () => {
  const first = advanceEventState(baseState(), { indicators: { 'grid-stress': 80 } }, createSeededRng('seed:42'))
  const second = advanceEventState(baseState(), { indicators: { 'grid-stress': 80 } }, createSeededRng('seed:42'))

  assert.deepEqual(first.state.active, second.state.active)
  assert.deepEqual(first.effects, second.effects)
})

test('orders triggered events by definition order and then sequence', () => {
  const result = advanceEventState(
    baseState(),
    { indicators: { 'grid-stress': 80, 'public-grievance': 30 } },
    new SequenceRng([0.9, 0.1]),
  )

  assert.deepEqual(result.state.active.map((event) => event.eventId), ['power-grid-failure', 'street-protest'])
  assert.deepEqual(result.state.active.map((event) => event.sequence), [1, 2])
  assert.deepEqual(result.effects.map((effect) => effect.type), ['event-triggered', 'event-triggered'])
})

test('proposes and applies mitigation as an immutable state transition', () => {
  const triggered = advanceEventState(baseState(), { indicators: { 'grid-stress': 80 } }, new SequenceRng([0.9]))
  const proposal = triggered.state.active[0]
  assert.ok(proposal)

  const mitigated = applyMitigation(triggered.state, {
    eventSequence: proposal.sequence,
    mitigationId: 'dispatch-generators',
  })

  assert.equal(triggered.state.active[0]?.status, 'active')
  assert.equal(mitigated.state.active[0]?.status, 'mitigated')
  assert.equal(mitigated.state.active[0]?.severity, 1)
  assert.deepEqual(mitigated.effects, [{
    type: 'mitigation-applied',
    eventSequence: proposal.sequence,
    mitigationId: 'dispatch-generators',
    from: 'active',
    to: 'mitigated',
  }])
})

test('caps protest escalation at its configured maximum', () => {
  const first = advanceEventState(baseState(), { indicators: { 'public-grievance': 30, unrest: 100 } }, new SequenceRng([0]))
  const second = advanceEventState(first.state, { indicators: { 'public-grievance': 30, unrest: 100 } }, new SequenceRng([0]))
  const third = advanceEventState(second.state, { indicators: { 'public-grievance': 30, unrest: 100 } }, new SequenceRng([0]))
  const fourth = advanceEventState(third.state, { indicators: { 'public-grievance': 30, unrest: 100 } }, new SequenceRng([0]))

  assert.equal(first.state.active[0]?.escalation, 1)
  assert.equal(second.state.active[0]?.escalation, 2)
  assert.equal(third.state.active[0]?.escalation, 3)
  assert.equal(fourth.state.active[0]?.escalation, 3)
})

test('expires events and enforces cooldown before allowing a retrigger', () => {
  const triggered = advanceEventState(baseState(), { indicators: { 'grid-stress': 80 } }, new SequenceRng([0]))
  const stillActive = advanceEventState(triggered.state, { indicators: {} }, new SequenceRng([0]))
  const expired = advanceEventState(stillActive.state, { indicators: {} }, new SequenceRng([0]))
  const cooldown = advanceEventState(expired.state, { indicators: { 'grid-stress': 80 } }, new SequenceRng([0]))
  const cooldownAgain = advanceEventState(cooldown.state, { indicators: { 'grid-stress': 80 } }, new SequenceRng([0]))
  const ready = advanceEventState(cooldownAgain.state, { indicators: { 'grid-stress': 80 } }, new SequenceRng([0]))

  assert.equal(expired.state.active.length, 0)
  assert.equal(cooldown.state.active.length, 0)
  assert.equal(cooldownAgain.state.active.length, 0)
  assert.equal(ready.state.active.length, 1)
})

test('resolves consequence graph in stable breadth-first order', () => {
  const triggered = advanceEventState(baseState(), { indicators: { 'grid-stress': 80 } }, new SequenceRng([0]))
  const resolved = resolveEvent(triggered.state, triggered.state.active[0]!.sequence, 'resolved', new SequenceRng([0]))

  assert.deepEqual(resolved.state.consequences.map((consequence) => consequence.consequenceId), ['supply-shortage'])
  assert.deepEqual(resolved.effects.map((effect) => effect.type), ['event-resolved', 'consequence-emitted'])
})

test('rejects invalid trigger, RNG, mitigation, and state inputs', () => {
  assert.throws(
    () => evaluateTrigger({ indicator: 'x', atLeast: Number.NaN }, { indicators: { x: 1 } }),
    (error: unknown) => error instanceof CrisisEventsError && error.code === 'INVALID_INPUT',
  )
  assert.throws(
    () => advanceEventState(baseState(), { indicators: { 'grid-stress': 80 } }, { nextFloat: () => 1 }),
    (error: unknown) => error instanceof CrisisEventsError && error.code === 'INVALID_RNG',
  )
  assert.throws(
    () => applyMitigation(baseState(), { eventSequence: 99, mitigationId: 'missing' }),
    (error: unknown) => error instanceof CrisisEventsError && error.code === 'EVENT_NOT_FOUND',
  )
  assert.throws(
    () => createEventState([{ ...definitions[0]!, duration: 0 }]),
    (error: unknown) => error instanceof CrisisEventsError && error.code === 'INVALID_DEFINITION',
  )
  assert.throws(
    () => createEventState([definitions[0]!, definitions[0]!]),
    (error: unknown) => error instanceof CrisisEventsError && error.code === 'INVALID_DEFINITION',
  )
  assert.throws(
    () => createEventState([{ ...definitions[0]!, unsupported: true } as EventDefinition & { readonly unsupported: boolean }]),
    (error: unknown) => error instanceof CrisisEventsError && error.code === 'INVALID_DEFINITION',
  )
})
