import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BASIS_POINTS_MAX,
  acceptCoalition,
  allocateCabinetSeats,
  calculateGovernmentStability,
  calculateParliamentarySupport,
  createCoalitionState,
  proposeCoalition,
  tryBasisPoints,
  type CoalitionState,
  type Party,
} from '../src/index.ts'

const parties: readonly Party[] = [
  { partyId: 'party:alpha', name: 'Alpha', seats: 45, factionId: 'faction:centre', confidence: 8_000 },
  { partyId: 'party:beta', name: 'Beta', seats: 35, factionId: 'faction:centre', confidence: 7_000 },
  { partyId: 'party:gamma', name: 'Gamma', seats: 20, factionId: 'faction:green', confidence: 6_000 },
]

function state(): CoalitionState {
  const result = createCoalitionState({
    totalSeats: 100,
    parties,
    factions: [
      { factionId: 'faction:centre', name: 'Centre', partyIds: ['party:alpha', 'party:beta'] },
      { factionId: 'faction:green', name: 'Green', partyIds: ['party:gamma'] },
    ],
  })
  assert.equal(result.ok, true)
  if (result.ok === false) throw new Error(result.error.message)
  return result.value
}

test('rejects a coalition with an unknown or duplicate member', () => {
  const result = proposeCoalition(state(), {
    coalitionId: 'coalition:invalid',
    proposerPartyId: 'party:alpha',
    partyIds: ['party:alpha', 'party:missing'],
  })

  assert.equal(result.ok, false)
  if (result.ok === false) assert.equal(result.error.code, 'UNKNOWN_PARTY')

  const duplicate = proposeCoalition(state(), {
    coalitionId: 'coalition:duplicate',
    proposerPartyId: 'party:alpha',
    partyIds: ['party:alpha', 'party:alpha'],
  })
  assert.equal(duplicate.ok, false)
  if (duplicate.ok === false) assert.equal(duplicate.error.code, 'DUPLICATE_PARTY')
})

test('proposal and acceptance emit typed effects in deterministic member order', () => {
  const proposed = proposeCoalition(state(), {
    coalitionId: 'coalition:centre',
    proposerPartyId: 'party:beta',
    partyIds: ['party:beta', 'party:alpha'],
  })
  assert.equal(proposed.ok, true)
  if (proposed.ok === false) throw new Error(proposed.error.message)
  assert.deepEqual(proposed.value.effects, [{
    type: 'coalition-proposed',
    coalitionId: 'coalition:centre',
    partyIds: ['party:alpha', 'party:beta'],
  }])

  const accepted = acceptCoalition(proposed.value.state, {
    coalitionId: 'coalition:centre',
    partyId: 'party:alpha',
  })
  assert.equal(accepted.ok, true)
  if (accepted.ok === false) throw new Error(accepted.error.message)
  assert.deepEqual(accepted.value.effects, [{
    type: 'coalition-accepted',
    coalitionId: 'coalition:centre',
    partyId: 'party:alpha',
    accepted: false,
  }])

  const fullyAccepted = acceptCoalition(accepted.value.state, {
    coalitionId: 'coalition:centre',
    partyId: 'party:beta',
  })
  assert.equal(fullyAccepted.ok, true)
  if (fullyAccepted.ok === false) throw new Error(fullyAccepted.error.message)
  assert.deepEqual(fullyAccepted.value.effects, [{
    type: 'coalition-accepted',
    coalitionId: 'coalition:centre',
    partyId: 'party:beta',
    accepted: true,
  }])
})

test('conserves parliamentary and cabinet seats', () => {
  const current = state()
  assert.equal(calculateParliamentarySupport(current, ['party:alpha', 'party:beta']).seats, 80)
  assert.equal(calculateParliamentarySupport(current, ['party:alpha', 'party:beta']).totalSeats, 100)

  const proposed = proposeCoalition(current, {
    coalitionId: 'coalition:centre',
    proposerPartyId: 'party:alpha',
    partyIds: ['party:alpha', 'party:beta'],
  })
  assert.equal(proposed.ok, true)
  if (proposed.ok === false) throw new Error(proposed.error.message)
  const acceptedByAlpha = acceptCoalition(proposed.value.state, {
    coalitionId: 'coalition:centre',
    partyId: 'party:alpha',
  })
  assert.equal(acceptedByAlpha.ok, true)
  if (acceptedByAlpha.ok === false) throw new Error(acceptedByAlpha.error.message)
  const accepted = acceptCoalition(acceptedByAlpha.value.state, {
    coalitionId: 'coalition:centre',
    partyId: 'party:beta',
  })
  assert.equal(accepted.ok, true)
  if (accepted.ok === false) throw new Error(accepted.error.message)

  const wrongTotal = allocateCabinetSeats(accepted.value.state, {
    coalitionId: 'coalition:centre',
    cabinetSize: 11,
    seatsByParty: [
      { partyId: 'party:alpha', seats: 6 },
      { partyId: 'party:beta', seats: 4 },
    ],
  })
  assert.equal(wrongTotal.ok, false)
  if (wrongTotal.ok === false) assert.equal(wrongTotal.error.code, 'SEAT_CONSERVATION')

  const overflow = allocateCabinetSeats(accepted.value.state, {
    coalitionId: 'coalition:centre',
    cabinetSize: 10,
    seatsByParty: [
      { partyId: 'party:alpha', seats: 46 },
      { partyId: 'party:beta', seats: 4 },
    ],
  })
  assert.equal(overflow.ok, false)
  if (overflow.ok === false) assert.equal(overflow.error.code, 'CABINET_SEAT_OVERFLOW')

  const cabinet = allocateCabinetSeats(accepted.value.state, {
    coalitionId: 'coalition:centre',
    cabinetSize: 10,
    seatsByParty: [
      { partyId: 'party:alpha', seats: 6 },
      { partyId: 'party:beta', seats: 4 },
    ],
  })
  assert.equal(cabinet.ok, true)
  if (cabinet.ok === false) throw new Error(cabinet.error.message)
  assert.equal(cabinet.value.cabinet.totalSeats, 10)
  assert.equal(cabinet.value.cabinet.seatsByParty.reduce((sum, item) => sum + item.seats, 0), 10)
})

test('calculates deterministic stability independent of input ordering', () => {
  const current = state()
  const first = calculateGovernmentStability({
    state: current,
    governingPartyIds: ['party:beta', 'party:alpha'],
    supportingPartyIds: ['party:gamma'],
    confidence: 9_000,
  })
  const second = calculateGovernmentStability({
    state: { ...current, parties: [...current.parties].reverse() },
    governingPartyIds: ['party:alpha', 'party:beta'],
    supportingPartyIds: ['party:gamma'],
    confidence: 9_000,
  })

  assert.deepEqual(first, second)
  assert.deepEqual(first.governingPartyIds, ['party:alpha', 'party:beta'])
  assert.deepEqual(first.supportingPartyIds, ['party:gamma'])
  assert.equal(first.support, BASIS_POINTS_MAX)
  assert.equal(first.stability, 9_000)
})

test('accepts confidence boundaries and rejects values outside the fixed-point range', () => {
  assert.equal(tryBasisPoints(0).ok, true)
  assert.equal(tryBasisPoints(BASIS_POINTS_MAX).ok, true)
  assert.equal(tryBasisPoints(-1).ok, false)
  assert.equal(tryBasisPoints(BASIS_POINTS_MAX + 1).ok, false)
  assert.equal(tryBasisPoints(1.5).ok, false)

  const current = state()
  assert.equal(calculateGovernmentStability({
    state: current,
    governingPartyIds: ['party:alpha', 'party:beta'],
    confidence: 0,
  }).stability, 0)
  assert.equal(calculateGovernmentStability({
    state: current,
    governingPartyIds: ['party:alpha', 'party:beta'],
    confidence: BASIS_POINTS_MAX,
  }).stability, 8_000)
  assert.equal(calculateGovernmentStability({
    state: current,
    governingPartyIds: ['party:alpha', 'party:beta'],
    confidence: 4_999,
  }).confidencePassed, false)
  assert.equal(calculateGovernmentStability({
    state: current,
    governingPartyIds: ['party:alpha', 'party:beta'],
    confidence: 5_000,
  }).confidencePassed, true)
})
