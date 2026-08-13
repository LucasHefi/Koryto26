import assert from 'node:assert/strict'
import test from 'node:test'

import {
  boundedValue,
  createMemoryEntry,
  decayMemories,
  proposeActorUpdates,
  signedBoundedValue,
  tryBoundedValue,
  trySignedBoundedValue,
  validateActorState,
  validateObservation,
  type ActorObservation,
  type ActorState,
} from '../src/index.ts'

const alpha = 'actor:alpha' as ActorState['identity']['actorId']
const beta = 'actor:beta' as ActorState['identity']['actorId']

function observationSet(): readonly ActorObservation[] {
  return [
    {
      observationId: 'obs:02',
      observerId: alpha,
      subjectId: beta,
      sequence: 2,
      observedAt: 12,
      source: { kind: 'public-record', reference: 'record:coalition-2' },
      payload: {
        kind: 'belief',
        beliefId: 'belief:budget',
        proposition: 'supports-budget-reform',
        stance: signedBoundedValue(0.8),
        confidence: boundedValue(0.7),
      },
    },
    {
      observationId: 'obs:01',
      observerId: alpha,
      subjectId: beta,
      sequence: 1,
      observedAt: 10,
      source: { kind: 'direct-observation', reference: 'session:1' },
      payload: {
        kind: 'trait',
        traitKey: 'public-confidence',
        value: boundedValue(0.6),
      },
    },
  ]
}

test('bounded values reject values outside their declared interval', () => {
  assert.equal(tryBoundedValue(0).ok, true)
  assert.equal(tryBoundedValue(1).ok, true)
  assert.equal(tryBoundedValue(-0.01).ok, false)
  assert.equal(tryBoundedValue(1.01).ok, false)
  assert.equal(trySignedBoundedValue(-1).ok, true)
  assert.equal(trySignedBoundedValue(1).ok, true)
  assert.equal(trySignedBoundedValue(-1.01).ok, false)
  assert.throws(() => boundedValue(Number.NaN), /finite|bounded/i)
})

test('state validation reports bounded trait and relationship violations', () => {
  const result = validateActorState({
    identity: {
      actorId: alpha,
      displayName: 'Alpha',
      kind: 'person',
      fictional: true,
    },
    roles: [],
    observedTraits: [
      {
        subjectId: beta,
        traitKey: 'public-confidence',
        value: 1.5,
        evidence: [{ kind: 'public-record', reference: 'record:1' }],
        observedAt: 1,
      },
    ],
    beliefs: [],
    relationships: [
      {
        relationshipId: 'rel:alpha-beta',
        fromActorId: alpha,
        toActorId: beta,
        affinity: -1.2,
        trust: 0.5,
        influence: 0.5,
        evidence: [{ kind: 'direct-observation', reference: 'session:1' }],
        updatedAt: 1,
      },
    ],
    memories: [],
  })

  assert.equal(result.valid, false)
  assert.deepEqual(result.issues.map((issue) => issue.code), ['OUT_OF_RANGE', 'OUT_OF_RANGE'])
})

test('state validation checks nested role, belief, relationship, and memory records', () => {
  const valid = {
    identity: { actorId: alpha, displayName: 'Alpha', kind: 'person', fictional: true },
    roles: [{
      roleKey: 'prime-minister',
      label: 'Prime minister',
      evidence: [{ kind: 'public-record', reference: 'record:role' }],
      observedAt: 1,
    }],
    observedTraits: [],
    beliefs: [{
      beliefId: 'belief:budget',
      subjectId: beta,
      proposition: 'supports-budget-reform',
      stance: 0.8,
      confidence: 0.7,
      basis: 'observed',
      evidence: [{ kind: 'public-record', reference: 'record:belief' }],
      updatedAt: 2,
    }],
    relationships: [{
      relationshipId: 'rel:alpha-beta',
      fromActorId: alpha,
      toActorId: beta,
      affinity: -0.2,
      trust: 0.5,
      influence: 0.6,
      evidence: [{ kind: 'direct-observation', reference: 'session:2' }],
      updatedAt: 2,
    }],
    memories: [{
      memoryId: 'memory:belief',
      ownerId: alpha,
      kind: 'belief',
      summary: 'Observed a budget belief.',
      salience: 0.7,
      createdAt: 2,
      sourceObservationId: 'obs:02',
    }],
  }

  assert.equal(validateActorState(valid).valid, true)
  const invalid = validateActorState({
    ...valid,
    beliefs: [{ ...valid.beliefs[0], confidence: 1.2, unexpected: true }],
  })
  assert.equal(invalid.valid, false)
  assert.deepEqual(invalid.issues.map((issue) => issue.code), ['UNKNOWN_FIELD', 'OUT_OF_RANGE'])
})

test('update proposals have deterministic order independent of input order', () => {
  const first = proposeActorUpdates(observationSet())
  const second = proposeActorUpdates([...observationSet()].reverse())

  assert.deepEqual(second, first)
  assert.deepEqual(first.map((proposal) => proposal.orderKey), [
    '0000000001|obs:01|remember-observation',
    '0000000001|obs:01|upsert-observed-trait',
    '0000000002|obs:02|remember-observation',
    '0000000002|obs:02|upsert-belief',
  ])
})

test('proposals preserve observed inputs and never fabricate hidden facts', () => {
  const observation = observationSet()[0]!
  const proposals = proposeActorUpdates([observation])
  const domainProposal = proposals.find((proposal) => proposal.kind === 'upsert-belief')

  assert.ok(domainProposal)
  assert.equal(domainProposal.kind, 'upsert-belief')
  assert.equal(domainProposal.belief.proposition, 'supports-budget-reform')
  assert.equal(domainProposal.belief.basis, 'observed')
  assert.equal(domainProposal.sourceObservationId, 'obs:02')
  assert.equal(Object.prototype.hasOwnProperty.call(domainProposal, 'hiddenTruth'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(domainProposal.belief, 'truth'), false)

  const invalid = validateObservation({
    ...observation,
    hiddenTruth: 'not-observable',
  })
  assert.equal(invalid.valid, false)
  assert.equal(invalid.issues[0]?.code, 'UNKNOWN_FIELD')
})

test('memory decay expires low-salience entries without using wall-clock time', () => {
  const old = createMemoryEntry({
    memoryId: 'memory:old',
    ownerId: alpha,
    kind: 'observation',
    summary: 'Observed a public disagreement.',
    salience: boundedValue(0.5),
    createdAt: 0,
    sourceObservationId: 'obs:old',
  })
  const recent = createMemoryEntry({
    memoryId: 'memory:recent',
    ownerId: alpha,
    kind: 'interaction',
    summary: 'Received a coalition proposal.',
    salience: boundedValue(0.8),
    createdAt: 8,
    sourceObservationId: 'obs:recent',
  })

  const retained = decayMemories([old, recent], 10, {
    halfLifeTicks: 5,
    forgetBelow: boundedValue(0.2),
  })

  assert.deepEqual(retained.map((entry) => entry.memoryId), ['memory:recent'])
  assert.equal(retained[0]?.decayedSalience, 0.8 * 2 ** (-2 / 5))
})
