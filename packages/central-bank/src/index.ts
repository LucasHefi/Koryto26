/**
 * Pure deterministic model of an independent Czech National Bank-like institution.
 *
 * The package deliberately has no clocks, randomness, DOM, network, or root/shared
 * package imports. Rates and forecast values are fixed-point basis points (integer
 * hundredths of a percentage point) and all historical rules carry provenance.
 */

export const CENTRAL_BANK_SCHEMA_VERSION = 1 as const
export const MIN_BASIS_POINTS = -100_000
export const MAX_BASIS_POINTS = 100_000

export type IsoDate = string
export type BasisPoints = number & { readonly __unit: 'central-bank-basis-points' }
export type ProvenanceKind = 'official' | 'primary' | 'archive' | 'secondary' | 'generated-test'

export interface Provenance {
  readonly sourceId: string
  readonly kind: ProvenanceKind
  readonly locator: string
  readonly citation: string
}

export interface MandateInterval {
  readonly start: IsoDate
  /** Exclusive end boundary; omitted means the mandate is ongoing. */
  readonly end?: IsoDate
}

export interface BoardMandate {
  readonly mandateId: string
  readonly memberId: string
  readonly role: 'governor' | 'vice-governor' | 'board-member'
  readonly interval: MandateInterval
  readonly provenanceId: string
}

/** A time-scoped institutional rule retained with the historical source that supports it. */
export interface HistoricalRule {
  readonly ruleId: string
  readonly validFrom: IsoDate
  readonly validTo?: IsoDate
  readonly description: string
  readonly provenanceId: string
}

export interface MeetingSchedule {
  readonly dates: readonly IsoDate[]
}

export interface CentralBankConfig {
  readonly centralBankId: string
  readonly currentRateBps: number
  readonly provenance: readonly Provenance[]
  readonly boardMandates: readonly BoardMandate[]
  readonly historicalRules?: readonly HistoricalRule[]
  readonly meetingSchedule: MeetingSchedule
}

export interface CentralBank {
  readonly schemaVersion: typeof CENTRAL_BANK_SCHEMA_VERSION
  readonly centralBankId: string
  readonly currentRateBps: BasisPoints
  readonly provenance: readonly Provenance[]
  readonly boardMandates: readonly BoardMandate[]
  readonly historicalRules: readonly HistoricalRule[]
  readonly meetingSchedule: MeetingSchedule
}

export interface ForecastInput {
  readonly forecastId: string
  readonly meetingDate: IsoDate
  readonly inflationBps: BasisPoints
  readonly outputGapBps: BasisPoints
  readonly gdpGrowthBps: BasisPoints
  readonly provenanceId: string
}

export interface ForecastInputData {
  readonly forecastId: string
  readonly meetingDate: IsoDate
  readonly inflationBps: number
  readonly outputGapBps: number
  readonly gdpGrowthBps: number
  readonly provenanceId: string
}

export interface RateProposal {
  readonly proposalId: string
  readonly meetingDate: IsoDate
  readonly proposerId: string
  readonly proposedRateBps: BasisPoints
  readonly forecast: ForecastInput
  readonly votes: readonly Vote[]
}

export interface RateProposalData {
  readonly proposalId: string
  readonly meetingDate: IsoDate
  readonly proposerId: string
  readonly proposedRateBps: number
  readonly forecast: ForecastInput
}

export type VoteChoice = 'yes' | 'no' | 'abstain'

export interface Vote {
  readonly memberId: string
  readonly choice: VoteChoice
}

export interface DecisionApproved {
  readonly proposalId: string
  readonly meetingDate: string
  readonly outcome: 'approved'
  readonly rateBps: BasisPoints
  readonly yes: number
  readonly no: number
  readonly abstain: number
}

export interface DecisionRejected {
  readonly proposalId: string
  readonly meetingDate: string
  readonly outcome: 'rejected'
  readonly reason: 'tie' | 'insufficient-yes-votes' | 'incomplete-vote'
  readonly yes: number
  readonly no: number
  readonly abstain: number
}

export type Decision = DecisionApproved | DecisionRejected

export interface AppliedDecision {
  readonly centralBankId: string
  readonly currentRateBps: BasisPoints
  readonly decision: Decision
}

export interface Communication {
  readonly kind: 'communication'
  readonly author: 'central-bank' | 'prime-minister' | 'government'
  readonly meetingDate: IsoDate
  readonly message: string
}

export interface CommunicationInput {
  readonly author: Communication['author']
  readonly meetingDate: IsoDate
  readonly message: string
}

export interface PoliticalPressure {
  readonly kind: 'political-pressure'
  readonly actor: 'prime-minister' | 'government' | 'parliament'
  readonly meetingDate: IsoDate
  readonly intensityBps: BasisPoints
  readonly message: string
  readonly rateChanged: false
}

export interface PoliticalPressureInput {
  readonly actor: PoliticalPressure['actor']
  readonly meetingDate: IsoDate
  readonly intensityBps: number
  readonly message: string
}

export class CentralBankValidationError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(`${code}: ${message}`)
    this.name = 'CentralBankValidationError'
    this.code = code
  }
}

function assertPlainRecord(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CentralBankValidationError('INVALID_RECORD', `${label} must be a plain object.`)
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new CentralBankValidationError('INVALID_RECORD', `${label} must be a plain object.`)
  }
}

function rejectUnknownFields(value: unknown, allowed: readonly string[], label: string): void {
  assertPlainRecord(value, label)
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new CentralBankValidationError('UNKNOWN_FIELD', `Unknown ${label} field ${key}.`)
    }
  }
}

export function createCentralBank(config: CentralBankConfig): CentralBank {
  rejectUnknownFields(config, ['centralBankId', 'currentRateBps', 'provenance', 'boardMandates', 'historicalRules', 'meetingSchedule'], 'central bank')
  const provenance = copyAndValidateProvenance(config.provenance)
  const provenanceIds = new Set(provenance.map((source) => source.sourceId))
  const mandates = [...config.boardMandates].map((mandate) => validateMandate(mandate, provenanceIds))
  const historicalRules = (config.historicalRules ?? []).map((rule) => validateHistoricalRule(rule, provenanceIds)).sort(compareRules)
  const meetingSchedule = copyAndValidateSchedule(config.meetingSchedule)
  const currentRateBps = boundedBasisPoints(config.currentRateBps)
  requireText(config.centralBankId, 'centralBankId')
  return Object.freeze({
    schemaVersion: CENTRAL_BANK_SCHEMA_VERSION,
    centralBankId: config.centralBankId,
    currentRateBps,
    provenance: Object.freeze(provenance),
    boardMandates: Object.freeze(mandates),
    historicalRules: Object.freeze(historicalRules),
    meetingSchedule,
  })
}

export function createMeetingSchedule(dates: readonly IsoDate[]): MeetingSchedule {
  const copied = [...dates].sort(compareText)
  let previous: IsoDate | undefined
  for (const date of copied) {
    assertIsoDate(date)
    if (previous !== undefined && date === previous) {
      throw new CentralBankValidationError('INVALID_MEETING_SCHEDULE', 'Meeting dates must be strictly increasing.')
    }
    previous = date
  }
  return Object.freeze({ dates: Object.freeze(copied) })
}

export function listMeetings(schedule: MeetingSchedule, from: IsoDate, to: IsoDate): readonly IsoDate[] {
  assertIsoDate(from)
  assertIsoDate(to)
  if (from > to) throw new CentralBankValidationError('INVALID_INTERVAL', 'Meeting range starts after it ends.')
  return schedule.dates.filter((date) => date >= from && date <= to)
}

export function isMeetingDate(schedule: MeetingSchedule, date: IsoDate): boolean {
  assertIsoDate(date)
  return schedule.dates.some((candidate) => candidate === date)
}

export function nextMeeting(schedule: MeetingSchedule, after: IsoDate): IsoDate | null {
  assertIsoDate(after)
  return schedule.dates.find((date) => date > after) ?? null
}

export function getActiveBoardMembers(bank: CentralBank, date: IsoDate): readonly BoardMandate[] {
  assertIsoDate(date)
  return bank.boardMandates
    .filter((mandate) => mandate.interval.start <= date && (mandate.interval.end === undefined || date < mandate.interval.end))
    .sort(compareMandates)
}

export function getActiveHistoricalRules(bank: CentralBank, date: IsoDate): readonly HistoricalRule[] {
  assertIsoDate(date)
  return bank.historicalRules
    .filter((rule) => rule.validFrom <= date && (rule.validTo === undefined || date < rule.validTo))
    .sort(compareRules)
}

export function createForecastInput(data: ForecastInputData): ForecastInput {
  rejectUnknownFields(data, ['forecastId', 'meetingDate', 'inflationBps', 'outputGapBps', 'gdpGrowthBps', 'provenanceId'], 'forecast')
  requireText(data.forecastId, 'forecastId')
  assertIsoDate(data.meetingDate)
  requireText(data.provenanceId, 'provenanceId')
  return Object.freeze({
    forecastId: data.forecastId,
    meetingDate: data.meetingDate,
    inflationBps: boundedBasisPoints(data.inflationBps),
    outputGapBps: boundedBasisPoints(data.outputGapBps),
    gdpGrowthBps: boundedBasisPoints(data.gdpGrowthBps),
    provenanceId: data.provenanceId,
  })
}

function validateForecast(forecast: ForecastInput): void {
  rejectUnknownFields(forecast, ['forecastId', 'meetingDate', 'inflationBps', 'outputGapBps', 'gdpGrowthBps', 'provenanceId'], 'forecast')
  requireText(forecast.forecastId, 'forecastId')
  assertIsoDate(forecast.meetingDate)
  requireText(forecast.provenanceId, 'forecast.provenanceId')
  boundedBasisPoints(forecast.inflationBps)
  boundedBasisPoints(forecast.outputGapBps)
  boundedBasisPoints(forecast.gdpGrowthBps)
}

export function createRateProposal(bank: CentralBank, data: RateProposalData): RateProposal {
  rejectUnknownFields(data, ['proposalId', 'meetingDate', 'proposerId', 'proposedRateBps', 'forecast'], 'rate proposal')
  requireText(data.proposalId, 'proposalId')
  assertIsoDate(data.meetingDate)
  if (!isMeetingDate(bank.meetingSchedule, data.meetingDate)) {
    throw new CentralBankValidationError('MEETING_NOT_SCHEDULED', `${data.meetingDate} is not a scheduled meeting.`)
  }
  const active = getActiveBoardMembers(bank, data.meetingDate)
  if (!active.some((member) => member.memberId === data.proposerId)) {
    throw new CentralBankValidationError('INACTIVE_BOARD_MEMBER', 'Only an active board member may propose a rate.')
  }
  validateForecast(data.forecast)
  if (data.forecast.meetingDate !== data.meetingDate) {
    throw new CentralBankValidationError('FORECAST_DATE_MISMATCH', 'Forecast meeting date must match proposal meeting date.')
  }
  if (!bank.provenance.some((source) => source.sourceId === data.forecast.provenanceId)) {
    throw new CentralBankValidationError('MISSING_PROVENANCE', 'Forecast provenance must resolve in the bank configuration.')
  }
  const forecast = Object.freeze({ ...data.forecast })
  return Object.freeze({
    proposalId: data.proposalId,
    meetingDate: data.meetingDate,
    proposerId: data.proposerId,
    proposedRateBps: boundedBasisPoints(data.proposedRateBps),
    forecast,
    votes: Object.freeze([]),
  })
}

export function castVote(bank: CentralBank, proposal: RateProposal, vote: Vote): RateProposal {
  rejectUnknownFields(vote, ['memberId', 'choice'], 'vote')
  const active = getActiveBoardMembers(bank, proposal.meetingDate)
  if (!active.some((member) => member.memberId === vote.memberId)) {
    throw new CentralBankValidationError('INACTIVE_BOARD_MEMBER', 'Only an active board member may vote.')
  }
  if (vote.choice !== 'yes' && vote.choice !== 'no' && vote.choice !== 'abstain') {
    throw new CentralBankValidationError('INVALID_VOTE', 'Vote choice is invalid.')
  }
  if (proposal.votes.some((existing) => existing.memberId === vote.memberId)) {
    throw new CentralBankValidationError('DUPLICATE_VOTE', 'A board member may vote only once.')
  }
  return Object.freeze({ ...proposal, votes: Object.freeze([...proposal.votes, { ...vote }].sort(compareVotes)) })
}

export function decideProposal(bank: CentralBank, proposal: RateProposal): Decision {
  const active = getActiveBoardMembers(bank, proposal.meetingDate)
  const activeIds = new Set(active.map((member) => member.memberId))
  const votes = proposal.votes.filter((vote) => activeIds.has(vote.memberId))
  const yes = votes.filter((vote) => vote.choice === 'yes').length
  const no = votes.filter((vote) => vote.choice === 'no').length
  const abstain = votes.filter((vote) => vote.choice === 'abstain').length
  const base = { proposalId: proposal.proposalId, meetingDate: proposal.meetingDate, yes, no, abstain }
  if (votes.length < active.length) return Object.freeze({ ...base, outcome: 'rejected', reason: 'incomplete-vote' })
  if (yes === no) return Object.freeze({ ...base, outcome: 'rejected', reason: 'tie' })
  if (yes < no) return Object.freeze({ ...base, outcome: 'rejected', reason: 'insufficient-yes-votes' })
  return Object.freeze({ ...base, outcome: 'approved', rateBps: proposal.proposedRateBps })
}

export function applyDecision(bank: CentralBank, decision: Decision): AppliedDecision {
  return Object.freeze({
    centralBankId: bank.centralBankId,
    currentRateBps: decision.outcome === 'approved' ? decision.rateBps : bank.currentRateBps,
    decision,
  })
}

export function publishCommunication(bank: CentralBank, input: CommunicationInput): Communication {
  void bank
  rejectUnknownFields(input, ['author', 'meetingDate', 'message'], 'communication')
  assertIsoDate(input.meetingDate)
  requireText(input.message, 'message')
  return Object.freeze({ ...input, kind: 'communication' })
}

export function recordPoliticalPressure(bank: CentralBank, input: PoliticalPressureInput): PoliticalPressure {
  void bank
  rejectUnknownFields(input, ['actor', 'meetingDate', 'intensityBps', 'message'], 'political pressure')
  assertIsoDate(input.meetingDate)
  requireText(input.message, 'message')
  return Object.freeze({
    ...input,
    intensityBps: boundedBasisPoints(input.intensityBps),
    kind: 'political-pressure',
    rateChanged: false,
  })
}

/** Deliberately no setter: political actors cannot mutate the policy rate. */
export function attemptPrimeMinisterDirectRateSet(_bank: CentralBank, _rateBps: number): never {
  throw new CentralBankValidationError('DIRECT_RATE_SETTER_FORBIDDEN', 'The prime minister cannot directly set the policy rate.')
}

export function isBasisPoints(value: unknown): value is BasisPoints {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= MIN_BASIS_POINTS && value <= MAX_BASIS_POINTS
}

function boundedBasisPoints(value: number): BasisPoints {
  if (!isBasisPoints(value)) {
    throw new CentralBankValidationError('INVALID_FIXED_POINT', `Value must be a bounded integer in [${MIN_BASIS_POINTS}, ${MAX_BASIS_POINTS}] basis points.`)
  }
  return value
}

function copyAndValidateProvenance(sources: readonly Provenance[]): Provenance[] {
  const seen = new Set<string>()
  return sources.map((source) => {
    rejectUnknownFields(source, ['sourceId', 'kind', 'locator', 'citation'], 'provenance')
    requireText(source.sourceId, 'provenance.sourceId')
    requireText(source.locator, 'provenance.locator')
    requireText(source.citation, 'provenance.citation')
    if (source.kind !== 'official' && source.kind !== 'primary' && source.kind !== 'archive' && source.kind !== 'secondary' && source.kind !== 'generated-test') {
      throw new CentralBankValidationError('INVALID_PROVENANCE', `Unsupported provenance kind ${source.kind}.`)
    }
    if (seen.has(source.sourceId)) throw new CentralBankValidationError('DUPLICATE_PROVENANCE', `Duplicate source ${source.sourceId}.`)
    seen.add(source.sourceId)
    return Object.freeze({ ...source })
  })
}

function validateMandate(mandate: BoardMandate, provenanceIds: ReadonlySet<string>): BoardMandate {
  rejectUnknownFields(mandate, ['mandateId', 'memberId', 'role', 'interval', 'provenanceId'], 'mandate')
  rejectUnknownFields(mandate.interval, ['start', 'end'], 'mandate interval')
  requireText(mandate.mandateId, 'mandateId')
  requireText(mandate.memberId, 'memberId')
  requireText(mandate.provenanceId, 'mandate.provenanceId')
  if (!provenanceIds.has(mandate.provenanceId)) throw new CentralBankValidationError('MISSING_PROVENANCE', `Unknown provenance ${mandate.provenanceId}.`)
  assertInterval(mandate.interval)
  return Object.freeze({ ...mandate, interval: Object.freeze({ ...mandate.interval }) })
}

function validateHistoricalRule(rule: HistoricalRule, provenanceIds: ReadonlySet<string>): HistoricalRule {
  rejectUnknownFields(rule, ['ruleId', 'validFrom', 'validTo', 'description', 'provenanceId'], 'historical rule')
  requireText(rule.ruleId, 'ruleId')
  requireText(rule.description, 'rule.description')
  requireText(rule.provenanceId, 'rule.provenanceId')
  if (!provenanceIds.has(rule.provenanceId)) throw new CentralBankValidationError('MISSING_PROVENANCE', `Unknown provenance ${rule.provenanceId}.`)
  const interval: MandateInterval = rule.validTo === undefined
    ? { start: rule.validFrom }
    : { start: rule.validFrom, end: rule.validTo }
  assertInterval(interval)
  return Object.freeze({ ...rule })
}

function copyAndValidateSchedule(schedule: MeetingSchedule): MeetingSchedule {
  return createMeetingSchedule(schedule.dates)
}

function assertInterval(interval: MandateInterval): void {
  assertIsoDate(interval.start)
  if (interval.end !== undefined) {
    assertIsoDate(interval.end)
    if (interval.end <= interval.start) throw new CentralBankValidationError('INVALID_INTERVAL', 'Mandate end must be after its start.')
  }
}

function assertIsoDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new CentralBankValidationError('INVALID_DATE', `Invalid ISO date ${value}.`)
  const [year, month, day] = value.split('-').map(Number)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  if (days === undefined || day < 1 || day > days) throw new CentralBankValidationError('INVALID_DATE', `Invalid calendar date ${value}.`)
}

function requireText(value: string, label: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) throw new CentralBankValidationError('INVALID_TEXT', `${label} must be non-empty.`)
}

function compareMandates(left: BoardMandate, right: BoardMandate): number {
  return compareText(left.memberId, right.memberId) || compareText(left.mandateId, right.mandateId)
}

function compareVotes(left: Vote, right: Vote): number {
  return compareText(left.memberId, right.memberId)
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function compareRules(left: HistoricalRule, right: HistoricalRule): number {
  return compareText(left.validFrom, right.validFrom) || compareText(left.ruleId, right.ruleId)
}
