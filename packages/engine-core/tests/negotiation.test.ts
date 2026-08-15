import { describe, expect, it } from 'vitest'
import { applyCommand, createInitialState, createSnapshot, toViewModel, type EngineCommand, type EngineEvent } from '../src/index'

function resolve(seed: number) {
  let state = createInitialState(seed)
  for (const command of [
    { type: 'open-agenda' },
    { type: 'open-negotiation' },
    { type: 'make-offer', offerId: 'offer-1', actorId: 'party:harbor', subject: 'support', expiresOn: '2025-01-05' },
    { type: 'respond-to-offer', offerId: 'offer-1' },
  ] as const) {
    const result = applyCommand(state, command)
    expect(result.accepted).toBe(true)
    state = result.state
  }
  return state
}

const negotiationLog: readonly EngineCommand[] = [
  { type: 'open-agenda' },
  { type: 'open-negotiation' },
  { type: 'make-offer', offerId: 'offer-1', actorId: 'party:harbor', subject: 'support', expiresOn: '2025-01-05' },
  { type: 'respond-to-offer', offerId: 'offer-1' },
]

function replayNegotiation(seed: number) {
  let state = createInitialState(seed)
  const eventSequence: EngineEvent[] = []
  for (const command of negotiationLog) {
    const result = applyCommand(state, command)
    expect(result.accepted).toBe(true)
    eventSequence.push(...result.eventSequence)
    state = result.state
  }
  return { eventSequence, hash: createSnapshot(state).hash, state }
}

describe('canonical fictional negotiation', () => {
  it('resolves accepted and failed branches from seed rather than a supplied outcome', () => {
    const accepted = [0, 1, 2, 3, 4, 5].map(resolve).find((state) => state.negotiation.resolution?.outcome === 'accepted')
    const rejected = [0, 1, 2, 3, 4, 5].map(resolve).find((state) => state.negotiation.resolution?.outcome === 'rejected')
    expect(accepted?.negotiation.resolution?.reason).toContain('Synthetic rule')
    expect(rejected?.negotiation.resolution?.reason).toContain('Synthetic rule')
    expect((accepted?.negotiation.resolution?.supportEffect ?? 0) < (accepted?.scenario.totalSeats ?? 0)).toBe(true)
  })

  it('rejects malformed and expired requests before mutation', () => {
    const initial = createInitialState(7)
    expect(applyCommand(initial, { type: 'open-negotiation' }).accepted).toBe(false)
    const opened = applyCommand(applyCommand(initial, { type: 'open-agenda' }).state, { type: 'open-negotiation' }).state
    const before = createSnapshot(opened)
    expect(applyCommand(opened, { type: 'make-offer', offerId: 'expired', actorId: 'party:harbor', subject: 'support', expiresOn: '2025-01-01' }).accepted).toBe(false)
    expect(createSnapshot(opened)).toEqual(before)
  })

  it('keeps same-seed replay hashes equal and hides canonical fields in the projection', () => {
    const first = resolve(38)
    const second = resolve(38)
    expect(createSnapshot(first)).toEqual(createSnapshot(second))
    const view = toViewModel(first) as unknown as Record<string, unknown>
    expect('seed' in view).toBe(false)
    expect('beliefs' in view).toBe(false)
    expect(view.negotiation !== undefined).toBe(true)
  })

  it('exposes an exact narrow negotiation projection without canonical offer fields', () => {
    const view = toViewModel(resolve(38)) as unknown as Record<string, unknown>
    const negotiation = view.negotiation as Record<string, unknown>
    const offer = negotiation.offer as Record<string, unknown>
    const resolution = negotiation.resolution as Record<string, unknown>

    expect(Object.keys(view).sort()).toEqual(['date', 'dayIndex', 'month', 'negotiation', 'paused', 'phase', 'scenario', 'treasury', 'year'])
    expect(Object.keys(negotiation).sort()).toEqual(['offer', 'resolution', 'status'])
    expect(Object.keys(offer).sort()).toEqual(['actorId', 'expiresOn', 'offerId', 'subject'])
    expect(Object.keys(resolution).sort()).toEqual(['offerId', 'outcome', 'reason', 'supportEffect'])
    expect('issuedDayIndex' in offer).toBe(false)
    expect('seed' in negotiation).toBe(false)
  })

  it('replays equal ordered command logs with equal engine events and snapshot hashes', () => {
    const first = replayNegotiation(38)
    const second = replayNegotiation(38)

    expect(second.eventSequence).toEqual(first.eventSequence)
    expect(second.hash).toBe(first.hash)
    const outcomes = new Set([0, 1, 2, 3].flatMap((seed) => replayNegotiation(seed).eventSequence
      .filter((event): event is Extract<EngineEvent, { type: 'negotiation-resolved' }> => event.type === 'negotiation-resolved')
      .map((event) => event.outcome)))
    expect(outcomes).toEqual(new Set(['accepted', 'rejected', 'countered', 'deferred']))
    expect(first.eventSequence).toEqual([
      { type: 'phase-transition', from: 'briefing', to: 'agenda' },
      { type: 'phase-transition', from: 'agenda', to: 'negotiation' },
      { type: 'offer-created', offerId: 'offer-1', actorId: 'party:harbor', subject: 'support', expiresOn: '2025-01-05' },
      { type: 'negotiation-resolved', offerId: 'offer-1', outcome: 'rejected', reason: 'Synthetic rule: offer conflicts with the actor mandate.', supportEffect: 0 },
    ])
    expect(first.state.scenario.parties).toEqual(createInitialState(38).scenario.parties)
    expect(first.eventSequence.some((event) => 'seats' in event || 'seatTransfer' in event)).toBe(false)
  })

  it('returns an empty engine event sequence for rejected and no-mutation commands', () => {
    const initial = createInitialState(7)
    const result = applyCommand(initial, { type: 'open-negotiation' })
    const noMutation = applyCommand(initial, { type: 'set-paused', paused: false })

    expect(result.accepted).toBe(false)
    expect(result.eventSequence).toEqual([])
    expect(noMutation.accepted).toBe(true)
    expect(noMutation.state).toEqual(initial)
    expect(noMutation.eventSequence).toEqual([])
  })
})
