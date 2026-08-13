/**
 * Pure parliamentary vote counting and temporal election rules.
 *
 * This package contains mechanics only. It does not assert that a rule or
 * result is historically true. A historical rule must carry provenance at the
 * boundary; generated fixtures should identify themselves as simulation data.
 */

export type DateOnly = string
export type ChamberId = string
export type MemberId = string
export type CandidateId = string

export interface Chamber {
  readonly chamberId: ChamberId
  readonly name: string
  readonly seats: number
  readonly members: readonly MemberId[]
}

export interface Parliament {
  readonly parliamentId: string
  readonly chambers: readonly Chamber[]
}

export type VoteChoice = 'yes' | 'no' | 'abstain'

export interface Vote {
  readonly memberId: MemberId
  readonly chamberId: ChamberId
  readonly choice: VoteChoice
}

export type MajorityMode =
  | { readonly kind: 'ordinary' }
  | { readonly kind: 'absolute-seats' }
  | { readonly kind: 'supermajority'; readonly numerator: number; readonly denominator: number }

export type MajorityModeInput = MajorityMode | MajorityMode['kind']

export type QuorumRule =
  | { readonly kind: 'present'; readonly minimum: number }
  | { readonly kind: 'votes-cast'; readonly minimum: number }
  | { readonly kind: 'percentage'; readonly minimum: number }

export type VoteProcedure = 'ordinary' | 'budget'

export interface VoteTally {
  readonly yes: number
  readonly no: number
  readonly abstain: number
  readonly absent: number
  readonly present: number
}

export interface VoteCountInput {
  readonly chamber: Chamber
  readonly votes: readonly Vote[]
  readonly majority?: MajorityModeInput
  readonly quorum?: QuorumRule
  readonly procedure?: VoteProcedure
}

export interface VoteCountResult {
  readonly chamberId: ChamberId
  readonly procedure: VoteProcedure
  readonly majority: MajorityMode
  readonly quorum: QuorumRule
  readonly tally: VoteTally
  readonly votesCast: number
  readonly quorumMet: boolean
  readonly quorumRequired: number
  readonly requiredYes: number
  readonly passed: boolean
  readonly reason: 'passed' | 'quorum-not-met' | 'insufficient-yes'
}

export interface ParliamentVoteInput {
  readonly parliament: Parliament
  readonly votes: readonly Vote[]
  readonly chambers?: readonly ChamberId[]
  readonly majority?: MajorityModeInput
  readonly quorum?: QuorumRule
  readonly procedure?: VoteProcedure
}

export interface ParliamentVoteResult {
  readonly parliamentId: string
  readonly chambers: readonly VoteCountResult[]
  readonly passed: boolean
  readonly reason: 'passed' | 'chamber-not-passed'
}

export interface RuleProvenance {
  readonly sourceId: string
  readonly label: string
  readonly locator: string
}

export type ElectionAllocation = 'largest-remainder' | 'd-hondt'
export type ElectionAllocationMode = ElectionAllocation | { readonly kind: ElectionAllocation }

export interface ElectionRule {
  readonly ruleId: string
  readonly validFrom: DateOnly
  readonly validTo?: DateOnly
  readonly seatsToAllocate: number
  readonly allocation?: ElectionAllocationMode
  readonly voteThreshold?: number
  readonly majority?: MajorityModeInput
  readonly quorum?: QuorumRule
  /** Historical rules must provide source references; simulation rules may omit them. */
  readonly status?: 'historical' | 'simulation'
  readonly provenance?: readonly RuleProvenance[]
}

export interface ElectionCandidate {
  readonly candidateId: CandidateId
  readonly label: string
  readonly votes: number
}

export interface ElectionCandidateResult {
  readonly candidateId: CandidateId
  readonly label: string
  readonly votes: number
  readonly seats: number
  readonly eligible: boolean
}

export interface ElectionRng {
  /** Return an integer in [0, maxExclusive). */
  readonly nextInt: (maxExclusive: number) => number
}

export interface ElectionEvent {
  readonly type: 'seat-tie-break'
  readonly index: number
  readonly candidateIds: readonly CandidateId[]
  readonly selectedCandidateId: CandidateId
}

export interface ElectionInput {
  readonly electionId: string
  readonly date: DateOnly
  readonly rule: ElectionRule | readonly ElectionRule[]
  readonly candidates: readonly ElectionCandidate[]
  readonly rng: ElectionRng
}

export interface ElectionResult {
  readonly electionId: string
  readonly date: DateOnly
  readonly ruleId: string
  readonly results: readonly ElectionCandidateResult[]
  readonly totalVotes: number
  readonly totalSeats: number
  readonly seatsAllocated: number
  readonly events: readonly ElectionEvent[]
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

export function isIsoDate(value: unknown): value is DateOnly {
  if (typeof value !== 'string') return false
  const match = ISO_DATE.exec(value)
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1) return false
  return day <= daysInMonth(year, month)
}

export function countVotes(input: VoteCountInput): VoteCountResult {
  validateChamber(input.chamber)
  const majority = normalizeMajority(input.majority ?? 'ordinary')
  const quorum = input.quorum ?? { kind: 'present', minimum: 0 }
  validateQuorum(quorum)
  const procedure = input.procedure ?? 'ordinary'
  const memberSet = new Set(input.chamber.members)
  const seen = new Set<MemberId>()
  let yes = 0
  let no = 0
  let abstain = 0

  for (const vote of input.votes) {
    if (vote.chamberId !== input.chamber.chamberId) {
      throw new Error(`Vote ${vote.memberId} belongs to chamber ${vote.chamberId}, not ${input.chamber.chamberId}.`)
    }
    if (vote.choice !== 'yes' && vote.choice !== 'no' && vote.choice !== 'abstain') {
      throw new Error(`Vote ${vote.memberId} has an unsupported choice.`)
    }
    if (!memberSet.has(vote.memberId)) {
      throw new Error(`Unknown member ${vote.memberId} in chamber ${input.chamber.chamberId}.`)
    }
    if (seen.has(vote.memberId)) throw new Error(`Member ${vote.memberId} voted more than once.`)
    seen.add(vote.memberId)
    if (vote.choice === 'yes') yes += 1
    else if (vote.choice === 'no') no += 1
    else abstain += 1
  }

  const present = seen.size
  const votesCast = yes + no
  const tally: VoteTally = {
    yes,
    no,
    abstain,
    absent: input.chamber.seats - present,
    present,
  }
  const quorumRequired = quorumMinimum(quorum, input.chamber.seats)
  const quorumValue = quorumValueFor(quorum, present, votesCast)
  const quorumMet = quorumValue >= quorumRequired
  const requiredYes = requiredYesVotes(majority, input.chamber.seats, votesCast)
  const passed = quorumMet && yes >= requiredYes

  return {
    chamberId: input.chamber.chamberId,
    procedure,
    majority,
    quorum,
    tally,
    votesCast,
    quorumMet,
    quorumRequired,
    requiredYes,
    passed,
    reason: !quorumMet ? 'quorum-not-met' : passed ? 'passed' : 'insufficient-yes',
  }
}

export function countParliamentVote(input: ParliamentVoteInput): ParliamentVoteResult {
  validateParliament(input.parliament)
  const selectedIds = input.chambers ?? input.parliament.chambers.map((chamber) => chamber.chamberId)
  const selected = selectedIds.map((id) => {
    const chamber = input.parliament.chambers.find((candidate) => candidate.chamberId === id)
    if (chamber === undefined) throw new Error(`Unknown chamber ${id}.`)
    return chamber
  })
  if (new Set(selectedIds).size !== selectedIds.length) throw new Error('A chamber may only be counted once.')
  const counted = selected.map((chamber) => countVotes({
    chamber,
    votes: input.votes.filter((vote) => vote.chamberId === chamber.chamberId),
    majority: input.majority ?? 'ordinary',
    quorum: input.quorum ?? { kind: 'present', minimum: 0 },
    procedure: input.procedure ?? 'ordinary',
  }))
  const passed = counted.every((result) => result.passed)
  return {
    parliamentId: input.parliament.parliamentId,
    chambers: counted,
    passed,
    reason: passed ? 'passed' : 'chamber-not-passed',
  }
}

export function resolveElectionRule(
  date: DateOnly,
  rules: readonly ElectionRule[],
): ElectionRule {
  assertDate(date, 'Election date')
  if (rules.length === 0) throw new Error('At least one election rule is required.')
  for (const rule of rules) validateElectionRule(rule)
  const applicable = rules.filter((rule) => date >= rule.validFrom && (rule.validTo === undefined || date <= rule.validTo))
  if (applicable.length === 0) throw new Error(`No election rule applies on ${date}.`)
  applicable.sort((left, right) => left.validFrom < right.validFrom ? 1 : left.validFrom > right.validFrom ? -1 : left.ruleId.localeCompare(right.ruleId))
  return applicable[0] as ElectionRule
}

export function runElection(input: ElectionInput): ElectionResult {
  assertNonEmpty(input.electionId, 'Election id')
  assertDate(input.date, 'Election date')
  const rules = Array.isArray(input.rule) ? input.rule : [input.rule]
  const rule = resolveElectionRule(input.date, rules)
  validateCandidates(input.candidates)
  if (typeof input.rng?.nextInt !== 'function') throw new Error('Election RNG must provide nextInt(maxExclusive).')

  const totalVotes = input.candidates.reduce((sum, candidate) => sum + candidate.votes, 0)
  const threshold = rule.voteThreshold ?? 0
  const eligible = input.candidates.map((candidate) => ({
    candidate,
    eligible: totalVotes === 0 ? false : candidate.votes / totalVotes >= threshold,
  }))
  const eligibleVotes = eligible.filter((entry) => entry.eligible)
  const allocation = normalizeAllocation(rule.allocation ?? 'largest-remainder')
  const seats = new Map<CandidateId, number>(input.candidates.map((candidate) => [candidate.candidateId, 0]))
  const events: ElectionEvent[] = []
  if (eligibleVotes.length > 0 && rule.seatsToAllocate > 0) {
    if (allocation === 'largest-remainder') {
      allocateLargestRemainder(eligibleVotes, rule.seatsToAllocate, seats, events, input.rng)
    } else {
      allocateDHondt(eligibleVotes, rule.seatsToAllocate, seats, events, input.rng)
    }
  }

  const results = eligible.map(({ candidate, eligible: isEligible }) => ({
    candidateId: candidate.candidateId,
    label: candidate.label,
    votes: candidate.votes,
    seats: seats.get(candidate.candidateId) ?? 0,
    eligible: isEligible,
  }))
  const seatsAllocated = results.reduce((sum, result) => sum + result.seats, 0)
  return {
    electionId: input.electionId,
    date: input.date,
    ruleId: rule.ruleId,
    results,
    totalVotes,
    totalSeats: rule.seatsToAllocate,
    seatsAllocated,
    events,
  }
}

function allocateLargestRemainder(
  entries: readonly { readonly candidate: ElectionCandidate; readonly eligible: boolean }[],
  seatsToAllocate: number,
  seats: Map<CandidateId, number>,
  events: ElectionEvent[],
  rng: ElectionRng,
): void {
  const total = entries.reduce((sum, entry) => sum + entry.candidate.votes, 0)
  const remainders = new Map<CandidateId, number>()
  let allocated = 0
  for (const entry of entries) {
    const scaled = entry.candidate.votes * seatsToAllocate
    const base = Math.floor(scaled / total)
    seats.set(entry.candidate.candidateId, base)
    allocated += base
    remainders.set(entry.candidate.candidateId, scaled % total)
  }

  for (let index = 0; index < seatsToAllocate - allocated; index += 1) {
    const unassigned = entries.filter((entry) => (remainders.get(entry.candidate.candidateId) ?? -1) >= 0)
    const maxRemainder = Math.max(...unassigned.map((entry) => remainders.get(entry.candidate.candidateId) as number))
    const tied = unassigned.filter((entry) => remainders.get(entry.candidate.candidateId) === maxRemainder)
    const selected = selectTie(tied.map((entry) => entry.candidate), rng, events, index)
    seats.set(selected.candidateId, (seats.get(selected.candidateId) ?? 0) + 1)
    remainders.delete(selected.candidateId)
  }
}

function allocateDHondt(
  entries: readonly { readonly candidate: ElectionCandidate; readonly eligible: boolean }[],
  seatsToAllocate: number,
  seats: Map<CandidateId, number>,
  events: ElectionEvent[],
  rng: ElectionRng,
): void {
  for (let index = 0; index < seatsToAllocate; index += 1) {
    const quotients = entries.map((entry) => ({
      candidate: entry.candidate,
      quotient: entry.candidate.votes / ((seats.get(entry.candidate.candidateId) ?? 0) + 1),
    }))
    const highest = Math.max(...quotients.map((entry) => entry.quotient))
    const tied = quotients.filter((entry) => entry.quotient === highest).map((entry) => entry.candidate)
    const selected = selectTie(tied, rng, events, index)
    seats.set(selected.candidateId, (seats.get(selected.candidateId) ?? 0) + 1)
  }
}

function selectTie(
  candidates: readonly ElectionCandidate[],
  rng: ElectionRng,
  events: ElectionEvent[],
  index: number,
): ElectionCandidate {
  if (candidates.length === 0) throw new Error('Cannot allocate a seat without an eligible candidate.')
  if (candidates.length === 1) return candidates[0] as ElectionCandidate
  const choice = rng.nextInt(candidates.length)
  if (!Number.isSafeInteger(choice) || choice < 0 || choice >= candidates.length) {
    throw new Error('Election RNG returned an invalid tie-break index.')
  }
  const selected = candidates[choice] as ElectionCandidate
  events.push({
    type: 'seat-tie-break',
    index,
    candidateIds: candidates.map((candidate) => candidate.candidateId),
    selectedCandidateId: selected.candidateId,
  })
  return selected
}

function normalizeMajority(input: MajorityModeInput): MajorityMode {
  if (typeof input !== 'string') {
    validateMajority(input)
    return input
  }
  if (input === 'ordinary') return { kind: 'ordinary' }
  if (input === 'absolute-seats') return { kind: 'absolute-seats' }
  throw new Error(`Unsupported majority mode: ${input}`)
}

function requiredYesVotes(majority: MajorityMode, seats: number, votesCast: number): number {
  switch (majority.kind) {
    case 'ordinary':
      return Math.floor(votesCast / 2) + 1
    case 'absolute-seats':
      return Math.floor(seats / 2) + 1
    case 'supermajority':
      return Math.ceil((seats * majority.numerator) / majority.denominator)
  }
}

function normalizeAllocation(allocation: ElectionAllocationMode): ElectionAllocation {
  return typeof allocation === 'string' ? allocation : allocation.kind
}

function quorumMinimum(quorum: QuorumRule, seats: number): number {
  if (quorum.kind === 'percentage') return Math.ceil(seats * quorum.minimum)
  return quorum.minimum
}

function quorumValueFor(quorum: QuorumRule, present: number, votesCast: number): number {
  if (quorum.kind === 'present') return present
  if (quorum.kind === 'votes-cast') return votesCast
  return present
}

function validateChamber(chamber: Chamber): void {
  assertNonEmpty(chamber.chamberId, 'Chamber id')
  assertNonEmpty(chamber.name, 'Chamber name')
  assertPositiveInteger(chamber.seats, 'Chamber seats')
  if (new Set(chamber.members).size !== chamber.members.length) throw new Error(`Chamber ${chamber.chamberId} has duplicate members.`)
  if (chamber.members.length > chamber.seats) throw new Error(`Chamber ${chamber.chamberId} has more members than seats.`)
}

function validateParliament(parliament: Parliament): void {
  assertNonEmpty(parliament.parliamentId, 'Parliament id')
  if (parliament.chambers.length === 0) throw new Error('Parliament must contain at least one chamber.')
  if (new Set(parliament.chambers.map((chamber) => chamber.chamberId)).size !== parliament.chambers.length) throw new Error('Parliament has duplicate chambers.')
  for (const chamber of parliament.chambers) validateChamber(chamber)
}

function validateMajority(majority: MajorityMode): void {
  if (majority.kind === 'supermajority') {
    if (!Number.isSafeInteger(majority.numerator) || !Number.isSafeInteger(majority.denominator) || majority.numerator <= 0 || majority.denominator <= 0 || majority.numerator > majority.denominator) {
      throw new Error('Supermajority numerator and denominator must be positive and numerator must not exceed denominator.')
    }
  }
}

function validateQuorum(quorum: QuorumRule): void {
  if (quorum.kind === 'percentage') {
    if (!Number.isFinite(quorum.minimum) || quorum.minimum < 0 || quorum.minimum > 1) {
      throw new Error('Percentage quorum must be between 0 and 1.')
    }
    return
  }
  if (!Number.isSafeInteger(quorum.minimum) || quorum.minimum < 0) throw new Error('Quorum minimum must be a non-negative integer.')
}

function validateElectionRule(rule: ElectionRule): void {
  assertNonEmpty(rule.ruleId, 'Election rule id')
  assertDate(rule.validFrom, 'Election rule validFrom')
  if (rule.validTo !== undefined) {
    assertDate(rule.validTo, 'Election rule validTo')
    if (rule.validTo < rule.validFrom) throw new Error(`Election rule ${rule.ruleId} ends before it starts.`)
  }
  assertPositiveInteger(rule.seatsToAllocate, 'Election rule seatsToAllocate')
  if (rule.voteThreshold !== undefined && (!Number.isFinite(rule.voteThreshold) || rule.voteThreshold < 0 || rule.voteThreshold > 1)) throw new Error('Election vote threshold must be between 0 and 1.')
  if (rule.majority !== undefined) normalizeMajority(rule.majority)
  if (rule.quorum !== undefined) validateQuorum(rule.quorum)
  if (rule.status === 'historical') {
    if (!rule.provenance || rule.provenance.length === 0) throw new Error(`Historical election rule ${rule.ruleId} requires provenance.`)
    for (const source of rule.provenance) {
      assertNonEmpty(source.sourceId, 'Election rule provenance sourceId')
      assertNonEmpty(source.label, 'Election rule provenance label')
      assertNonEmpty(source.locator, 'Election rule provenance locator')
    }
  }
}

function validateCandidates(candidates: readonly ElectionCandidate[]): void {
  if (candidates.length === 0) throw new Error('At least one election candidate is required.')
  const ids = new Set<string>()
  for (const candidate of candidates) {
    assertNonEmpty(candidate.candidateId, 'Candidate id')
    assertNonEmpty(candidate.label, 'Candidate label')
    if (ids.has(candidate.candidateId)) throw new Error(`Duplicate candidate ${candidate.candidateId}.`)
    ids.add(candidate.candidateId)
    if (!Number.isSafeInteger(candidate.votes) || candidate.votes < 0) throw new Error(`Candidate ${candidate.candidateId} votes must be a non-negative integer.`)
  }
}

function assertDate(value: unknown, label: string): asserts value is DateOnly {
  if (!isIsoDate(value)) throw new Error(`${label} must be a valid YYYY-MM-DD date.`)
}

function assertNonEmpty(value: string, label: string): void {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${label} must not be empty.`)
}

function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${label} must be a positive integer.`)
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
}
