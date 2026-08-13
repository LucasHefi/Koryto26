export const BUDGET_CYCLE_SCHEMA_VERSION = 1 as const

export type BudgetInstrument = 'state-budget' | 'consolidated-public-finance'
export type BudgetPhase = 'proposal' | 'committee' | 'chamber' | 'signed' | 'returned'
/** Includes the institution that is intentionally forbidden for budget proposals. */
export type BudgetTransition = Exclude<BudgetPhase, 'proposal'> | 'senate'
export type BudgetStatus = 'pending' | 'signed' | 'returned'

export interface BudgetProposalBase {
  readonly budgetId: string
  readonly fiscalYear: number
  readonly proposedOn: string
  readonly annualSpending: number
  readonly annualRevenue: number
}

export interface StateBudgetProposal extends BudgetProposalBase {
  readonly instrument: 'state-budget'
}

export interface ConsolidatedPublicFinanceProposal extends BudgetProposalBase {
  readonly instrument: 'consolidated-public-finance'
}

export type BudgetProposal = StateBudgetProposal | ConsolidatedPublicFinanceProposal

export interface ProposalBudgetEvent {
  readonly sequence: number
  readonly type: 'proposed'
  readonly phase: 'proposal'
  readonly budgetId: string
  readonly fiscalYear: number
  readonly instrument: BudgetInstrument
}

export interface CommitteeBudgetEvent {
  readonly sequence: number
  readonly type: 'committee-approved'
  readonly phase: 'committee'
  readonly budgetId: string
  readonly fiscalYear: number
  readonly instrument: BudgetInstrument
}

export interface ChamberBudgetEvent {
  readonly sequence: number
  readonly type: 'chamber-approved'
  readonly phase: 'chamber'
  readonly budgetId: string
  readonly fiscalYear: number
  readonly instrument: BudgetInstrument
}

export interface SignedBudgetEvent {
  readonly sequence: number
  readonly type: 'signed'
  readonly phase: 'signed'
  readonly budgetId: string
  readonly fiscalYear: number
  readonly instrument: BudgetInstrument
}

export interface ReturnedBudgetEvent {
  readonly sequence: number
  readonly type: 'returned'
  readonly phase: 'returned'
  readonly budgetId: string
  readonly fiscalYear: number
  readonly instrument: BudgetInstrument
  readonly reason?: string
}

export type BudgetEvent =
  | ProposalBudgetEvent
  | CommitteeBudgetEvent
  | ChamberBudgetEvent
  | SignedBudgetEvent
  | ReturnedBudgetEvent

export interface BudgetCycle {
  readonly schemaVersion: typeof BUDGET_CYCLE_SCHEMA_VERSION
  readonly proposal: BudgetProposal
  readonly phase: BudgetPhase
  readonly status: BudgetStatus
  readonly events: readonly BudgetEvent[]
}

export type BudgetCycleErrorCode =
  | 'INVALID_PROPOSAL'
  | 'INVALID_TRANSITION'
  | 'DEBT_BRAKE'
  | 'PROVISIONAL_CEILING'
  | 'INVALID_FISCAL_INPUT'
  | 'ANNUAL_BOUNDARY'

export class BudgetCycleError extends Error {
  readonly code: BudgetCycleErrorCode

  constructor(code: BudgetCycleErrorCode, message: string) {
    super(message)
    this.name = 'BudgetCycleError'
    this.code = code
  }
}

function assertPlainRecord(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BudgetCycleError('INVALID_PROPOSAL', `${label} must be a plain object.`)
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new BudgetCycleError('INVALID_PROPOSAL', `${label} must be a plain object.`)
  }
}

function rejectUnknownFields(value: unknown, allowed: readonly string[], label: string): void {
  assertPlainRecord(value, label)
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new BudgetCycleError('INVALID_PROPOSAL', `Unknown ${label} field ${key}.`)
    }
  }
}

function freezeProposal(proposal: BudgetProposal): BudgetProposal {
  return Object.freeze({ ...proposal })
}

function freezeEvent(event: BudgetEvent): BudgetEvent {
  return Object.freeze({ ...event })
}

function freezeCycle(
  proposal: BudgetProposal,
  phase: BudgetPhase,
  status: BudgetStatus,
  events: readonly BudgetEvent[],
): BudgetCycle {
  return Object.freeze({
    schemaVersion: BUDGET_CYCLE_SCHEMA_VERSION,
    proposal: freezeProposal(proposal),
    phase,
    status,
    events: Object.freeze(events.map(freezeEvent)),
  })
}

export interface DebtBrakeInput {
  readonly debt: number
  readonly gdp: number
  readonly debtLimitRatio: number
}

export interface DebtBrakeAssessment {
  readonly allowed: boolean
  readonly debt: number
  readonly gdp: number
  readonly debtRatio: number
  readonly debtLimitRatio: number
  readonly headroom: number
}

export interface ProvisionalSpendingAssessment {
  readonly allowed: boolean
  readonly proposedSpending: number
  readonly previousAnnualSpending: number
  readonly months: number
  readonly ceiling: number
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** The budget year follows the calendar year and starts at midnight on 1 January. */
export function budgetFiscalYearStart(fiscalYear: number): string {
  assertFiscalYear(fiscalYear)
  return `${String(fiscalYear).padStart(4, '0')}-01-01`
}

export const fiscalYearStart = budgetFiscalYearStart

export function fiscalYearForDate(date: string): number {
  const parsed = parseIsoDate(date)
  return parsed.year
}

export function isDateInFiscalYear(date: string, fiscalYear: number): boolean {
  return fiscalYearForDate(date) === fiscalYear
}

export function createStateBudgetProposal(
  proposal: Omit<StateBudgetProposal, 'instrument'>,
): StateBudgetProposal {
  rejectUnknownFields(proposal, ['budgetId', 'fiscalYear', 'proposedOn', 'annualSpending', 'annualRevenue'], 'state budget proposal')
  const result: StateBudgetProposal = { ...proposal, instrument: 'state-budget' }
  validateBudgetProposal(result)
  return freezeProposal(result) as StateBudgetProposal
}

export function createConsolidatedPublicFinanceProposal(
  proposal: Omit<ConsolidatedPublicFinanceProposal, 'instrument'>,
): ConsolidatedPublicFinanceProposal {
  rejectUnknownFields(proposal, ['budgetId', 'fiscalYear', 'proposedOn', 'annualSpending', 'annualRevenue'], 'consolidated finance proposal')
  const result: ConsolidatedPublicFinanceProposal = { ...proposal, instrument: 'consolidated-public-finance' }
  validateBudgetProposal(result)
  return freezeProposal(result) as ConsolidatedPublicFinanceProposal
}

export function createBudgetCycle(proposal: BudgetProposal): BudgetCycle {
  validateBudgetProposal(proposal)
  return freezeCycle(proposal, 'proposal', 'pending', [eventFor(proposal, 1, 'proposal')])
}

export function transitionBudget(
  cycle: BudgetCycle,
  nextPhase: BudgetTransition,
  reason?: string,
): BudgetCycle {
  if (nextPhase === 'senate') {
    const instrumentMessage = cycle.proposal.instrument === 'state-budget'
      ? 'State budgets are not submitted to the Senate.'
      : 'The budget cycle has no Senate phase.'
    throw new BudgetCycleError('INVALID_TRANSITION', instrumentMessage)
  }

  if (cycle.status !== 'pending') {
    throw new BudgetCycleError(
      'INVALID_TRANSITION',
      `A ${cycle.status} budget cannot transition to ${nextPhase}.`,
    )
  }

  const expectedNext: Readonly<Record<BudgetPhase, BudgetTransition | undefined>> = {
    proposal: 'committee',
    committee: 'chamber',
    chamber: 'signed',
    signed: undefined,
    returned: undefined,
  }
  if (expectedNext[cycle.phase] !== nextPhase && !(cycle.phase === 'chamber' && nextPhase === 'returned')) {
    throw new BudgetCycleError(
      'INVALID_TRANSITION',
      `Cannot transition a budget from ${cycle.phase} to ${nextPhase}.`,
    )
  }

  if (nextPhase === 'signed' && reason !== undefined) {
    throw new BudgetCycleError('INVALID_TRANSITION', 'A signed budget cannot carry a return reason.')
  }
  if (nextPhase === 'returned' && reason !== undefined && reason.trim().length === 0) {
    throw new BudgetCycleError('INVALID_TRANSITION', 'A returned budget reason must not be empty.')
  }

  const sequence = cycle.events.length + 1
  const nextEvent = eventFor(cycle.proposal, sequence, nextPhase, reason)
  return freezeCycle(
    cycle.proposal,
    nextPhase,
    nextPhase === 'signed' || nextPhase === 'returned' ? nextPhase : 'pending',
    [...cycle.events, nextEvent],
  )
}

export function evaluateDebtBrake(input: DebtBrakeInput): DebtBrakeAssessment {
  validateDebtBrakeInput(input)
  const debtRatio = input.debt / input.gdp
  return {
    allowed: debtRatio <= input.debtLimitRatio,
    debt: input.debt,
    gdp: input.gdp,
    debtRatio,
    debtLimitRatio: input.debtLimitRatio,
    headroom: input.gdp * input.debtLimitRatio - input.debt,
  }
}

export function assertDebtBrake(input: DebtBrakeInput): DebtBrakeAssessment {
  const assessment = evaluateDebtBrake(input)
  if (!assessment.allowed) {
    throw new BudgetCycleError(
      'DEBT_BRAKE',
      `Debt ratio ${assessment.debtRatio} exceeds the fiscal limit ${assessment.debtLimitRatio}.`,
    )
  }
  return assessment
}

export function calculateProvisionalSpendingCeiling(
  previousAnnualSpending: number,
  months: number,
): number {
  validateNonNegativeFinite(previousAnnualSpending, 'previousAnnualSpending', 'PROVISIONAL_CEILING')
  validateProvisionalMonths(months)
  return previousAnnualSpending * months / 12
}

export function evaluateProvisionalSpending(
  proposedSpending: number,
  previousAnnualSpending: number,
  months: number,
): ProvisionalSpendingAssessment {
  validateNonNegativeFinite(proposedSpending, 'proposedSpending', 'PROVISIONAL_CEILING')
  const ceiling = calculateProvisionalSpendingCeiling(previousAnnualSpending, months)
  return {
    allowed: proposedSpending <= ceiling,
    proposedSpending,
    previousAnnualSpending,
    months,
    ceiling,
  }
}

export function assertProvisionalSpending(
  proposedSpending: number,
  previousAnnualSpending: number,
  months: number,
): ProvisionalSpendingAssessment {
  const assessment = evaluateProvisionalSpending(proposedSpending, previousAnnualSpending, months)
  if (!assessment.allowed) {
    throw new BudgetCycleError(
      'PROVISIONAL_CEILING',
      `Provisional spending ${proposedSpending} exceeds the ceiling ${assessment.ceiling}.`,
    )
  }
  return assessment
}

export const provisionalSpendingCeiling = calculateProvisionalSpendingCeiling

function eventFor(
  proposal: BudgetProposal,
  sequence: number,
  phase: BudgetPhase,
  reason?: string,
): BudgetEvent {
  const base = {
    sequence,
    budgetId: proposal.budgetId,
    fiscalYear: proposal.fiscalYear,
    instrument: proposal.instrument,
  }
  switch (phase) {
    case 'proposal':
      return { ...base, phase, type: 'proposed' }
    case 'committee':
      return { ...base, phase, type: 'committee-approved' }
    case 'chamber':
      return { ...base, phase, type: 'chamber-approved' }
    case 'signed':
      return { ...base, phase, type: 'signed' }
    case 'returned':
      return reason === undefined
        ? { ...base, phase, type: 'returned' }
        : { ...base, phase, type: 'returned', reason }
  }
}

function validateBudgetProposal(proposal: BudgetProposal): void {
  rejectUnknownFields(proposal, ['budgetId', 'fiscalYear', 'instrument', 'proposedOn', 'annualSpending', 'annualRevenue'], 'budget proposal')
  if (typeof proposal.budgetId !== 'string' || proposal.budgetId.trim().length === 0) {
    throw new BudgetCycleError('INVALID_PROPOSAL', 'A budget proposal needs a non-empty budgetId.')
  }
  if (proposal.instrument !== 'state-budget' && proposal.instrument !== 'consolidated-public-finance') {
    throw new BudgetCycleError('INVALID_PROPOSAL', 'Unknown budget instrument.')
  }
  assertFiscalYear(proposal.fiscalYear)
  parseIsoDate(proposal.proposedOn)
  validateNonNegativeFinite(proposal.annualSpending, 'annualSpending', 'INVALID_PROPOSAL')
  validateNonNegativeFinite(proposal.annualRevenue, 'annualRevenue', 'INVALID_PROPOSAL')
}

function assertFiscalYear(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > 9999) {
    throw new BudgetCycleError('ANNUAL_BOUNDARY', 'Fiscal year must be an integer from 1 through 9999.')
  }
}

function parseIsoDate(date: string): { readonly year: number; readonly month: number; readonly day: number } {
  const match = typeof date === 'string' ? ISO_DATE.exec(date) : null
  if (match === null) {
    throw new BudgetCycleError('ANNUAL_BOUNDARY', `Invalid ISO calendar date: ${String(date)}.`)
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  if (daysInMonth === undefined || day < 1 || day > daysInMonth) {
    throw new BudgetCycleError('ANNUAL_BOUNDARY', `Invalid ISO calendar date: ${date}.`)
  }
  return { year, month, day }
}

function validateDebtBrakeInput(input: DebtBrakeInput): void {
  rejectUnknownFields(input, ['debt', 'gdp', 'debtLimitRatio'], 'debt brake input')
  validateNonNegativeFinite(input.debt, 'debt', 'INVALID_FISCAL_INPUT')
  if (!Number.isFinite(input.gdp) || input.gdp <= 0) {
    throw new BudgetCycleError('INVALID_FISCAL_INPUT', 'GDP must be a finite positive number.')
  }
  if (!Number.isFinite(input.debtLimitRatio) || input.debtLimitRatio < 0 || input.debtLimitRatio > 1) {
    throw new BudgetCycleError('INVALID_FISCAL_INPUT', 'Debt limit ratio must be finite and in the interval [0, 1].')
  }
}

function validateNonNegativeFinite(value: number, field: string, code: BudgetCycleErrorCode): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new BudgetCycleError(code, `${field} must be a finite non-negative number.`)
  }
}

function validateProvisionalMonths(months: number): void {
  if (!Number.isInteger(months) || months < 1 || months > 12) {
    throw new BudgetCycleError('PROVISIONAL_CEILING', 'Provisional budget months must be an integer from 1 through 12.')
  }
}
