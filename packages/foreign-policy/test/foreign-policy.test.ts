import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applyDiplomaticAction,
  applyInstitutionalPath,
  addObligation,
  addTreaty,
  advanceSanctions,
  castCoalitionVote,
  createAvailableExternalData,
  createForeignPolicyState,
  createHistoricalRule,
  createObservedHistoricalFact,
  fulfillObligation,
  imposeSanction,
  requireAvailableExternalData,
  unavailableExternalData,
  updateRelation,
  type Actor,
  type Country,
  type ForeignPolicyState,
  type HistoricalProvenance,
  type Treaty,
} from '../src/index.ts'

const provenance: HistoricalProvenance = {
  sourceId: 'source:fixture-treaty',
  sourceKind: 'generated-test',
  locator: 'fixture://foreign-policy/treaty',
  retrievedAtTick: 1,
  label: 'Generated test fixture',
}

const actors: readonly Actor[] = [
  { actorId: 'actor:cz', kind: 'country', name: 'Czechia' },
  { actorId: 'actor:de', kind: 'country', name: 'Germany' },
  { actorId: 'actor:fr', kind: 'country', name: 'France' },
  { actorId: 'actor:eu', kind: 'organization', name: 'European Union' },
  { actorId: 'actor:nato', kind: 'organization', name: 'North Atlantic Treaty Organization' },
]

const countries: readonly Country[] = [
  { countryId: 'country:cz', actorId: 'actor:cz', name: 'Czechia', memberships: [] },
  { countryId: 'country:de', actorId: 'actor:de', name: 'Germany', memberships: [] },
  { countryId: 'country:fr', actorId: 'actor:fr', name: 'France', memberships: [] },
]

function baseState(): ForeignPolicyState {
  const result = createForeignPolicyState({
    actors,
    countries,
    coalitions: [
      {
        coalitionId: 'coalition:eu-accession',
        name: 'EU accession council',
        purpose: 'eu-accession',
        subjectId: 'country:cz',
        memberIds: ['actor:de', 'actor:fr'],
        votingRule: { type: 'unanimity' },
      },
      {
        coalitionId: 'coalition:nato-accession',
        name: 'NATO accession council',
        purpose: 'nato-accession',
        subjectId: 'country:cz',
        memberIds: ['actor:de', 'actor:fr'],
        votingRule: { type: 'unanimity' },
      },
    ],
  })
  assert.equal(result.ok, true)
  if (result.ok === false) throw new Error(result.error.message)
  return result.value
}

test('relation updates are immutable, deterministic, and derive a stable relation state', () => {
  const first = updateRelation(baseState(), {
    fromActorId: 'actor:cz',
    toActorId: 'actor:de',
    affinityDelta: 4_000,
    trustDelta: 2_000,
    tick: 10,
  })
  const second = updateRelation(baseState(), {
    fromActorId: 'actor:cz',
    toActorId: 'actor:de',
    affinityDelta: 4_000,
    trustDelta: 2_000,
    tick: 10,
  })

  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  if (first.ok === false || second.ok === false) throw new Error('relation update failed')
  assert.deepEqual(first.value, second.value)
  assert.equal(first.value.state.relations[0]?.state, 'friendly')
  assert.equal(first.value.state.relations[0]?.affinity, 4_000)
  assert.equal(baseState().relations.length, 0)

  const action = applyDiplomaticAction(baseState(), {
    actionId: 'action:dialogue-1',
    actorId: 'actor:cz',
    targetActorId: 'actor:de',
    kind: 'dialogue',
    tick: 11,
  })
  assert.equal(action.ok, true)
  if (action.ok === false) throw new Error(action.error.message)
  assert.equal(action.value.effects[0]?.type, 'diplomatic-action-applied')
})

test('historical facts and rules require provenance and never become simulated outcomes', () => {
  const missingRuleSource = createHistoricalRule({
    ruleId: 'rule:mutual-defence',
    description: 'A historical treaty rule',
    provenance: [],
  })
  assert.equal(missingRuleSource.ok, false)
  if (missingRuleSource.ok === false) assert.equal(missingRuleSource.error.code, 'MISSING_PROVENANCE')

  const rule = createHistoricalRule({
    ruleId: 'rule:mutual-defence',
    description: 'A historical treaty rule',
    provenance: [provenance],
  })
  assert.equal(rule.ok, true)

  const fact = createObservedHistoricalFact({
    factId: 'fact:treaty',
    subjectId: 'country:cz',
    predicate: 'signed-treaty',
    value: true,
    observedAtTick: 2,
    provenance: [provenance],
  })
  assert.equal(fact.ok, true)
  if (fact.ok === true) assert.equal(fact.value.kind, 'observed-historical-fact')
})

test('obligation validation checks treaty parties and tracks fulfillment', () => {
  const historicalTreaty: Treaty = {
    treatyId: 'treaty:example',
    name: 'Example treaty',
    category: 'bilateral',
    partyIds: ['actor:cz', 'actor:de'],
    status: 'ratified',
    signedAtTick: 1,
    basis: 'observed',
    provenance: [provenance],
  }
  const addedTreaty = addTreaty(baseState(), historicalTreaty)
  assert.equal(addedTreaty.ok, true)
  if (addedTreaty.ok === false) throw new Error(addedTreaty.error.message)

  const invalid = addObligation(addedTreaty.value.state, {
    obligationId: 'obligation:invalid',
    treatyId: 'treaty:example',
    partyId: 'actor:fr',
    kind: 'consultation',
    status: 'pending',
  })
  assert.equal(invalid.ok, false)
  if (invalid.ok === false) assert.equal(invalid.error.code, 'OBLIGATION_PARTY_NOT_TREATY_PARTY')

  const valid = addObligation(addedTreaty.value.state, {
    obligationId: 'obligation:consult',
    treatyId: 'treaty:example',
    partyId: 'actor:cz',
    kind: 'consultation',
    status: 'pending',
    dueAtTick: 5,
  })
  assert.equal(valid.ok, true)
  if (valid.ok === false) throw new Error(valid.error.message)
  const fulfilled = fulfillObligation(valid.value.state, {
    obligationId: 'obligation:consult',
    tick: 4,
  })
  assert.equal(fulfilled.ok, true)
  if (fulfilled.ok === false) throw new Error(fulfilled.error.message)
  assert.equal(fulfilled.value.state.obligations[0]?.status, 'fulfilled')
})

test('rejects unknown or non-JSON-safe treaty fields at the domain boundary', () => {
  const unknownField = addTreaty(baseState(), {
    treatyId: 'treaty:unknown-field',
    name: 'Unknown field treaty',
    category: 'bilateral',
    partyIds: ['actor:cz', 'actor:de'],
    status: 'proposed',
    basis: 'simulated',
    unsupported: true,
  } as Treaty & { readonly unsupported: boolean })
  assert.equal(unknownField.ok, false)
  if (unknownField.ok === false) assert.equal(unknownField.error.code, 'INVALID_TREATY')

  const unsafeMetadata = addTreaty(baseState(), {
    treatyId: 'treaty:unsafe-metadata',
    name: 'Unsafe metadata treaty',
    category: 'bilateral',
    partyIds: ['actor:cz', 'actor:de'],
    status: 'proposed',
    basis: 'simulated',
    metadata: { callback: (() => 'not-data') as unknown as string },
  })
  assert.equal(unsafeMetadata.ok, false)
  if (unsafeMetadata.ok === false) assert.equal(unsafeMetadata.error.code, 'INVALID_TREATY')
})

test('sanctions expire at the supplied tick and do not reapply reputation effects', () => {
  const imposed = imposeSanction(baseState(), {
    sanctionId: 'sanction:arms',
    issuerId: 'actor:cz',
    targetId: 'actor:de',
    regime: 'arms-export',
    issuedAtTick: 2,
    expiresAtTick: 5,
    severity: 3_000,
    targetReputationDelta: -3_000,
    issuerReputationDelta: -250,
  })
  assert.equal(imposed.ok, true)
  if (imposed.ok === false) throw new Error(imposed.error.message)
  assert.equal(imposed.value.state.sanctions[0]?.status, 'active')
  assert.equal(imposed.value.state.reputations.find((item) => item.actorId === 'actor:de')?.score, -3_000)

  const expired = advanceSanctions(imposed.value.state, 5)
  assert.equal(expired.ok, true)
  if (expired.ok === false) throw new Error(expired.error.message)
  assert.equal(expired.value.state.sanctions[0]?.status, 'expired')
  assert.equal(expired.value.state.reputations.find((item) => item.actorId === 'actor:de')?.score, -3_000)

  const repeated = advanceSanctions(expired.value.state, 6)
  assert.equal(repeated.ok, true)
  if (repeated.ok === false) throw new Error(repeated.error.message)
  assert.deepEqual(repeated.value, { state: expired.value.state, effects: [] })
})

test('EU and NATO accession paths require passed coalition votes and create simulated memberships', () => {
  let current = baseState()
  for (const coalitionId of ['coalition:eu-accession', 'coalition:nato-accession']) {
    for (const voterId of ['actor:de', 'actor:fr']) {
      const voted = castCoalitionVote(current, { coalitionId, voterId, choice: 'yes', tick: 3 })
      assert.equal(voted.ok, true)
      if (voted.ok === false) throw new Error(voted.error.message)
      current = voted.value.state
    }
  }

  const eu = applyInstitutionalPath(current, {
    pathId: 'path:eu-cz',
    institution: 'eu',
    candidateCountryId: 'country:cz',
    coalitionId: 'coalition:eu-accession',
    tick: 4,
  })
  assert.equal(eu.ok, true)
  if (eu.ok === false) throw new Error(eu.error.message)

  const nato = applyInstitutionalPath(eu.value.state, {
    pathId: 'path:nato-cz',
    institution: 'nato',
    candidateCountryId: 'country:cz',
    coalitionId: 'coalition:nato-accession',
    tick: 4,
  })
  assert.equal(nato.ok, true)
  if (nato.ok === false) throw new Error(nato.error.message)
  const membershipIds = nato.value.state.countries[0]?.memberships.map((membership) => membership.organizationId)
  assert.deepEqual(membershipIds, ['actor:eu', 'actor:nato'])
})

test('unavailable external data is explicit and fails closed', () => {
  const unavailable = unavailableExternalData('offline', 'No provider configured')
  const required = requireAvailableExternalData(unavailable)
  assert.equal(required.ok, false)
  if (required.ok === false) assert.equal(required.error.code, 'UNAVAILABLE_EXTERNAL_DATA')

  const available = createAvailableExternalData({ provenance, observedAtTick: 8 })
  assert.equal(available.ok, true)
  if (available.ok === false) throw new Error(available.error.message)
  assert.equal(requireAvailableExternalData(available.value).ok, true)

  let current = baseState()
  for (const voterId of ['actor:de', 'actor:fr']) {
    const voted = castCoalitionVote(current, { coalitionId: 'coalition:eu-accession', voterId, choice: 'yes', tick: 3 })
    assert.equal(voted.ok, true)
    if (voted.ok === false) throw new Error(voted.error.message)
    current = voted.value.state
  }
  const blocked = applyInstitutionalPath(current, {
    pathId: 'path:eu-blocked',
    institution: 'eu',
    candidateCountryId: 'country:cz',
    coalitionId: 'coalition:eu-accession',
    tick: 4,
    externalData: unavailable,
  })
  assert.equal(blocked.ok, false)
  if (blocked.ok === false) assert.equal(blocked.error.code, 'UNAVAILABLE_EXTERNAL_DATA')
})
