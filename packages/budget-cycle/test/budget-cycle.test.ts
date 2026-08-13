import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BudgetCycleError,
  budgetFiscalYearStart,
  calculateProvisionalSpendingCeiling,
  createBudgetCycle,
  assertDebtBrake,
  evaluateDebtBrake,
  transitionBudget,
  type BudgetProposal,
} from '../src/index.ts'

const stateBudget: BudgetProposal = {
  budgetId: 'state-2027',
  fiscalYear: 2027,
  instrument: 'state-budget',
  proposedOn: '2026-10-01',
  annualSpending: 1_200,
  annualRevenue: 1_150,
}

test('keeps the annual boundary deterministic for a budget year', () => {
  assert.equal(budgetFiscalYearStart(2027), '2027-01-01')
  assert.equal(budgetFiscalYearStart(2026), '2026-01-01')
})

test('runs a state budget proposal through committee, chamber, and signature', () => {
  const proposal = createBudgetCycle(stateBudget)
  const committee = transitionBudget(proposal, 'committee')
  const chamber = transitionBudget(committee, 'chamber')
  const signed = transitionBudget(chamber, 'signed')

  assert.deepEqual(signed.events.map((event) => event.phase), [
    'proposal',
    'committee',
    'chamber',
    'signed',
  ])
  assert.equal(signed.proposal.instrument, 'state-budget')
  assert.equal(Object.isFrozen(signed), true)
  assert.equal(Object.isFrozen(signed.proposal), true)
  assert.equal(Object.isFrozen(signed.events), true)
})

test('rejects a Senate step for the state budget', () => {
  const proposal = createBudgetCycle(stateBudget)

  assert.throws(
    () => transitionBudget(proposal, 'senate'),
    (error: unknown) => error instanceof BudgetCycleError && error.code === 'INVALID_TRANSITION',
  )
})

test('rejects consolidated debt above the fiscal brake', () => {
  assert.throws(
    () => assertDebtBrake({
      debt: 601,
      gdp: 1_000,
      debtLimitRatio: 0.6,
    }),
    (error: unknown) => error instanceof BudgetCycleError && error.code === 'DEBT_BRAKE',
  )

  assert.equal(evaluateDebtBrake({ debt: 600, gdp: 1_000, debtLimitRatio: 0.6 }).allowed, true)
})

test('caps provisional spending at one twelfth of the previous annual budget per month', () => {
  assert.equal(calculateProvisionalSpendingCeiling(1_200, 3), 300)
  assert.equal(calculateProvisionalSpendingCeiling(1_200, 12), 1_200)

  assert.throws(
    () => calculateProvisionalSpendingCeiling(1_200, 13),
    (error: unknown) => error instanceof BudgetCycleError && error.code === 'PROVISIONAL_CEILING',
  )
})

test('rejects skipping the committee phase', () => {
  const proposal = createBudgetCycle(stateBudget)

  assert.throws(
    () => transitionBudget(proposal, 'chamber'),
    (error: unknown) => error instanceof BudgetCycleError && error.code === 'INVALID_TRANSITION',
  )
})

test('rejects unknown proposal fields instead of silently dropping them', () => {
  assert.throws(
    () => createBudgetCycle({ ...stateBudget, unsupported: true } as unknown as BudgetProposal),
    (error: unknown) => error instanceof BudgetCycleError && error.code === 'INVALID_PROPOSAL',
  )
})
