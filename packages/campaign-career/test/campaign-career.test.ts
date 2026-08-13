import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CampaignError,
  beginCampaign,
  commitCampaignProposal,
  createCandidateCareer,
  endPeriod,
  fixedPointUnits,
  influencePoints,
  proposeCampaignAction,
  releaseCampaignProposal,
  transitionCampaign,
  type CampaignAction,
  type CampaignState,
  type CandidateCareerOptions,
  type CandidateCareerState,
  type CandidateId,
  type CampaignPhase,
} from '../src/index.ts'

const candidateId = 'candidate:alpha' as CandidateId

function campaign(overrides: Partial<CampaignState> = {}): CampaignState {
  return {
    campaignId: 'campaign:one',
    period: 1,
    phase: 'campaign',
    budget: {
      available: fixedPointUnits(100_00),
      spent: fixedPointUnits(0),
      reserved: fixedPointUnits(0),
    },
    actionSequence: 0,
    election: { status: 'pending' },
    candidateId,
    ...overrides,
  }
}

function career(overrides: Partial<CandidateCareerState> = {}): CandidateCareerState {
  return {
    candidateId,
    office: 'member-of-parliament',
    status: 'active',
    reputation: influencePoints(5_000),
    termsServed: 0,
    ...overrides,
  }
}

const action = (overrides: Partial<CampaignAction> = {}): CampaignAction => ({
  kind: 'rally',
  actionId: 'action:rally',
  cost: 25_00,
  influence: 100,
  ...overrides,
})

test('proposes deterministic campaign actions and reserves fixed-point budget', () => {
  const first = proposeCampaignAction(campaign(), action())
  const second = proposeCampaignAction(campaign(), action())

  assert.deepEqual(first, second)
  assert.equal(first.ok, true)
  if (first.ok) {
    assert.equal(first.state.budget.available, 75_00)
    assert.equal(first.state.budget.reserved, 25_00)
    assert.equal(first.state.actionSequence, 1)
    assert.equal(first.proposal.sequence, 1)
    assert.equal(first.proposal.cost, 25_00)
  }
})

test('accepts an action at the exact budget limit and rejects the next action', () => {
  const result = proposeCampaignAction(campaign(), action({ cost: 100_00 }))
  assert.equal(result.state.budget.available, 0)
  assert.equal(result.state.budget.reserved, 100_00)
  assert.throws(
    () => proposeCampaignAction(result.state, action({ actionId: 'action:next', cost: 1 })),
    (error: unknown) => error instanceof CampaignError && error.code === 'BUDGET_EXCEEDED',
  )
})

test('rejects an action that exceeds the available budget without mutating state', () => {
  const before = campaign({
    budget: {
      available: fixedPointUnits(10_00),
      spent: fixedPointUnits(0),
      reserved: fixedPointUnits(0),
    },
  })
  assert.throws(
    () => proposeCampaignAction(before, action({ cost: 10_01 })),
    (error: unknown) => error instanceof CampaignError && error.code === 'BUDGET_EXCEEDED',
  )
  assert.deepEqual(before.budget, {
    available: fixedPointUnits(10_00),
    spent: fixedPointUnits(0),
    reserved: fixedPointUnits(0),
  })
  assert.throws(
    () => proposeCampaignAction(before, action({ cost: 10.5 })),
    (error: unknown) => error instanceof CampaignError && error.code === 'INVALID_ACTION',
  )
})

test('enforces campaign phase transitions and rejects backwards or repeated phases', () => {
  const toDebate = transitionCampaign(campaign(), 'debate')
  assert.equal(toDebate.phase, 'debate')

  assert.throws(
    () => transitionCampaign(toDebate, 'campaign'),
    (error: unknown) => error instanceof CampaignError && error.code === 'INVALID_PHASE_TRANSITION',
  )
  assert.throws(
    () => transitionCampaign(toDebate, 'debate'),
    (error: unknown) => error instanceof CampaignError && error.code === 'INVALID_PHASE_TRANSITION',
  )
})

test('ends the period at election and returns an explicit unavailable outcome boundary', () => {
  const ended = endPeriod(campaign({ phase: 'debate' }))
  assert.equal(ended.state.phase, 'election')
  assert.deepEqual(ended.state.election, { status: 'triggered', period: 1 })
  assert.deepEqual(ended.outcome, {
    status: 'unavailable',
    reason: 'ELECTION_OUTCOME_NOT_PROVIDED',
    field: 'election.outcome',
    electionPeriod: 1,
  })

  assert.throws(
    () => endPeriod(ended.state),
    (error: unknown) => error instanceof CampaignError && error.code === 'ELECTION_OUTCOME_REQUIRED',
  )
})

test('applies a provided election outcome and advances the candidate career', () => {
  const ended = endPeriod(campaign())
  const result = endPeriod(ended.state, {
    status: 'resolved',
    winner: 'player',
    seats: 101,
    candidate: career(),
  })
  assert.equal(result.state.phase, 'complete')
  assert.deepEqual(result.outcome, {
    status: 'resolved',
    winner: 'player',
    seats: 101,
    candidate: { ...career(), termsServed: 1, status: 'active', lastElectionPeriod: 1 },
  })
})

test('keeps missing candidate career data explicit at a resolved election boundary', () => {
  const ended = endPeriod(campaign())
  const result = endPeriod(ended.state, {
    status: 'resolved',
    winner: 'opponent',
    seats: 80,
  })
  assert.deepEqual(result.outcome, {
    status: 'resolved',
    winner: 'opponent',
    seats: 80,
    candidate: {
      status: 'unavailable',
      reason: 'CANDIDATE_CAREER_DATA_UNAVAILABLE',
      field: 'candidate',
    },
  })
})
test('rejects invalid action values and unknown phase values without fallback', () => {
  assert.throws(
    () => proposeCampaignAction(campaign(), action({ cost: -1 })),
    (error: unknown) => error instanceof CampaignError && error.code === 'INVALID_ACTION',
  )
  assert.throws(
    () => transitionCampaign(campaign(), 'unknown' as CampaignPhase),
    (error: unknown) => error instanceof CampaignError && error.code === 'INVALID_PHASE_TRANSITION',
  )
})

test('creates a deterministic career state and rejects unavailable career data', () => {
  assert.deepEqual(createCandidateCareer(candidateId, { office: 'minister' }), {
    candidateId,
    office: 'minister',
    status: 'active',
    reputation: 0,
    termsServed: 0,
  })
  assert.throws(
    () => createCandidateCareer(candidateId, { office: undefined } as unknown as CandidateCareerOptions),
    (error: unknown) => error instanceof CampaignError && error.code === 'UNAVAILABLE_DATA',
  )
})


test('beginCampaign creates a stable initial state without a clock or random id', () => {
  assert.deepEqual(beginCampaign({
    campaignId: 'campaign:two',
    candidateId,
    budget: { available: 50_00 },
  }), {
    schemaVersion: 1,
    campaignId: 'campaign:two',
    candidateId,
    period: 1,
    phase: 'campaign',
    budget: {
      available: 50_00,
      spent: 0,
      reserved: 0,
    },
    actionSequence: 0,
    election: { status: 'pending' },
  })
})

test('rejects forged proposal metadata before commit or release can alter the budget', () => {
  const proposed = proposeCampaignAction(campaign(), action())
  const forged = {
    ...proposed.proposal,
    candidateId: 'candidate:forged',
  }

  assert.throws(
    () => commitCampaignProposal(proposed.state, forged),
    (error: unknown) => error instanceof CampaignError && error.code === 'INVALID_BUDGET',
  )
  assert.throws(
    () => releaseCampaignProposal(proposed.state, forged),
    (error: unknown) => error instanceof CampaignError && error.code === 'INVALID_BUDGET',
  )

  assert.throws(
    () => commitCampaignProposal(proposed.state, { ...proposed.proposal, proposalId: 'proposal:forged' }),
    (error: unknown) => error instanceof CampaignError && error.code === 'INVALID_BUDGET',
  )
})
