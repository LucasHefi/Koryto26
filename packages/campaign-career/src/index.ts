/**
 * Pure campaign, candidate-career, and end-of-period election mechanics.
 *
 * This package deliberately stops at the election boundary. It does not invent
 * polling, vote totals, winners, or historical career facts. Callers must pass
 * a resolved election outcome; otherwise the boundary is returned as an
 * explicit `unavailable` value.
 */

export const CAMPAIGN_SCHEMA_VERSION = 1 as const

export type CandidateId = string & { readonly __brand: 'CampaignCandidateId' }
export type CampaignId = string & { readonly __brand: 'CampaignId' }
export type FixedPointUnits = number & { readonly __unit: 'campaign-fixed-point' }
export type BudgetUnits = FixedPointUnits
export type InfluencePoints = number & { readonly __unit: 'campaign-influence-points' }

export type CampaignPhase = 'briefing' | 'campaign' | 'debate' | 'election' | 'complete'
export type CampaignActionKind = 'rally' | 'canvass' | 'media' | 'policy' | 'debate' | 'fundraiser'
export type CandidateCareerStatus = 'active' | 'retired'
export type ElectionWinner = 'player' | 'opponent' | 'coalition'

export type CampaignErrorCode =
  | 'INVALID_ACTION'
  | 'BUDGET_EXCEEDED'
  | 'INVALID_BUDGET'
  | 'INVALID_PHASE_TRANSITION'
  | 'INVALID_CAMPAIGN_STATE'
  | 'INVALID_CAREER'
  | 'INVALID_ELECTION_OUTCOME'
  | 'ELECTION_ALREADY_TRIGGERED'
  | 'ELECTION_OUTCOME_REQUIRED'
  | 'UNAVAILABLE_DATA'

export class CampaignError extends Error {
  readonly code: CampaignErrorCode

  constructor(code: CampaignErrorCode, message: string) {
    super(message)
    this.name = 'CampaignError'
    this.code = code
  }
}

export interface ResourceBudget {
  readonly available: BudgetUnits
  readonly spent: BudgetUnits
  readonly reserved: BudgetUnits
}

/** Input values are ordinary numbers but are normalized to safe integer units. */
export interface CampaignAction {
  readonly actionId: string
  readonly kind: CampaignActionKind
  readonly cost: number
  readonly influence: number
  readonly requiredPhase?: CampaignPhase
}

export interface CampaignState {
  readonly schemaVersion?: typeof CAMPAIGN_SCHEMA_VERSION
  readonly campaignId: CampaignId | string
  readonly candidateId: CandidateId | string
  readonly period: number
  readonly phase: CampaignPhase
  readonly budget: ResourceBudget
  readonly actionSequence: number
  readonly election: ElectionStatus
}

export type ElectionStatus =
  | { readonly status: 'pending' }
  | { readonly status: 'triggered'; readonly period: number }
  | {
      readonly status: 'resolved'
      readonly period: number
      readonly winner: ElectionWinner
      readonly seats: number
    }

export interface CampaignProposal {
  readonly proposalId: string
  readonly campaignId: CampaignId | string
  readonly candidateId: CandidateId | string
  readonly period: number
  readonly phase: 'campaign' | 'debate'
  readonly sequence: number
  readonly actionId: string
  readonly kind: CampaignActionKind
  readonly cost: BudgetUnits
  readonly influence: InfluencePoints
  readonly budgetBefore: ResourceBudget
  readonly budgetAfter: ResourceBudget
}

export interface CampaignActionSuccess {
  readonly ok: true
  readonly state: CampaignState
  readonly proposal: CampaignProposal
}

export interface CandidateCareerState {
  readonly candidateId: CandidateId | string
  readonly office: string
  readonly status: CandidateCareerStatus
  readonly reputation: InfluencePoints
  readonly termsServed: number
  readonly lastElectionPeriod?: number
}

export interface CandidateCareerOptions {
  readonly office?: string
  readonly status?: CandidateCareerStatus
  readonly reputation?: number
  readonly termsServed?: number
}

export interface UnavailableData {
  readonly status: 'unavailable'
  readonly reason: string
  readonly field: string
}

export interface ResolvedElectionOutcomeInput {
  readonly status: 'resolved'
  readonly winner: ElectionWinner
  readonly seats: number
  readonly candidate?: CandidateCareerState
}

export interface UnavailableElectionOutcomeInput {
  readonly status: 'unavailable'
  readonly reason: string
  readonly field?: string
}

export type ElectionOutcomeInput = ResolvedElectionOutcomeInput | UnavailableElectionOutcomeInput

export type ElectionOutcomeBoundary =
  | (UnavailableData & { readonly electionPeriod: number })
  | {
      readonly status: 'resolved'
      readonly winner: ElectionWinner
      readonly seats: number
      readonly candidate: CandidateCareerState | UnavailableData
    }

export interface PeriodEndResult {
  readonly state: CampaignState
  readonly outcome: ElectionOutcomeBoundary
}

const PHASE_ORDER: readonly CampaignPhase[] = ['briefing', 'campaign', 'debate', 'election', 'complete']
const ACTION_PHASES: readonly CampaignPhase[] = ['campaign', 'debate']
const ACTION_KINDS: readonly CampaignActionKind[] = ['rally', 'canvass', 'media', 'policy', 'debate', 'fundraiser']
const MAX_SAFE = 9_007_199_254_740_991

export function asCandidateId(value: string): CandidateId {
  assertNonEmpty(value, 'Candidate id', 'INVALID_CAREER')
  return value as CandidateId
}

export function asCampaignId(value: string): CampaignId {
  assertNonEmpty(value, 'Campaign id', 'INVALID_CAMPAIGN_STATE')
  return value as CampaignId
}

export function fixedPointUnits(value: number): FixedPointUnits {
  assertUnits(value, 'Fixed-point value')
  return value as FixedPointUnits
}

export const budgetUnits = fixedPointUnits

export function influencePoints(value: number): InfluencePoints {
  assertUnits(value, 'Influence value')
  return value as InfluencePoints
}

export function createBudget(available: number, spent = 0, reserved = 0): ResourceBudget {
  const budget = {
    available: fixedPointUnits(available),
    spent: fixedPointUnits(spent),
    reserved: fixedPointUnits(reserved),
  }
  validateBudget(budget)
  return budget
}

export function beginCampaign(input: {
  readonly campaignId: string
  readonly candidateId: string
  readonly budget: ResourceBudget | { readonly available: number; readonly spent?: number; readonly reserved?: number }
  readonly period?: number
  readonly phase?: 'briefing' | 'campaign'
}): CampaignState {
  const campaignId = asCampaignId(input.campaignId)
  const candidateId = asCandidateId(input.candidateId)
  const period = input.period ?? 1
  assertPositiveInteger(period, 'Campaign period', 'INVALID_CAMPAIGN_STATE')
  const budget = normalizeBudget(input.budget)
  const phase = input.phase ?? 'campaign'
  if (phase !== 'briefing' && phase !== 'campaign') {
    throw new CampaignError('INVALID_CAMPAIGN_STATE', `A new campaign cannot begin in phase ${phase}.`)
  }
  return {
    schemaVersion: CAMPAIGN_SCHEMA_VERSION,
    campaignId,
    candidateId,
    period,
    phase,
    budget,
    actionSequence: 0,
    election: { status: 'pending' },
  }
}

export function proposeCampaignAction(state: CampaignState, action: CampaignAction): CampaignActionSuccess {
  validateCampaignState(state)
  validateAction(action)
  if (state.phase !== 'campaign' && state.phase !== 'debate') {
    throw new CampaignError('INVALID_PHASE_TRANSITION', `Campaign actions are unavailable in phase ${state.phase}.`)
  }
  const actionPhase: 'campaign' | 'debate' = state.phase
  if (action.requiredPhase !== undefined && action.requiredPhase !== actionPhase) {
    throw new CampaignError(
      'INVALID_PHASE_TRANSITION',
      `Action ${action.actionId} requires phase ${action.requiredPhase}, not ${state.phase}.`,
    )
  }

  const cost = fixedPointUnits(action.cost)
  const influence = influencePoints(action.influence)
  if (cost > state.budget.available) {
    throw new CampaignError(
      'BUDGET_EXCEEDED',
      `Action ${action.actionId} costs ${cost} units but only ${state.budget.available} are available.`,
    )
  }

  const sequence = state.actionSequence + 1
  const budgetBefore = state.budget
  const budgetAfter = {
    available: fixedPointUnits(state.budget.available - cost),
    spent: state.budget.spent,
    reserved: fixedPointUnits(state.budget.reserved + cost),
  }
  validateBudget(budgetAfter)
  const proposalId = `${state.campaignId}:period-${state.period}:proposal-${sequence}`
  const proposal: CampaignProposal = {
    proposalId,
    campaignId: state.campaignId,
    candidateId: state.candidateId,
    period: state.period,
    phase: actionPhase,
    sequence,
    actionId: action.actionId,
    kind: action.kind,
    cost,
    influence,
    budgetBefore,
    budgetAfter,
  }

  return {
    ok: true,
    state: {
      ...state,
      budget: budgetAfter,
      actionSequence: sequence,
    },
    proposal,
  }
}

/** Alias kept intentionally small for callers that use command-style naming. */
export const proposeAction = proposeCampaignAction

export function commitCampaignProposal(state: CampaignState, proposal: CampaignProposal): CampaignState {
  validateCampaignState(state)
  validateProposalForState(state, proposal)
  if (state.budget.reserved < proposal.cost) {
    throw new CampaignError('INVALID_BUDGET', 'The proposal reservation is not present in the campaign budget.')
  }
  return {
    ...state,
    budget: {
      available: state.budget.available,
      spent: fixedPointUnits(state.budget.spent + proposal.cost),
      reserved: fixedPointUnits(state.budget.reserved - proposal.cost),
    },
  }
}

export function releaseCampaignProposal(state: CampaignState, proposal: CampaignProposal): CampaignState {
  validateCampaignState(state)
  validateProposalForState(state, proposal)
  if (state.budget.reserved < proposal.cost) {
    throw new CampaignError('INVALID_BUDGET', 'The proposal reservation is not present in the campaign budget.')
  }
  return {
    ...state,
    budget: {
      available: fixedPointUnits(state.budget.available + proposal.cost),
      spent: state.budget.spent,
      reserved: fixedPointUnits(state.budget.reserved - proposal.cost),
    },
  }
}

export function transitionCampaign(state: CampaignState, target: CampaignPhase): CampaignState {
  validateCampaignState(state)
  if (!PHASE_ORDER.includes(target)) {
    throw new CampaignError('INVALID_PHASE_TRANSITION', `Unknown campaign phase ${String(target)}.`)
  }
  const currentIndex = PHASE_ORDER.indexOf(state.phase)
  const targetIndex = PHASE_ORDER.indexOf(target)
  if (targetIndex !== currentIndex + 1 || state.phase === 'election' || state.phase === 'complete') {
    throw new CampaignError('INVALID_PHASE_TRANSITION', `Cannot transition from ${state.phase} to ${target}.`)
  }
  if (target === 'election') {
    throw new CampaignError('INVALID_PHASE_TRANSITION', 'Election can only be triggered by endPeriod.')
  }
  return { ...state, phase: target as CampaignPhase }
}

export const advanceCampaignPhase = transitionCampaign

export function endPeriod(state: CampaignState, outcome?: ElectionOutcomeInput): PeriodEndResult {
  validateCampaignState(state)
  if (state.phase === 'complete' || state.election.status === 'resolved') {
    throw new CampaignError('ELECTION_ALREADY_TRIGGERED', 'The campaign already has a resolved election.')
  }
  if (state.phase === 'election' || state.election.status === 'triggered') {
    if (outcome === undefined) {
      throw new CampaignError('ELECTION_OUTCOME_REQUIRED', 'Election outcome data is required at the election boundary.')
    }
    return resolveTriggeredElection(state, outcome)
  }
  if (state.phase !== 'campaign' && state.phase !== 'debate') {
    throw new CampaignError('INVALID_PHASE_TRANSITION', `The period cannot end from phase ${state.phase}.`)
  }

  const triggered: CampaignState = {
    ...state,
    phase: 'election',
    election: { status: 'triggered', period: state.period },
  }
  if (outcome === undefined) {
    return {
      state: triggered,
      outcome: unavailableElectionOutcome(state.period, 'ELECTION_OUTCOME_NOT_PROVIDED'),
    }
  }
  return resolveTriggeredElection(triggered, outcome)
}

export const triggerElection = (state: CampaignState): PeriodEndResult => endPeriod(state)

export function resolveElectionOutcome(state: CampaignState, outcome: ElectionOutcomeInput): PeriodEndResult {
  validateCampaignState(state)
  if (state.phase !== 'election' || state.election.status !== 'triggered') {
    throw new CampaignError('INVALID_PHASE_TRANSITION', 'Only a triggered election can receive an outcome.')
  }
  return resolveTriggeredElection(state, outcome)
}

export function createCandidateCareer(candidateId: string, options: CandidateCareerOptions = {}): CandidateCareerState {
  const normalizedId = asCandidateId(candidateId)
  if (options.office === undefined || options.office.trim().length === 0) {
    throw new CampaignError('UNAVAILABLE_DATA', 'Candidate office data is unavailable; no office was inferred.')
  }
  const status = options.status ?? 'active'
  if (status !== 'active' && status !== 'retired') {
    throw new CampaignError('INVALID_CAREER', `Unsupported candidate career status ${String(status)}.`)
  }
  const reputation = influencePoints(options.reputation ?? 0)
  const termsServed = options.termsServed ?? 0
  assertNonNegativeInteger(termsServed, 'Terms served', 'INVALID_CAREER')
  return {
    candidateId: normalizedId,
    office: options.office,
    status,
    reputation,
    termsServed,
  }
}

export function applyElectionToCareer(
  career: CandidateCareerState,
  winner: ElectionWinner,
  period: number,
): CandidateCareerState {
  validateCareer(career)
  assertPositiveInteger(period, 'Election period', 'INVALID_CAREER')
  if (!['player', 'opponent', 'coalition'].includes(winner)) {
    throw new CampaignError('INVALID_ELECTION_OUTCOME', `Unsupported election winner ${String(winner)}.`)
  }
  if (winner !== 'player') return { ...career, lastElectionPeriod: period }
  return {
    ...career,
    termsServed: career.termsServed + 1,
    lastElectionPeriod: period,
    status: 'active',
  }
}

function resolveTriggeredElection(state: CampaignState, outcome: ElectionOutcomeInput): PeriodEndResult {
  const period = state.period
  if (outcome.status === 'unavailable') {
    if (outcome.reason.trim().length === 0) {
      throw new CampaignError('UNAVAILABLE_DATA', 'Unavailable election data must include a reason.')
    }
    return {
      state,
      outcome: unavailableElectionOutcome(period, outcome.reason, outcome.field),
    }
  }
  validateResolvedOutcome(outcome)
  const candidate = outcome.candidate === undefined
    ? unavailableData('candidate', 'CANDIDATE_CAREER_DATA_UNAVAILABLE')
    : applyElectionToCareer(outcome.candidate, outcome.winner, period)
  const resolvedState: CampaignState = {
    ...state,
    phase: 'complete',
    election: {
      status: 'resolved',
      period,
      winner: outcome.winner,
      seats: outcome.seats,
    },
  }
  return {
    state: resolvedState,
    outcome: {
      status: 'resolved',
      winner: outcome.winner,
      seats: outcome.seats,
      candidate,
    },
  }
}

function unavailableElectionOutcome(period: number, reason: string, field = 'election.outcome'): UnavailableData & { readonly electionPeriod: number } {
  return {
    status: 'unavailable',
    reason,
    field,
    electionPeriod: period,
  }
}

function unavailableData(field: string, reason: string): UnavailableData {
  return { status: 'unavailable', reason, field }
}

function validateCampaignState(state: CampaignState): void {
  assertNonEmpty(String(state.campaignId), 'Campaign id', 'INVALID_CAMPAIGN_STATE')
  assertNonEmpty(String(state.candidateId), 'Candidate id', 'INVALID_CAMPAIGN_STATE')
  assertPositiveInteger(state.period, 'Campaign period', 'INVALID_CAMPAIGN_STATE')
  if (!PHASE_ORDER.includes(state.phase)) {
    throw new CampaignError('INVALID_CAMPAIGN_STATE', `Unknown campaign phase ${String(state.phase)}.`)
  }
  assertNonNegativeInteger(state.actionSequence, 'Action sequence', 'INVALID_CAMPAIGN_STATE')
  validateBudget(state.budget)
  if (state.election.status === 'triggered' && state.phase !== 'election') {
    throw new CampaignError('INVALID_CAMPAIGN_STATE', 'A triggered election must be in the election phase.')
  }
  if (state.election.status === 'resolved' && state.phase !== 'complete') {
    throw new CampaignError('INVALID_CAMPAIGN_STATE', 'A resolved election must be in the complete phase.')
  }
  if (state.phase === 'election' && state.election.status !== 'triggered') {
    throw new CampaignError('INVALID_CAMPAIGN_STATE', 'The election phase requires a triggered election status.')
  }
  if (state.phase === 'complete' && state.election.status !== 'resolved') {
    throw new CampaignError('INVALID_CAMPAIGN_STATE', 'The complete phase requires a resolved election status.')
  }
}

function validateAction(action: CampaignAction): void {
  assertNonEmpty(action.actionId, 'Action id', 'INVALID_ACTION')
  if (!ACTION_KINDS.includes(action.kind)) {
    throw new CampaignError('INVALID_ACTION', `Unsupported campaign action kind ${String(action.kind)}.`)
  }
  if (action.requiredPhase !== undefined && !ACTION_PHASES.includes(action.requiredPhase as 'campaign' | 'debate')) {
    throw new CampaignError('INVALID_ACTION', `Action ${action.actionId} has an invalid required phase.`)
  }
  assertNonNegativeInteger(action.cost, 'Action cost', 'INVALID_ACTION')
  assertNonNegativeInteger(action.influence, 'Action influence', 'INVALID_ACTION')
}

function validateProposalForState(state: CampaignState, proposal: CampaignProposal): void {
  if (
    proposal.campaignId !== state.campaignId
    || proposal.candidateId !== state.candidateId
    || proposal.period !== state.period
    || proposal.phase !== state.phase
    || proposal.sequence !== state.actionSequence
  ) {
    throw new CampaignError('INVALID_BUDGET', 'The campaign proposal belongs to another campaign period.')
  }
  const expectedProposalId = `${state.campaignId}:period-${state.period}:proposal-${state.actionSequence}`
  if (proposal.proposalId !== expectedProposalId) {
    throw new CampaignError('INVALID_BUDGET', 'The campaign proposal id does not match the current action sequence.')
  }
  validateAction({
    actionId: proposal.actionId,
    kind: proposal.kind,
    cost: proposal.cost,
    influence: proposal.influence,
    requiredPhase: proposal.phase,
  })
  validateBudget(proposal.budgetBefore)
  validateBudget(proposal.budgetAfter)
  if (
    proposal.budgetAfter.available !== state.budget.available
    || proposal.budgetAfter.spent !== state.budget.spent
    || proposal.budgetAfter.reserved !== state.budget.reserved
    || proposal.budgetBefore.available - proposal.cost !== proposal.budgetAfter.available
    || proposal.budgetBefore.spent !== proposal.budgetAfter.spent
    || proposal.budgetBefore.reserved + proposal.cost !== proposal.budgetAfter.reserved
  ) {
    throw new CampaignError('INVALID_BUDGET', 'The campaign proposal has an invalid reservation.')
  }
  fixedPointUnits(proposal.cost)
}

function validateResolvedOutcome(outcome: ResolvedElectionOutcomeInput): void {
  if (!['player', 'opponent', 'coalition'].includes(outcome.winner)) {
    throw new CampaignError('INVALID_ELECTION_OUTCOME', `Unsupported election winner ${String(outcome.winner)}.`)
  }
  assertNonNegativeInteger(outcome.seats, 'Election seats', 'INVALID_ELECTION_OUTCOME')
  if (outcome.candidate !== undefined) validateCareer(outcome.candidate)
}

function validateCareer(career: CandidateCareerState): void {
  assertNonEmpty(String(career.candidateId), 'Candidate id', 'INVALID_CAREER')
  if (career.office.trim().length === 0) {
    throw new CampaignError('UNAVAILABLE_DATA', 'Candidate office data is unavailable; no office was inferred.')
  }
  if (career.status !== 'active' && career.status !== 'retired') {
    throw new CampaignError('INVALID_CAREER', `Unsupported candidate career status ${String(career.status)}.`)
  }
  influencePoints(career.reputation)
  assertNonNegativeInteger(career.termsServed, 'Terms served', 'INVALID_CAREER')
  if (career.lastElectionPeriod !== undefined) {
    assertPositiveInteger(career.lastElectionPeriod, 'Last election period', 'INVALID_CAREER')
  }
}

function normalizeBudget(input: ResourceBudget | { readonly available: number; readonly spent?: number; readonly reserved?: number }): ResourceBudget {
  const source = input as { readonly available: number; readonly spent?: number; readonly reserved?: number }
  return createBudget(source.available, source.spent ?? 0, source.reserved ?? 0)
}

function validateBudget(budget: ResourceBudget): void {
  assertUnits(budget.available, 'Available budget', 'INVALID_BUDGET')
  assertUnits(budget.spent, 'Spent budget', 'INVALID_BUDGET')
  assertUnits(budget.reserved, 'Reserved budget', 'INVALID_BUDGET')
  const total = budget.available + budget.spent + budget.reserved
  if (!Number.isSafeInteger(total)) {
    throw new CampaignError('INVALID_BUDGET', 'Budget total exceeds safe fixed-point range.')
  }
}

function assertUnits(value: number, label: string, code: CampaignErrorCode = 'INVALID_ACTION'): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_SAFE) {
    throw new CampaignError(code, `${label} must be a non-negative safe integer fixed-point unit.`)
  }
}

function assertPositiveInteger(value: number, label: string, code: CampaignErrorCode): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > MAX_SAFE) {
    throw new CampaignError(code, `${label} must be a positive safe integer.`)
  }
}

function assertNonNegativeInteger(value: number, label: string, code: CampaignErrorCode): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_SAFE) {
    throw new CampaignError(code, `${label} must be a non-negative safe integer.`)
  }
}

function assertNonEmpty(value: string, label: string, code: CampaignErrorCode): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new CampaignError(code, `${label} must not be empty.`)
  }
}
