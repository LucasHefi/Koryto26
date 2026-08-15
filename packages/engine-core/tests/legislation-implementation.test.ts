import { describe, expect, it } from 'vitest'

import {
  applyCommand,
  createInitialState,
  createSnapshot,
  toViewModel,
  type CanonicalState,
  type EngineCommand,
  type EngineEvent,
} from '../src/index.ts'

const proposalCommand = (kind: 'ordinary' | 'budget', lagDays = 3): EngineCommand => ({
  type: 'propose-legislation',
  proposalId: `${kind}-law-1`,
  title: kind === 'ordinary' ? 'Public services act' : 'Annual state budget',
  kind,
  institution: 'Ministry of Synthetic Services',
  resources: 100,
  implementationLagDays: lagDays,
})

function enterNegotiation(seed = 0x26): CanonicalState {
  const initial = createInitialState(seed, '2025-01-01')
  const agenda = applyCommand(initial, { type: 'open-agenda' })
  expect(agenda.accepted).toBe(true)
  const negotiation = applyCommand(agenda.state, { type: 'open-negotiation' })
  expect(negotiation.accepted).toBe(true)
  return negotiation.state
}

function enact(seed: number, kind: 'ordinary' | 'budget' = 'ordinary', lagDays = 3): ReturnType<typeof applyCommand> {
  return applyCommand(enterNegotiation(seed), proposalCommand(kind, lagDays))
}

function replay(seed: number) {
  let state = enterNegotiation(seed)
  const eventSequence: EngineEvent[] = []
  const enacted = applyCommand(state, proposalCommand('ordinary', 3))
  expect(enacted.accepted).toBe(true)
  eventSequence.push(...enacted.eventSequence)
  state = enacted.state

  const beforeDue = applyCommand(state, { type: 'advance', unit: 'day', amount: 2 })
  expect(beforeDue.accepted).toBe(true)
  eventSequence.push(...beforeDue.eventSequence)
  state = beforeDue.state

  const due = applyCommand(state, { type: 'advance', unit: 'day', amount: 1 })
  expect(due.accepted).toBe(true)
  eventSequence.push(...due.eventSequence)
  state = due.state
  return { eventSequence, hash: createSnapshot(state).hash, state }
}

describe('legislation implementation', () => {
  it('enacts ordinary legislation through Senate and creates a planned delayed implementation', () => {
    const result = enact(0, 'ordinary', 3)

    expect(result.accepted).toBe(true)
    expect(result.eventSequence.map((event) => event.type)).toEqual([
      'drafted',
      'committee-approved',
      'chamber-approved',
      'senate-approved',
      'president-signed',
      'enacted',
      'phase-transition',
      'implementation-planned',
    ])
    if (!result.accepted || result.state.legislation === undefined) return
    expect(result.state.phase).toBe('implementation')
    expect(result.state.legislation.procedure).toEqual(['draft', 'committee', 'chamber', 'senate', 'president'])
    expect(result.state.legislation.approvedOn).toBe('2025-01-01')
    expect(result.state.legislation.implementation.status).toBe('planned')
    expect(result.state.legislation.implementation.dueDate).toBe('2025-01-04')
    expect(result.state.legislation.implementation.effectiveOn).toBe(undefined)
  })

  it('keeps budget legislation out of Senate and rejects proposal in the wrong phase without mutation', () => {
    const initial = createInitialState(0)
    const before = createSnapshot(initial)
    const rejected = applyCommand(initial, proposalCommand('budget'))

    expect(rejected.accepted).toBe(false)
    expect(rejected.state).toEqual(initial)
    expect(rejected.eventSequence).toEqual([])
    expect(createSnapshot(rejected.state)).toEqual(before)

    const budget = enact(0, 'budget')
    expect(budget.accepted).toBe(true)
    if (budget.accepted && budget.state.legislation !== undefined) {
      expect(budget.state.legislation.procedure).toEqual(['draft', 'committee', 'chamber', 'president'])
      expect(budget.state.legislation.events.some((event) => event.type === 'senate-approved')).toBe(false)
    }
  })

  it('does not apply the implementation before due date and resolves complete at due date', () => {
    const enacted = enact(0, 'ordinary', 3)
    expect(enacted.accepted).toBe(true)
    if (!enacted.accepted) return

    const beforeDue = applyCommand(enacted.state, { type: 'advance', unit: 'day', amount: 2 })
    expect(beforeDue.accepted).toBe(true)
    expect(beforeDue.eventSequence).toEqual([])
    if (!beforeDue.accepted || beforeDue.state.legislation === undefined) return
    expect(beforeDue.state.date).toBe('2025-01-03')
    expect(beforeDue.state.legislation.implementation.status).toBe('planned')
    expect(beforeDue.state.legislation.implementation.effectiveOn).toBe(undefined)

    const due = applyCommand(beforeDue.state, { type: 'advance', unit: 'day', amount: 1 })
    expect(due.accepted).toBe(true)
    expect(due.eventSequence.map((event) => event.type)).toEqual(['implementation-resolved'])
    if (due.accepted && due.state.legislation !== undefined) {
      expect(due.state.date).toBe('2025-01-04')
      expect(due.state.legislation.implementation.status).toBe('complete')
      expect(due.state.legislation.implementation.approvedOn).toBe('2025-01-01')
      expect(due.state.legislation.implementation.effectiveOn).toBe('2025-01-04')
      expect(due.state.legislation.implementation.reason ?? '').toMatch(/^Synthetic rule:/)
    }
  })

  it('resolves delayed and partial branches deterministically with explicit reasons and uncertainty', () => {
    const delayed = replay(1)
    const partial = replay(2)

    expect(delayed.state.legislation?.implementation.status).toBe('delayed')
    expect(delayed.state.legislation?.implementation.reason ?? '').toMatch(/^Synthetic rule:/)
    expect(delayed.state.legislation?.implementation.uncertainty).toEqual({
      kind: 'synthetic-bounded',
      minDays: 1,
      maxDays: 3,
    })
    expect(delayed.state.legislation?.implementation.effectiveOn).toBe(undefined)

    expect(partial.state.legislation?.implementation.status).toBe('partial')
    expect(partial.state.legislation?.implementation.reason ?? '').toMatch(/^Synthetic rule:/)
    expect(partial.state.legislation?.implementation.uncertainty).toEqual({
      kind: 'synthetic-bounded',
      minDays: 1,
      maxDays: 2,
    })
    expect(partial.state.legislation?.implementation.effectiveOn).toBe('2025-01-04')
  })

  it('replays legislation and implementation events and hashes identically for equal seed and commands', () => {
    const first = replay(2)
    const second = replay(2)

    expect(second.eventSequence).toEqual(first.eventSequence)
    expect(second.hash).toBe(first.hash)
    expect(createSnapshot(second.state)).toEqual(createSnapshot(first.state))
  })

  it('publishes a narrow deeply immutable legislation projection without canonical fields', () => {
    const enacted = enact(2, 'ordinary', 3)
    expect(enacted.accepted).toBe(true)
    if (!enacted.accepted) return

    const view = toViewModel(enacted.state) as unknown as Record<string, unknown>
    expect(Object.keys(view).sort()).toEqual([
      'date', 'dayIndex', 'legislation', 'month', 'paused', 'phase', 'scenario', 'treasury', 'year',
    ])
    expect('seed' in view).toBe(false)
    expect('negotiation' in view).toBe(false)

    const legislation = view.legislation as Record<string, unknown>
    expect(Object.keys(legislation).sort()).toEqual(['events', 'implementation', 'kind', 'proposalId', 'title'])
    expect('procedure' in legislation).toBe(false)
    const implementation = legislation.implementation as Record<string, unknown>
    expect(Object.keys(implementation).sort()).toEqual(['approvedOn', 'dueDate', 'institution', 'lagDays', 'resources', 'status'])
    expect('issuedDayIndex' in implementation).toBe(false)
    expect(Object.isFrozen(view)).toBe(true)
    expect(Object.isFrozen(legislation)).toBe(true)
    expect(Object.isFrozen(legislation.events)).toBe(true)
    expect(Object.isFrozen(implementation)).toBe(true)
    expect(Object.isFrozen((legislation.events as readonly unknown[])[0])).toBe(true)
  })

  it('rejects malformed legislation fields, duplicate proposals, and invalid transitions without mutation', () => {
    const state = enterNegotiation(0)
    const malformed = applyCommand(state, {
      ...proposalCommand('ordinary'),
      title: '   ',
    } as never)
    expect(malformed.accepted).toBe(false)
    expect(malformed.state).toEqual(state)
    expect(malformed.eventSequence).toEqual([])

    const enacted = enact(0)
    expect(enacted.accepted).toBe(true)
    if (!enacted.accepted) return
    const before = createSnapshot(enacted.state)
    const duplicate = applyCommand(enacted.state, proposalCommand('ordinary'))
    expect(duplicate.accepted).toBe(false)
    expect(duplicate.state).toEqual(enacted.state)
    expect(createSnapshot(duplicate.state)).toEqual(before)
    expect(duplicate.eventSequence).toEqual([])
  })
})
