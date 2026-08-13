import assert from 'node:assert/strict'
import test from 'node:test'

import {
  LegislationPipelineError,
  createBudgetRulePack,
  createOrdinaryRulePack,
  runLegislationPipeline,
  type LegislationEvent,
  type LegislationProposal,
  type RulePack,
} from '../src/index.ts'

const ordinaryRules = createOrdinaryRulePack()

const ordinaryProposal: LegislationProposal = {
  proposalId: 'bill-ordinary-1',
  title: 'Public services act',
  kind: 'ordinary',
}

function approveAllRulePack(overrides: Partial<RulePack> = {}): RulePack {
  return {
    ...ordinaryRules,
    ...overrides,
  }
}

test('runs an ordinary bill through chamber, senate, and president deterministically', () => {
  const first = runLegislationPipeline(ordinaryProposal, approveAllRulePack())
  const second = runLegislationPipeline(ordinaryProposal, approveAllRulePack())

  assert.deepEqual(first, second)
  assert.equal(first.ok, true)

  assert.deepEqual(first.events.map((event: LegislationEvent | { readonly type: 'enacted' }) => event.type), [
    'drafted',
    'committee-approved',
    'chamber-approved',
    'senate-approved',
    'president-signed',
    'enacted',
  ])
  assert.equal(first.status, 'enacted')
})

test('rejects the impossible budget Senate transition', () => {
  const budgetRules = approveAllRulePack({
    procedureByKind: {
      ordinary: ['draft', 'committee', 'chamber', 'senate', 'president'],
      budget: ['draft', 'committee', 'chamber', 'senate', 'president'],
    },
  })
  const budgetProposal: LegislationProposal = {
    proposalId: 'budget-1',
    title: 'Annual budget',
    kind: 'budget',
  }

  assert.throws(
    () => runLegislationPipeline(budgetProposal, budgetRules),
    (error: unknown) => error instanceof LegislationPipelineError && error.code === 'IMPOSSIBLE_TRANSITION',
  )
})

test('keeps a budget bill on the chamber-to-president path and records RulePack majorities', () => {
  const budgetRules = createBudgetRulePack()
  const result = runLegislationPipeline(
    {
      proposalId: 'budget-2',
      title: 'Annual budget',
      kind: 'budget',
    },
    {
      ...budgetRules,
      phaseRules: {
        ...budgetRules.phaseRules,
        chamber: { phase: 'chamber', majority: 'qualified', threshold: 2 / 3 },
      },
    },
  )

  assert.deepEqual(result.events.map((event) => event.type), [
    'drafted',
    'committee-approved',
    'chamber-approved',
    'president-signed',
    'enacted',
  ])
  const chamberEvent = result.events[2]
  assert.equal(chamberEvent?.type, 'chamber-approved')
  if (chamberEvent?.type === 'chamber-approved') {
    assert.equal(chamberEvent.majority, 'qualified')
  }
})
