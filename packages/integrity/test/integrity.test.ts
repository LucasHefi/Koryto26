import assert from 'node:assert/strict'
import test from 'node:test'

import {
  acceptIntegrityAction,
  addRelationship,
  createIntegrityState,
  expireIntegrityActions,
  offerIntegrityAction,
  proposeIntegrityAction,
  rejectIntegrityAction,
  type IntegrityState,
} from '../src/index.ts'

const actors = [
  { actorId: 'actor:group', label: 'Interest Group', kind: 'interest-group' as const, fictional: true },
  { actorId: 'actor:official', label: 'Public Official', kind: 'official' as const, fictional: true },
  { actorId: 'actor:patron', label: 'Patron', kind: 'person' as const, fictional: true },
]

function initialState(): IntegrityState {
  const result = createIntegrityState({
    actors,
    fundingSources: [{
      sourceId: 'fund:grant',
      ownerActorId: 'actor:group',
      label: 'Declared simulated grant',
      balance: 100,
      provenance: [{ provenanceId: 'prov:grant', kind: 'simulation', reference: 'fixture:grant' }],
      mode: 'simulated',
      simulationLabel: 'SIMULATED',
    }],
  })
  assert.equal(result.ok, true)
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

test('runs a labelled proposal, offer, and acceptance lifecycle with audit events', () => {
  const proposed = proposeIntegrityAction(initialState(), {
    actionId: 'action:lobby',
    kind: 'lobbying',
    proposerId: 'actor:group',
    targetId: 'actor:official',
    description: 'Request a public hearing',
    classification: 'legal',
    classificationBasis: 'simulated rule pack: transparent-contact',
    mode: 'simulated',
    simulationLabel: 'SIMULATED',
    expiresAtTick: 10,
    atTick: 1,
  })
  assert.equal(proposed.ok, true)
  if (!proposed.ok) throw new Error(proposed.error.message)

  const offered = offerIntegrityAction(proposed.value.state, {
    actionId: 'action:lobby', actorId: 'actor:group', atTick: 2,
  })
  assert.equal(offered.ok, true)
  if (!offered.ok) throw new Error(offered.error.message)
  const accepted = acceptIntegrityAction(offered.value.state, {
    actionId: 'action:lobby', actorId: 'actor:official', atTick: 3,
  })
  assert.equal(accepted.ok, true)
  if (!accepted.ok) throw new Error(accepted.error.message)

  assert.equal(accepted.value.state.actions[0]?.status, 'accepted')
  assert.deepEqual(accepted.value.state.audit.map((event) => event.type), [
    'proposed', 'offered', 'accepted',
  ])
  assert.equal(accepted.value.state.actions[0]?.mode, 'simulated')
  assert.equal(accepted.value.state.actions[0]?.simulationLabel, 'SIMULATED')
})

test('rejects an offered action through the same authorized lifecycle and keeps its classification explicit', () => {
  const proposed = proposeIntegrityAction(initialState(), {
    actionId: 'action:reject', kind: 'lobbying', proposerId: 'actor:group', targetId: 'actor:official',
    description: 'Request a simulated policy meeting', classification: 'illegal', classificationBasis: 'simulated rule pack: prohibited channel',
    mode: 'simulated', simulationLabel: 'SIMULATED', expiresAtTick: 9, atTick: 1,
  })
  assert.equal(proposed.ok, true)
  if (!proposed.ok) throw new Error(proposed.error.message)
  const offered = offerIntegrityAction(proposed.value.state, { actionId: 'action:reject', actorId: 'actor:group', atTick: 2 })
  assert.equal(offered.ok, true)
  if (!offered.ok) throw new Error(offered.error.message)
  const rejected = rejectIntegrityAction(offered.value.state, { actionId: 'action:reject', actorId: 'actor:official', atTick: 3 })
  assert.equal(rejected.ok, true)
  if (!rejected.ok) throw new Error(rejected.error.message)

  assert.equal(rejected.value.action.status, 'rejected')
  assert.equal(rejected.value.action.classification, 'illegal')
  assert.equal(rejected.value.action.classificationBasis, 'simulated rule pack: prohibited channel')
  assert.deepEqual(rejected.value.auditEvents.map((event) => event.type), ['rejected'])
})

test('enforces authorization and expires open offers at the boundary tick', () => {
  const proposed = proposeIntegrityAction(initialState(), {
    actionId: 'action:patronage', kind: 'patronage', proposerId: 'actor:patron', targetId: 'actor:official',
    description: 'Offer a disclosed appointment', classification: 'unclassified', classificationBasis: 'not classified',
    mode: 'simulated', simulationLabel: 'SIMULATED', expiresAtTick: 5, atTick: 1,
  })
  assert.equal(proposed.ok, true)
  if (!proposed.ok) throw new Error(proposed.error.message)
  const unauthorized = offerIntegrityAction(proposed.value.state, {
    actionId: 'action:patronage', actorId: 'actor:official', atTick: 2,
  })
  assert.equal(unauthorized.ok, false)
  if (!unauthorized.ok) assert.equal(unauthorized.error.code, 'UNAUTHORIZED')

  const offered = offerIntegrityAction(proposed.value.state, {
    actionId: 'action:patronage', actorId: 'actor:patron', atTick: 2,
  })
  assert.equal(offered.ok, true)
  if (!offered.ok) throw new Error(offered.error.message)
  const expired = expireIntegrityActions(offered.value.state, 5)
  assert.equal(expired.ok, true)
  if (!expired.ok) throw new Error(expired.error.message)
  assert.equal(expired.value.state.actions[0]?.status, 'expired')
  assert.deepEqual(expired.value.state.audit.map((event) => event.type), ['proposed', 'offered', 'expired'])

  const lateAccept = acceptIntegrityAction(expired.value.state, {
    actionId: 'action:patronage', actorId: 'actor:official', atTick: 5,
  })
  assert.equal(lateAccept.ok, false)
  if (!lateAccept.ok) assert.equal(lateAccept.error.code, 'INVALID_LIFECYCLE')
})

test('conserves funding and preserves source provenance on acceptance', () => {
  let state = initialState()
  const proposed = proposeIntegrityAction(state, {
    actionId: 'action:funding', kind: 'funding', proposerId: 'actor:group', targetId: 'actor:official',
    description: 'Disclosed simulated campaign support', classification: 'legal', classificationBasis: 'simulated threshold',
    mode: 'simulated', simulationLabel: 'SIMULATED', expiresAtTick: 20, atTick: 1,
    funding: { sourceId: 'fund:grant', amount: 40 },
  })
  assert.equal(proposed.ok, true)
  if (!proposed.ok) throw new Error(proposed.error.message)
  const offered = offerIntegrityAction(proposed.value.state, { actionId: 'action:funding', actorId: 'actor:group', atTick: 2 })
  assert.equal(offered.ok, true)
  if (!offered.ok) throw new Error(offered.error.message)
  const accepted = acceptIntegrityAction(offered.value.state, { actionId: 'action:funding', actorId: 'actor:official', atTick: 3 })
  assert.equal(accepted.ok, true)
  if (!accepted.ok) throw new Error(accepted.error.message)
  state = accepted.value.state

  assert.equal(state.fundingSources[0]?.balance, 60)
  assert.equal(state.accounts.find((account) => account.actorId === 'actor:official')?.balance, 40)
  assert.equal(state.fundingSources.reduce((sum, source) => sum + source.balance, 0) + state.accounts.reduce((sum, account) => sum + account.balance, 0), 100)
  assert.equal(state.actions[0]?.funding?.provenance[0]?.reference, 'fixture:grant')
  assert.equal(state.audit[3]?.type, 'funds-transferred')
})

test('builds deterministic, explicitly labelled relationship graph and audit order', () => {
  let state = initialState()
  const second = addRelationship(state, {
    relationshipId: 'rel:z', fromActorId: 'actor:official', toActorId: 'actor:group', kind: 'influence', strength: 20,
    mode: 'simulated', simulationLabel: 'SIMULATED', atTick: 2,
  })
  assert.equal(second.ok, true)
  if (!second.ok) throw new Error(second.error.message)
  state = second.value.state
  const first = addRelationship(state, {
    relationshipId: 'rel:a', fromActorId: 'actor:group', toActorId: 'actor:official', kind: 'lobbying', strength: 80,
    mode: 'simulated', simulationLabel: 'SIMULATED', atTick: 1,
  })
  assert.equal(first.ok, true)
  if (!first.ok) throw new Error(first.error.message)
  state = first.value.state

  assert.deepEqual(state.relationships.map((edge) => edge.relationshipId), ['rel:a', 'rel:z'])
  assert.deepEqual(state.audit.map((event) => event.type), ['relationship-added', 'relationship-added'])
  assert.deepEqual(state.audit, [...state.audit].sort((left, right) => left.sequence - right.sequence || left.eventId.localeCompare(right.eventId)))
})
