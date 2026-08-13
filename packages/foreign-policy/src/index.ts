export const FIXED_POINT_MAX = 10_000 as const
export const FIXED_POINT_MIN = -10_000 as const

export type FixedPoint = number & { readonly __unit: 'foreign-policy-fixed-point' }
export type SimulationTick = number & { readonly __unit: 'foreign-policy-tick' }

export type ForeignPolicyErrorCode =
  | 'INVALID_STATE'
  | 'INVALID_ID'
  | 'INVALID_TICK'
  | 'INVALID_FIXED_POINT'
  | 'UNKNOWN_ACTOR'
  | 'UNKNOWN_COUNTRY'
  | 'UNKNOWN_TREATY'
  | 'UNKNOWN_OBLIGATION'
  | 'UNKNOWN_COALITION'
  | 'UNKNOWN_SANCTION'
  | 'DUPLICATE_ID'
  | 'DUPLICATE_VOTE'
  | 'INVALID_RELATION'
  | 'INVALID_TREATY'
  | 'INVALID_OBLIGATION'
  | 'OBLIGATION_PARTY_NOT_TREATY_PARTY'
  | 'OBLIGATION_ALREADY_FINAL'
  | 'INVALID_PROVENANCE'
  | 'MISSING_PROVENANCE'
  | 'INVALID_HISTORICAL_RECORD'
  | 'COALITION_VOTER_NOT_MEMBER'
  | 'COALITION_NOT_PASSED'
  | 'INSTITUTION_MISMATCH'
  | 'MEMBERSHIP_EXISTS'
  | 'INVALID_SANCTION'
  | 'SANCTION_ALREADY_EXISTS'
  | 'SANCTION_NOT_ACTIVE'
  | 'SANCTION_NOT_EXPIRED'
  | 'UNAVAILABLE_EXTERNAL_DATA'
  | 'UNSUPPORTED_EXTERNAL_DATA'

export interface ForeignPolicyError {
  readonly code: ForeignPolicyErrorCode
  readonly message: string
  readonly path?: string
}

export type Result<T, E = ForeignPolicyError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E }

export type ActorKind = 'country' | 'organization' | 'institution' | 'person' | 'group'

export interface Actor {
  readonly actorId: string
  readonly kind: ActorKind
  readonly name: string
}

export type Institution = 'eu' | 'nato'

export interface InstitutionalMembership {
  readonly organizationId: string
  readonly institution: Institution
  readonly joinedAtTick: number
  readonly basis: 'observed' | 'simulated'
  readonly provenance?: readonly HistoricalProvenance[]
}

export interface Country {
  readonly countryId: string
  readonly actorId: string
  readonly name: string
  readonly memberships: readonly InstitutionalMembership[]
}

export type RelationState = 'hostile' | 'tense' | 'neutral' | 'cooperative' | 'friendly' | 'allied'

export interface ActorRelation {
  readonly relationId: string
  readonly fromActorId: string
  readonly toActorId: string
  readonly affinity: FixedPoint
  readonly trust: FixedPoint
  readonly state: RelationState
  readonly updatedAtTick: number
}

export interface HistoricalProvenance {
  readonly sourceId: string
  readonly sourceKind: 'official' | 'primary' | 'archive' | 'secondary' | 'generated-test'
  readonly locator: string
  readonly retrievedAtTick: number
  readonly label: string
  readonly checksum?: string
}

export interface HistoricalRule {
  readonly kind: 'historical-rule'
  readonly ruleId: string
  readonly description: string
  readonly provenance: readonly HistoricalProvenance[]
}

export interface ObservedHistoricalFact {
  readonly kind: 'observed-historical-fact'
  readonly factId: string
  readonly subjectId: string
  readonly predicate: string
  readonly value: string | number | boolean | null
  readonly observedAtTick: number
  readonly provenance: readonly HistoricalProvenance[]
}

export interface SimulatedOutcome {
  readonly kind: 'simulated-outcome'
  readonly outcomeId: string
  readonly description: string
  readonly tick: number
  readonly basis: 'simulated'
}

export type TreatyCategory = 'bilateral' | 'multilateral' | 'defence' | 'trade' | 'human-rights' | 'other'
export type TreatyStatus = 'proposed' | 'signed' | 'ratified' | 'suspended' | 'terminated'

export interface Treaty {
  readonly treatyId: string
  readonly name: string
  readonly category: TreatyCategory
  readonly partyIds: readonly string[]
  readonly status: TreatyStatus
  readonly signedAtTick?: number
  readonly effectiveAtTick?: number
  readonly terminatedAtTick?: number
  readonly basis: 'observed' | 'simulated'
  readonly provenance?: readonly HistoricalProvenance[]
  readonly metadata?: Readonly<Record<string, string | number | boolean | null>>
}

export type ObligationKind = 'consultation' | 'defence' | 'payment' | 'reporting' | 'sanctions' | 'other'
export type ObligationStatus = 'pending' | 'fulfilled' | 'breached' | 'waived'

export interface Obligation {
  readonly obligationId: string
  readonly treatyId: string
  readonly partyId: string
  readonly kind: ObligationKind
  readonly status: ObligationStatus
  readonly dueAtTick?: number
  readonly fulfilledAtTick?: number
  readonly metadata?: Readonly<Record<string, string | number | boolean | null>>
}

export type CoalitionPurpose = 'eu-accession' | 'nato-accession' | 'custom'
export type CoalitionVoteChoice = 'yes' | 'no' | 'abstain'
export type CoalitionVotingRule =
  | { readonly type: 'unanimity' }
  | { readonly type: 'simple-majority' }
  | { readonly type: 'qualified-majority'; readonly threshold: FixedPoint }

export interface CoalitionVote {
  readonly voterId: string
  readonly choice: CoalitionVoteChoice
  readonly tick: number
}

export interface Coalition {
  readonly coalitionId: string
  readonly name: string
  readonly purpose: CoalitionPurpose
  readonly subjectId: string
  readonly memberIds: readonly string[]
  readonly votingRule: CoalitionVotingRule
  readonly votes: readonly CoalitionVote[]
}

export type CoalitionInput = Omit<Coalition, 'votes'> & {
  readonly votes?: readonly CoalitionVote[]
}

export type SanctionStatus = 'active' | 'expired' | 'lifted'

export interface Sanction {
  readonly sanctionId: string
  readonly issuerId: string
  readonly targetId: string
  readonly regime: string
  readonly issuedAtTick: number
  readonly expiresAtTick?: number
  readonly status: SanctionStatus
  readonly severity: FixedPoint
  readonly targetReputationDelta: FixedPoint
  readonly issuerReputationDelta: FixedPoint
}

export interface Reputation {
  readonly actorId: string
  readonly score: FixedPoint
}

export type DiplomaticActionKind =
  | 'dialogue'
  | 'visit'
  | 'appoint-ambassador'
  | 'recall-ambassador'
  | 'protest'
  | 'aid'
  | 'mediation'
  | 'threat'
  | 'treaty-signing'

export interface DiplomaticAction {
  readonly actionId: string
  readonly actorId: string
  readonly targetActorId: string
  readonly kind: DiplomaticActionKind
  readonly tick: number
  readonly affinityDelta: FixedPoint
  readonly trustDelta: FixedPoint
}

export interface AvailableExternalData {
  readonly status: 'available'
  readonly observedAtTick: number
  readonly provenance: HistoricalProvenance
}

export interface UnavailableExternalData {
  readonly status: 'unavailable'
  readonly reasonCode: 'offline' | 'not-configured' | 'timeout' | 'malformed' | 'unknown'
  readonly reason: string
}

export type ExternalDataAvailability = AvailableExternalData | UnavailableExternalData

export interface ForeignPolicyState {
  readonly actors: readonly Actor[]
  readonly countries: readonly Country[]
  readonly relations: readonly ActorRelation[]
  readonly treaties: readonly Treaty[]
  readonly obligations: readonly Obligation[]
  readonly coalitions: readonly Coalition[]
  readonly sanctions: readonly Sanction[]
  readonly reputations: readonly Reputation[]
  readonly diplomaticActions: readonly DiplomaticAction[]
  readonly historicalRules: readonly HistoricalRule[]
  readonly historicalFacts: readonly ObservedHistoricalFact[]
  readonly simulatedOutcomes: readonly SimulatedOutcome[]
}

export interface CreateForeignPolicyStateInput {
  readonly actors: readonly Actor[]
  readonly countries: readonly Country[]
  readonly coalitions?: readonly CoalitionInput[]
}

export interface MutationResult {
  readonly state: ForeignPolicyState
  readonly effects: readonly ForeignPolicyEffect[]
}

export type ForeignPolicyEffect =
  | {
      readonly type: 'relation-updated'
      readonly relationId: string
      readonly previousState: RelationState
      readonly state: RelationState
      readonly affinity: FixedPoint
      readonly trust: FixedPoint
      readonly tick: number
    }
  | {
      readonly type: 'diplomatic-action-applied'
      readonly actionId: string
      readonly actorId: string
      readonly targetActorId: string
      readonly kind: DiplomaticActionKind
    }
  | {
      readonly type: 'treaty-added'
      readonly treatyId: string
    }
  | {
      readonly type: 'obligation-added'
      readonly obligationId: string
    }
  | {
      readonly type: 'obligation-fulfilled'
      readonly obligationId: string
      readonly tick: number
    }
  | {
      readonly type: 'coalition-vote-cast'
      readonly coalitionId: string
      readonly voterId: string
      readonly choice: CoalitionVoteChoice
      readonly passed: boolean
    }
  | {
      readonly type: 'institutional-path-applied'
      readonly pathId: string
      readonly institution: Institution
      readonly countryId: string
      readonly tick: number
    }
  | {
      readonly type: 'sanction-imposed'
      readonly sanctionId: string
      readonly targetId: string
      readonly issuerId: string
    }
  | {
      readonly type: 'sanction-expired'
      readonly sanctionId: string
      readonly tick: number
    }
  | {
      readonly type: 'sanction-lifted'
      readonly sanctionId: string
      readonly tick: number
    }
  | {
      readonly type: 'historical-rule-recorded'
      readonly ruleId: string
    }
  | {
      readonly type: 'historical-fact-recorded'
      readonly factId: string
    }

function ok<T>(value: T): Result<T> {
  return { ok: true, value }
}

function fail<T = never>(error: ForeignPolicyError): Result<T> {
  return { ok: false, error }
}

function error(code: ForeignPolicyErrorCode, message: string, path?: string): ForeignPolicyError {
  return path === undefined ? { code, message } : { code, message, path }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function validMetadata(value: unknown): boolean {
  if (value === undefined) return true
  if (!isRecord(value)) return false
  return Object.keys(value).every((key) => {
    const item = value[key]
    return item === null
      || typeof item === 'string'
      || typeof item === 'boolean'
      || (typeof item === 'number' && Number.isFinite(item))
  })
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function validTick(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function validFixedPoint(value: unknown): value is FixedPoint {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= FIXED_POINT_MIN && value <= FIXED_POINT_MAX
}

function fixedPoint(value: number): FixedPoint {
  return value as FixedPoint
}

function clampFixedPoint(value: number): FixedPoint {
  return fixedPoint(Math.max(FIXED_POINT_MIN, Math.min(FIXED_POINT_MAX, value)))
}

function sortedUnique(values: readonly string[]): string[] | undefined {
  if (!Array.isArray(values)) return undefined
  const unique = new Set<string>()
  for (const value of values) {
    if (!nonEmpty(value) || unique.has(value)) return undefined
    unique.add(value)
  }
  return Array.from(unique).sort(compareStrings)
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function relationId(fromActorId: string, toActorId: string): string {
  return `${fromActorId}->${toActorId}`
}

function deriveRelationState(affinity: number, trust: number): RelationState {
  const combined = Math.trunc((affinity + trust) / 2)
  if (combined >= 7_500) return 'allied'
  if (combined >= 2_500) return 'friendly'
  if (combined >= 1_000) return 'cooperative'
  if (combined >= -1_000) return 'neutral'
  if (combined >= -2_500) return 'tense'
  return 'hostile'
}

function freezeProvenance(value: readonly HistoricalProvenance[]): readonly HistoricalProvenance[] {
  return Object.freeze(value.map((item) => Object.freeze({ ...item })))
}

function freezeState(input: ForeignPolicyState): ForeignPolicyState {
  const actors = Object.freeze(input.actors.map((actor) => Object.freeze({ ...actor })))
  const countries = Object.freeze(input.countries.map((country) => Object.freeze({
    ...country,
    memberships: Object.freeze(country.memberships.map((membership) => Object.freeze({
      ...membership,
      ...(membership.provenance === undefined ? {} : { provenance: freezeProvenance(membership.provenance) }),
    }))),
  })))
  const relations = Object.freeze(input.relations.map((item) => Object.freeze({ ...item })))
  const treaties = Object.freeze(input.treaties.map((treaty) => Object.freeze({
    ...treaty,
    partyIds: Object.freeze([...treaty.partyIds]),
    ...(treaty.provenance === undefined ? {} : { provenance: freezeProvenance(treaty.provenance) }),
    ...(treaty.metadata === undefined ? {} : { metadata: Object.freeze({ ...treaty.metadata }) }),
  })))
  const obligations = Object.freeze(input.obligations.map((item) => Object.freeze({
    ...item,
    ...(item.metadata === undefined ? {} : { metadata: Object.freeze({ ...item.metadata }) }),
  })))
  const coalitions = Object.freeze(input.coalitions.map((coalition) => Object.freeze({
    ...coalition,
    memberIds: Object.freeze([...coalition.memberIds]),
    votes: Object.freeze(coalition.votes.map((vote) => Object.freeze({ ...vote }))),
  })))
  const sanctions = Object.freeze(input.sanctions.map((item) => Object.freeze({ ...item })))
  const reputations = Object.freeze(input.reputations.map((item) => Object.freeze({ ...item })))
  const diplomaticActions = Object.freeze(input.diplomaticActions.map((item) => Object.freeze({ ...item })))
  const historicalRules = Object.freeze(input.historicalRules.map((item) => Object.freeze({ ...item, provenance: freezeProvenance(item.provenance) })))
  const historicalFacts = Object.freeze(input.historicalFacts.map((item) => Object.freeze({ ...item, provenance: freezeProvenance(item.provenance) })))
  const simulatedOutcomes = Object.freeze(input.simulatedOutcomes.map((item) => Object.freeze({ ...item })))
  return Object.freeze({
    actors,
    countries,
    relations,
    treaties,
    obligations,
    coalitions,
    sanctions,
    reputations,
    diplomaticActions,
    historicalRules,
    historicalFacts,
    simulatedOutcomes,
  })
}

function cloneWith(state: ForeignPolicyState, changes: Partial<ForeignPolicyState>): ForeignPolicyState {
  return freezeState({ ...state, ...changes })
}

function actorMap(state: ForeignPolicyState): Map<string, Actor> {
  return new Map(state.actors.map((actor) => [actor.actorId, actor]))
}

function countryMap(state: ForeignPolicyState): Map<string, Country> {
  return new Map(state.countries.map((country) => [country.countryId, country]))
}

function treatyMap(state: ForeignPolicyState): Map<string, Treaty> {
  return new Map(state.treaties.map((treaty) => [treaty.treatyId, treaty]))
}

function coalitionMap(state: ForeignPolicyState): Map<string, Coalition> {
  return new Map(state.coalitions.map((coalition) => [coalition.coalitionId, coalition]))
}

function reputationMap(state: ForeignPolicyState): Map<string, Reputation> {
  return new Map(state.reputations.map((item) => [item.actorId, item]))
}

function hasProvenance(value: readonly HistoricalProvenance[] | undefined): value is readonly HistoricalProvenance[] {
  return value !== undefined && value.length > 0 && value.every((item) => (
    nonEmpty(item.sourceId)
    && isSourceKind(item.sourceKind)
    && nonEmpty(item.locator)
    && nonEmpty(item.label)
    && validTick(item.retrievedAtTick)
  ))
}

function isProvenanceList(value: unknown): value is readonly HistoricalProvenance[] {
  return Array.isArray(value) && value.every((item) => isRecord(item)
    && nonEmpty(item.sourceId)
    && isSourceKind(item.sourceKind)
    && nonEmpty(item.locator)
    && nonEmpty(item.label)
    && validTick(item.retrievedAtTick))
}

function isSourceKind(value: unknown): value is HistoricalProvenance['sourceKind'] {
  return value === 'official'
    || value === 'primary'
    || value === 'archive'
    || value === 'secondary'
    || value === 'generated-test'
}

function isMembership(value: unknown, actors: ReadonlyMap<string, Actor>): value is InstitutionalMembership {
  if (!isRecord(value) || !nonEmpty(value.organizationId) || !actors.has(value.organizationId)) return false
  if (value.institution !== 'eu' && value.institution !== 'nato') return false
  if (!validTick(value.joinedAtTick) || (value.basis !== 'observed' && value.basis !== 'simulated')) return false
  return value.basis !== 'observed' || (isProvenanceList(value.provenance) && hasProvenance(value.provenance))
}

function validIdList(values: readonly string[]): boolean {
  return sortedUnique(values) !== undefined
}

export function isFixedPoint(value: unknown): value is FixedPoint {
  return validFixedPoint(value)
}

export function isSimulationTick(value: unknown): value is SimulationTick {
  return validTick(value)
}

export function createForeignPolicyState(input: CreateForeignPolicyStateInput): Result<ForeignPolicyState> {
  if (!isRecord(input) || !Array.isArray(input.actors) || !Array.isArray(input.countries)) {
    return fail(error('INVALID_STATE', 'actors and countries must be arrays.'))
  }

  const actorIds = new Set<string>()
  const normalizedActors: Actor[] = []
  for (let index = 0; index < input.actors.length; index += 1) {
    const actor = input.actors[index]
    if (actor === undefined) return fail(error('INVALID_STATE', 'Actor entry is missing.', `$.actors[${index}]`))
    const path = `$.actors[${index}]`
    if (!isRecord(actor) || !nonEmpty(actor.actorId) || !nonEmpty(actor.name) || !isActorKind(actor.kind)) {
      return fail(error('INVALID_STATE', 'Actor id, name, and kind must be valid.', path))
    }
    if (actorIds.has(actor.actorId)) return fail(error('DUPLICATE_ID', `Duplicate actor ${actor.actorId}.`, `${path}.actorId`))
    actorIds.add(actor.actorId)
    normalizedActors.push({ actorId: actor.actorId, kind: actor.kind, name: actor.name })
  }

  const countryIds = new Set<string>()
  const normalizedCountries: Country[] = []
  for (let index = 0; index < input.countries.length; index += 1) {
    const country = input.countries[index]
    if (country === undefined) return fail(error('INVALID_STATE', 'Country entry is missing.', `$.countries[${index}]`))
    const path = `$.countries[${index}]`
    if (!isRecord(country) || !nonEmpty(country.countryId) || !nonEmpty(country.actorId) || !nonEmpty(country.name)) {
      return fail(error('INVALID_STATE', 'Country id, actorId, and name must be valid.', path))
    }
    if (countryIds.has(country.countryId)) return fail(error('DUPLICATE_ID', `Duplicate country ${country.countryId}.`, `${path}.countryId`))
    const actor = normalizedActors.find((candidate) => candidate.actorId === country.actorId)
    if (actor === undefined || actor.kind !== 'country') return fail(error('UNKNOWN_ACTOR', `Country references an unknown country actor ${country.actorId}.`, `${path}.actorId`))
    const memberships = country.memberships === undefined ? [] : country.memberships
    if (!Array.isArray(memberships)) return fail(error('INVALID_STATE', 'Country memberships must be an array.', `${path}.memberships`))
    if (!memberships.every((membership) => isMembership(membership, new Map(normalizedActors.map((item) => [item.actorId, item]))))) {
      return fail(error('INVALID_STATE', 'Country memberships must reference valid institutional actors.', `${path}.memberships`))
    }
    countryIds.add(country.countryId)
    normalizedCountries.push({ countryId: country.countryId, actorId: country.actorId, name: country.name, memberships: [...memberships] })
  }

  const coalitions: Coalition[] = []
  const coalitionIds = new Set<string>()
  const candidateCoalitions = input.coalitions ?? []
  for (let index = 0; index < candidateCoalitions.length; index += 1) {
    const coalition = candidateCoalitions[index]
    if (coalition === undefined) return fail(error('INVALID_STATE', 'Coalition entry is missing.', `$.coalitions[${index}]`))
    const path = `$.coalitions[${index}]`
    if (!isRecord(coalition) || !nonEmpty(coalition.coalitionId) || !nonEmpty(coalition.name) || !nonEmpty(coalition.subjectId)) {
      return fail(error('INVALID_STATE', 'Coalition id, name, and subjectId must be valid.', path))
    }
    if (coalitionIds.has(coalition.coalitionId)) return fail(error('DUPLICATE_ID', `Duplicate coalition ${coalition.coalitionId}.`, `${path}.coalitionId`))
    if (!isCoalitionPurpose(coalition.purpose)) return fail(error('INVALID_STATE', 'Unknown coalition purpose.', `${path}.purpose`))
    if (!Array.isArray(coalition.memberIds)) return fail(error('INVALID_STATE', 'Coalition memberIds must be an array.', `${path}.memberIds`))
    const memberIds = sortedUnique(coalition.memberIds)
    if (memberIds === undefined || memberIds.length === 0) return fail(error('INVALID_STATE', 'Coalition memberIds must be unique and non-empty.', `${path}.memberIds`))
    for (const memberId of memberIds) {
      if (!actorIds.has(memberId)) return fail(error('UNKNOWN_ACTOR', `Coalition references unknown actor ${memberId}.`, `${path}.memberIds`))
    }
    if (!countryIds.has(coalition.subjectId)) return fail(error('UNKNOWN_COUNTRY', `Coalition references unknown subject country ${coalition.subjectId}.`, `${path}.subjectId`))
    const inputVotes = coalition.votes ?? []
    if (!Array.isArray(inputVotes)) return fail(error('INVALID_STATE', 'Coalition votes must be an array.', `${path}.votes`))
    const votes = inputVotes.map((vote) => ({ ...vote }))
    if (!votes.every((vote) => actorIds.has(vote.voterId) && memberIds.includes(vote.voterId) && ['yes', 'no', 'abstain'].includes(vote.choice) && validTick(vote.tick))) {
      return fail(error('INVALID_STATE', 'Coalition votes must reference members and valid choices/ticks.', `${path}.votes`))
    }
    if (new Set(votes.map((vote) => vote.voterId)).size !== votes.length) return fail(error('DUPLICATE_VOTE', 'Coalition cannot contain duplicate voter ids.', `${path}.votes`))
    if (!isVotingRule(coalition.votingRule)) return fail(error('INVALID_STATE', 'Coalition votingRule is invalid.', `${path}.votingRule`))
    coalitionIds.add(coalition.coalitionId)
    coalitions.push({
      coalitionId: coalition.coalitionId,
      name: coalition.name,
      purpose: coalition.purpose,
      subjectId: coalition.subjectId,
      memberIds,
      votingRule: coalition.votingRule,
      votes: votes.sort((left, right) => compareStrings(left.voterId, right.voterId)),
    })
  }

  const reputations = normalizedActors.map((actor) => ({ actorId: actor.actorId, score: fixedPoint(0) }))
  return ok(freezeState({
    actors: normalizedActors.sort((left, right) => compareStrings(left.actorId, right.actorId)),
    countries: normalizedCountries.sort((left, right) => compareStrings(left.countryId, right.countryId)),
    relations: [],
    treaties: [],
    obligations: [],
    coalitions: coalitions.sort((left, right) => compareStrings(left.coalitionId, right.coalitionId)),
    sanctions: [],
    reputations: reputations.sort((left, right) => compareStrings(left.actorId, right.actorId)),
    diplomaticActions: [],
    historicalRules: [],
    historicalFacts: [],
    simulatedOutcomes: [],
  }))
}

function isVotingRule(value: unknown): value is CoalitionVotingRule {
  if (!isRecord(value) || typeof value.type !== 'string') return false
  if (value.type === 'unanimity' || value.type === 'simple-majority') return true
  return value.type === 'qualified-majority' && validFixedPoint(value.threshold)
}

function isActorKind(value: unknown): value is ActorKind {
  return value === 'country' || value === 'organization' || value === 'institution' || value === 'person' || value === 'group'
}

function isCoalitionPurpose(value: unknown): value is CoalitionPurpose {
  return value === 'eu-accession' || value === 'nato-accession' || value === 'custom'
}

export interface UpdateRelationInput {
  readonly fromActorId: string
  readonly toActorId: string
  readonly affinityDelta: number
  readonly trustDelta: number
  readonly tick: number
}

function updateRelationInternal(state: ForeignPolicyState, input: UpdateRelationInput): Result<MutationResult> {
  if (!nonEmpty(input.fromActorId) || !nonEmpty(input.toActorId) || input.fromActorId === input.toActorId) return fail(error('INVALID_RELATION', 'A relation needs two distinct actor ids.'))
  if (!actorMap(state).has(input.fromActorId) || !actorMap(state).has(input.toActorId)) return fail(error('UNKNOWN_ACTOR', 'Relation references an unknown actor.'))
  if (!validFixedPoint(input.affinityDelta) || !validFixedPoint(input.trustDelta)) return fail(error('INVALID_FIXED_POINT', 'Relation deltas must be integer fixed-point values.'))
  if (!validTick(input.tick)) return fail(error('INVALID_TICK', 'Relation tick must be a non-negative safe integer.'))
  const id = relationId(input.fromActorId, input.toActorId)
  const existing = state.relations.find((relation) => relation.relationId === id)
  const previousAffinity = existing?.affinity ?? fixedPoint(0)
  const previousTrust = existing?.trust ?? fixedPoint(0)
  const previousState = existing?.state ?? 'neutral'
  const nextAffinity = clampFixedPoint(previousAffinity + input.affinityDelta)
  const nextTrust = clampFixedPoint(previousTrust + input.trustDelta)
  const next: ActorRelation = {
    relationId: id,
    fromActorId: input.fromActorId,
    toActorId: input.toActorId,
    affinity: nextAffinity,
    trust: nextTrust,
    state: deriveRelationState(nextAffinity, nextTrust),
    updatedAtTick: input.tick,
  }
  const relations = [...state.relations.filter((relation) => relation.relationId !== id), next]
    .sort((left, right) => compareStrings(left.relationId, right.relationId))
  return ok({
    state: cloneWith(state, { relations }),
    effects: [{
      type: 'relation-updated',
      relationId: id,
      previousState,
      state: next.state,
      affinity: next.affinity,
      trust: next.trust,
      tick: input.tick,
    }],
  })
}

export function updateRelation(state: ForeignPolicyState, input: UpdateRelationInput): Result<MutationResult> {
  return updateRelationInternal(state, input)
}

const DEFAULT_ACTION_DELTAS: Readonly<Record<DiplomaticActionKind, readonly [number, number]>> = {
  dialogue: [500, 500],
  visit: [750, 500],
  'appoint-ambassador': [250, 250],
  'recall-ambassador': [-1_500, -1_000],
  protest: [-1_000, -750],
  aid: [1_000, 500],
  mediation: [750, 750],
  threat: [-1_250, -1_000],
  'treaty-signing': [1_500, 1_000],
}

export interface ApplyDiplomaticActionInput {
  readonly actionId: string
  readonly actorId: string
  readonly targetActorId: string
  readonly kind: DiplomaticActionKind
  readonly tick: number
  readonly affinityDelta?: number
  readonly trustDelta?: number
}

export function applyDiplomaticAction(state: ForeignPolicyState, input: ApplyDiplomaticActionInput): Result<MutationResult> {
  if (!nonEmpty(input.actionId)) return fail(error('INVALID_ID', 'Diplomatic action id must be non-empty.'))
  if (state.diplomaticActions.some((action) => action.actionId === input.actionId)) return fail(error('DUPLICATE_ID', `Diplomatic action ${input.actionId} already exists.`))
  if (!actorMap(state).has(input.actorId) || !actorMap(state).has(input.targetActorId)) return fail(error('UNKNOWN_ACTOR', 'Diplomatic action references an unknown actor.'))
  if (input.actorId === input.targetActorId || !(input.kind in DEFAULT_ACTION_DELTAS)) return fail(error('INVALID_RELATION', 'Diplomatic action needs two actors and a supported kind.'))
  const defaults = DEFAULT_ACTION_DELTAS[input.kind]
  const deltas = [input.affinityDelta ?? defaults[0], input.trustDelta ?? defaults[1]] as const
  if (!validFixedPoint(deltas[0]) || !validFixedPoint(deltas[1]) || !validTick(input.tick)) return fail(error('INVALID_FIXED_POINT', 'Diplomatic action deltas and tick must be valid.'))
  const action: DiplomaticAction = {
    actionId: input.actionId,
    actorId: input.actorId,
    targetActorId: input.targetActorId,
    kind: input.kind,
    tick: input.tick,
    affinityDelta: fixedPoint(deltas[0]),
    trustDelta: fixedPoint(deltas[1]),
  }
  const relation = updateRelationInternal(state, {
    fromActorId: input.actorId,
    toActorId: input.targetActorId,
    affinityDelta: deltas[0],
    trustDelta: deltas[1],
    tick: input.tick,
  })
  if (relation.ok === false) return relation
  const nextState = cloneWith(relation.value.state, {
    diplomaticActions: [...relation.value.state.diplomaticActions, action].sort((left, right) => compareStrings(left.actionId, right.actionId)),
  })
  return ok({
    state: nextState,
    effects: [
      { type: 'diplomatic-action-applied', actionId: action.actionId, actorId: action.actorId, targetActorId: action.targetActorId, kind: action.kind },
      ...relation.value.effects,
    ],
  })
}

export interface CreateHistoricalRuleInput {
  readonly ruleId: string
  readonly description: string
  readonly provenance: readonly HistoricalProvenance[]
}

export function createHistoricalRule(input: CreateHistoricalRuleInput): Result<HistoricalRule> {
  if (!nonEmpty(input.ruleId) || !nonEmpty(input.description)) return fail(error('INVALID_HISTORICAL_RECORD', 'Historical rule id and description are required.'))
  if (!hasProvenance(input.provenance)) return fail(error('MISSING_PROVENANCE', 'Historical rules require at least one valid provenance record.'))
  return ok({ kind: 'historical-rule', ruleId: input.ruleId, description: input.description, provenance: freezeProvenance(input.provenance) })
}

export interface CreateObservedHistoricalFactInput {
  readonly factId: string
  readonly subjectId: string
  readonly predicate: string
  readonly value: string | number | boolean | null
  readonly observedAtTick: number
  readonly provenance: readonly HistoricalProvenance[]
}

export function createObservedHistoricalFact(input: CreateObservedHistoricalFactInput): Result<ObservedHistoricalFact> {
  if (!nonEmpty(input.factId) || !nonEmpty(input.subjectId) || !nonEmpty(input.predicate) || !validTick(input.observedAtTick)) return fail(error('INVALID_HISTORICAL_RECORD', 'Historical fact fields are invalid.'))
  if (typeof input.value === 'number' && !Number.isFinite(input.value)) return fail(error('INVALID_HISTORICAL_RECORD', 'Historical fact value must be finite.'))
  if (!hasProvenance(input.provenance)) return fail(error('MISSING_PROVENANCE', 'Observed historical facts require provenance.'))
  return ok({
    kind: 'observed-historical-fact',
    factId: input.factId,
    subjectId: input.subjectId,
    predicate: input.predicate,
    value: input.value,
    observedAtTick: input.observedAtTick,
    provenance: freezeProvenance(input.provenance),
  })
}

export function recordHistoricalRule(state: ForeignPolicyState, rule: HistoricalRule): Result<MutationResult> {
  if (!hasProvenance(rule.provenance)) return fail(error('MISSING_PROVENANCE', 'Historical rules require provenance.'))
  if (state.historicalRules.some((candidate) => candidate.ruleId === rule.ruleId)) return fail(error('DUPLICATE_ID', `Historical rule ${rule.ruleId} already exists.`))
  return ok({
    state: cloneWith(state, { historicalRules: [...state.historicalRules, rule].sort((left, right) => compareStrings(left.ruleId, right.ruleId)) }),
    effects: [{ type: 'historical-rule-recorded', ruleId: rule.ruleId }],
  })
}

export function recordHistoricalFact(state: ForeignPolicyState, fact: ObservedHistoricalFact): Result<MutationResult> {
  if (!hasProvenance(fact.provenance)) return fail(error('MISSING_PROVENANCE', 'Observed historical facts require provenance.'))
  if (state.historicalFacts.some((candidate) => candidate.factId === fact.factId)) return fail(error('DUPLICATE_ID', `Historical fact ${fact.factId} already exists.`))
  return ok({
    state: cloneWith(state, { historicalFacts: [...state.historicalFacts, fact].sort((left, right) => compareStrings(left.factId, right.factId)) }),
    effects: [{ type: 'historical-fact-recorded', factId: fact.factId }],
  })
}

export interface AddTreatyInput extends Treaty {}

export function addTreaty(state: ForeignPolicyState, treaty: AddTreatyInput): Result<MutationResult> {
  if (Object.keys(treaty).some((key) => !['treatyId', 'name', 'category', 'partyIds', 'status', 'signedAtTick', 'effectiveAtTick', 'terminatedAtTick', 'basis', 'provenance', 'metadata'].includes(key))) return fail(error('INVALID_TREATY', 'Treaty contains an unsupported field.'))
  if (!nonEmpty(treaty.treatyId) || !nonEmpty(treaty.name) || !['bilateral', 'multilateral', 'defence', 'trade', 'human-rights', 'other'].includes(treaty.category) || !['proposed', 'signed', 'ratified', 'suspended', 'terminated'].includes(treaty.status)) return fail(error('INVALID_TREATY', 'Treaty metadata is invalid.'))
  if (state.treaties.some((candidate) => candidate.treatyId === treaty.treatyId)) return fail(error('DUPLICATE_ID', `Treaty ${treaty.treatyId} already exists.`))
  const partyIds = sortedUnique(treaty.partyIds)
  if (partyIds === undefined || partyIds.length < 2) return fail(error('INVALID_TREATY', 'Treaty must have at least two unique parties.'))
  const actors = actorMap(state)
  if (partyIds.some((partyId) => !actors.has(partyId))) return fail(error('UNKNOWN_ACTOR', 'Treaty references an unknown party.'))
  if (treaty.basis === 'observed' && !hasProvenance(treaty.provenance)) return fail(error('MISSING_PROVENANCE', 'Observed treaties require provenance.'))
  if (!['observed', 'simulated'].includes(treaty.basis)) return fail(error('INVALID_TREATY', 'Treaty basis must be observed or simulated.'))
  if (treaty.signedAtTick !== undefined && !validTick(treaty.signedAtTick)) return fail(error('INVALID_TICK', 'Treaty signedAtTick must be valid.'))
  if (treaty.effectiveAtTick !== undefined && !validTick(treaty.effectiveAtTick)) return fail(error('INVALID_TICK', 'Treaty effectiveAtTick must be valid.'))
  if (treaty.terminatedAtTick !== undefined && !validTick(treaty.terminatedAtTick)) return fail(error('INVALID_TICK', 'Treaty terminatedAtTick must be valid.'))
  if (!validMetadata(treaty.metadata)) return fail(error('INVALID_TREATY', 'Treaty metadata must contain JSON-safe scalar values.'))
  const normalized: Treaty = {
    ...treaty,
    partyIds,
    ...(treaty.provenance === undefined ? {} : { provenance: freezeProvenance(treaty.provenance) }),
  }
  return ok({
    state: cloneWith(state, { treaties: [...state.treaties, normalized].sort((left, right) => compareStrings(left.treatyId, right.treatyId)) }),
    effects: [{ type: 'treaty-added', treatyId: treaty.treatyId }],
  })
}

export interface AddObligationInput extends Obligation {}

export function addObligation(state: ForeignPolicyState, obligation: AddObligationInput): Result<MutationResult> {
  if (!nonEmpty(obligation.obligationId) || !nonEmpty(obligation.treatyId) || !nonEmpty(obligation.partyId) || !['consultation', 'defence', 'payment', 'reporting', 'sanctions', 'other'].includes(obligation.kind) || !['pending', 'fulfilled', 'breached', 'waived'].includes(obligation.status)) return fail(error('INVALID_OBLIGATION', 'Obligation metadata is invalid.'))
  if (state.obligations.some((candidate) => candidate.obligationId === obligation.obligationId)) return fail(error('DUPLICATE_ID', `Obligation ${obligation.obligationId} already exists.`))
  const treaty = treatyMap(state).get(obligation.treatyId)
  if (treaty === undefined) return fail(error('UNKNOWN_TREATY', `Treaty ${obligation.treatyId} does not exist.`))
  if (!treaty.partyIds.includes(obligation.partyId)) return fail(error('OBLIGATION_PARTY_NOT_TREATY_PARTY', `Party ${obligation.partyId} is not a party to treaty ${obligation.treatyId}.`))
  if (obligation.dueAtTick !== undefined && !validTick(obligation.dueAtTick)) return fail(error('INVALID_TICK', 'Obligation dueAtTick must be valid.'))
  if (obligation.fulfilledAtTick !== undefined && !validTick(obligation.fulfilledAtTick)) return fail(error('INVALID_TICK', 'Obligation fulfilledAtTick must be valid.'))
  if (obligation.status === 'fulfilled' && obligation.fulfilledAtTick === undefined) return fail(error('INVALID_OBLIGATION', 'Fulfilled obligations require fulfilledAtTick.'))
  return ok({
    state: cloneWith(state, { obligations: [...state.obligations, { ...obligation }].sort((left, right) => compareStrings(left.obligationId, right.obligationId)) }),
    effects: [{ type: 'obligation-added', obligationId: obligation.obligationId }],
  })
}

export interface FulfillObligationInput {
  readonly obligationId: string
  readonly tick: number
}

export function fulfillObligation(state: ForeignPolicyState, input: FulfillObligationInput): Result<MutationResult> {
  const obligation = state.obligations.find((candidate) => candidate.obligationId === input.obligationId)
  if (obligation === undefined) return fail(error('UNKNOWN_OBLIGATION', `Obligation ${input.obligationId} does not exist.`))
  if (!validTick(input.tick)) return fail(error('INVALID_TICK', 'Fulfillment tick must be valid.'))
  if (obligation.status !== 'pending') return fail(error('OBLIGATION_ALREADY_FINAL', 'Only pending obligations can be fulfilled.'))
  if (obligation.dueAtTick !== undefined && input.tick < 0) return fail(error('INVALID_TICK', 'Fulfillment tick is invalid.'))
  const replacement: Obligation = { ...obligation, status: 'fulfilled', fulfilledAtTick: input.tick }
  return ok({
    state: cloneWith(state, { obligations: state.obligations.map((item) => item.obligationId === replacement.obligationId ? replacement : item) }),
    effects: [{ type: 'obligation-fulfilled', obligationId: replacement.obligationId, tick: input.tick }],
  })
}

export interface CastCoalitionVoteInput {
  readonly coalitionId: string
  readonly voterId: string
  readonly choice: CoalitionVoteChoice
  readonly tick: number
}

function coalitionPassed(coalition: Coalition, votes: readonly CoalitionVote[]): boolean {
  if (votes.length !== coalition.memberIds.length) return false
  const yes = votes.filter((vote) => vote.choice === 'yes').length
  const no = votes.filter((vote) => vote.choice === 'no').length
  if (coalition.votingRule.type === 'unanimity') return yes === coalition.memberIds.length
  if (coalition.votingRule.type === 'simple-majority') return yes > coalition.memberIds.length / 2 && no === 0
  return yes / coalition.memberIds.length >= coalition.votingRule.threshold / FIXED_POINT_MAX && no === 0
}

export function castCoalitionVote(state: ForeignPolicyState, input: CastCoalitionVoteInput): Result<MutationResult> {
  const coalition = coalitionMap(state).get(input.coalitionId)
  if (coalition === undefined) return fail(error('UNKNOWN_COALITION', `Coalition ${input.coalitionId} does not exist.`))
  if (!coalition.memberIds.includes(input.voterId)) return fail(error('COALITION_VOTER_NOT_MEMBER', `Actor ${input.voterId} is not a coalition member.`))
  if (!['yes', 'no', 'abstain'].includes(input.choice) || !validTick(input.tick)) return fail(error('INVALID_STATE', 'Vote choice or tick is invalid.'))
  if (coalition.votes.some((vote) => vote.voterId === input.voterId)) return fail(error('DUPLICATE_VOTE', `Actor ${input.voterId} has already voted.`))
  const vote: CoalitionVote = { voterId: input.voterId, choice: input.choice, tick: input.tick }
  const votes = [...coalition.votes, vote].sort((left, right) => compareStrings(left.voterId, right.voterId))
  const replacement: Coalition = { ...coalition, votes }
  const passed = coalitionPassed(replacement, votes)
  return ok({
    state: cloneWith(state, { coalitions: state.coalitions.map((item) => item.coalitionId === coalition.coalitionId ? replacement : item) }),
    effects: [{ type: 'coalition-vote-cast', coalitionId: coalition.coalitionId, voterId: input.voterId, choice: input.choice, passed }],
  })
}

export interface ApplyInstitutionalPathInput {
  readonly pathId: string
  readonly institution: Institution
  readonly candidateCountryId: string
  readonly coalitionId: string
  readonly tick: number
  readonly externalData?: ExternalDataAvailability
}

export function applyInstitutionalPath(state: ForeignPolicyState, input: ApplyInstitutionalPathInput): Result<MutationResult> {
  if (!nonEmpty(input.pathId) || !validTick(input.tick)) return fail(error('INVALID_STATE', 'Institutional path id and tick are required.'))
  if (input.externalData?.status === 'unavailable') return fail(error('UNAVAILABLE_EXTERNAL_DATA', input.externalData.reason))
  if (input.externalData !== undefined && input.externalData.status !== 'available') return fail(error('UNSUPPORTED_EXTERNAL_DATA', 'External data availability is invalid.'))
  if (state.simulatedOutcomes.some((outcome) => outcome.outcomeId === input.pathId)) return fail(error('DUPLICATE_ID', `Path ${input.pathId} has already been applied.`))
  const country = countryMap(state).get(input.candidateCountryId)
  if (country === undefined) return fail(error('UNKNOWN_COUNTRY', `Country ${input.candidateCountryId} does not exist.`))
  const coalition = coalitionMap(state).get(input.coalitionId)
  if (coalition === undefined) return fail(error('UNKNOWN_COALITION', `Coalition ${input.coalitionId} does not exist.`))
  if (coalition.subjectId !== input.candidateCountryId) return fail(error('INSTITUTION_MISMATCH', 'Coalition subject does not match candidate country.'))
  const requiredPurpose = input.institution === 'eu' ? 'eu-accession' : 'nato-accession'
  if (coalition.purpose !== requiredPurpose) return fail(error('INSTITUTION_MISMATCH', 'Coalition purpose does not match institutional path.'))
  if (!coalitionPassed(coalition, coalition.votes)) return fail(error('COALITION_NOT_PASSED', 'Institutional path requires a passed coalition vote.'))
  const organizationId = input.institution === 'eu' ? 'actor:eu' : 'actor:nato'
  if (!actorMap(state).has(organizationId)) return fail(error('UNKNOWN_ACTOR', `Institution actor ${organizationId} is not present.`))
  if (country.memberships.some((membership) => membership.institution === input.institution)) return fail(error('MEMBERSHIP_EXISTS', `Country already has ${input.institution} membership.`))
  const membership: InstitutionalMembership = {
    organizationId,
    institution: input.institution,
    joinedAtTick: input.tick,
    basis: 'simulated',
  }
  const replacementCountry: Country = { ...country, memberships: [...country.memberships, membership].sort((left, right) => compareStrings(left.institution, right.institution)) }
  const outcome: SimulatedOutcome = {
    kind: 'simulated-outcome',
    outcomeId: input.pathId,
    description: `${country.name} joined ${input.institution.toUpperCase()} in the simulation.`,
    tick: input.tick,
    basis: 'simulated',
  }
  return ok({
    state: cloneWith(state, {
      countries: state.countries.map((item) => item.countryId === country.countryId ? replacementCountry : item),
      simulatedOutcomes: [...state.simulatedOutcomes, outcome].sort((left, right) => compareStrings(left.outcomeId, right.outcomeId)),
    }),
    effects: [{ type: 'institutional-path-applied', pathId: input.pathId, institution: input.institution, countryId: country.countryId, tick: input.tick }],
  })
}

export interface ImposeSanctionInput {
  readonly sanctionId: string
  readonly issuerId: string
  readonly targetId: string
  readonly regime: string
  readonly issuedAtTick: number
  readonly expiresAtTick?: number
  readonly severity: number
  readonly targetReputationDelta: number
  readonly issuerReputationDelta: number
}

export function imposeSanction(state: ForeignPolicyState, input: ImposeSanctionInput): Result<MutationResult> {
  if (!nonEmpty(input.sanctionId) || !nonEmpty(input.regime) || input.issuerId === input.targetId) return fail(error('INVALID_SANCTION', 'Sanction id, regime, and distinct parties are required.'))
  if (state.sanctions.some((sanction) => sanction.sanctionId === input.sanctionId)) return fail(error('SANCTION_ALREADY_EXISTS', `Sanction ${input.sanctionId} already exists.`))
  const actors = actorMap(state)
  if (!actors.has(input.issuerId) || !actors.has(input.targetId)) return fail(error('UNKNOWN_ACTOR', 'Sanction references an unknown actor.'))
  if (!validTick(input.issuedAtTick) || (input.expiresAtTick !== undefined && (!validTick(input.expiresAtTick) || input.expiresAtTick <= input.issuedAtTick))) return fail(error('INVALID_SANCTION', 'Sanction ticks must be valid and expiry must be after issuance.'))
  if (!validFixedPoint(input.severity) || !validFixedPoint(input.targetReputationDelta) || !validFixedPoint(input.issuerReputationDelta)) return fail(error('INVALID_FIXED_POINT', 'Sanction severity and reputation effects must be bounded fixed-point values.'))
  const sanction: Sanction = {
    sanctionId: input.sanctionId,
    issuerId: input.issuerId,
    targetId: input.targetId,
    regime: input.regime,
    issuedAtTick: input.issuedAtTick,
    ...(input.expiresAtTick === undefined ? {} : { expiresAtTick: input.expiresAtTick }),
    status: 'active',
    severity: fixedPoint(input.severity),
    targetReputationDelta: fixedPoint(input.targetReputationDelta),
    issuerReputationDelta: fixedPoint(input.issuerReputationDelta),
  }
  const reputations = reputationMap(state)
  const target = reputations.get(input.targetId)
  const issuer = reputations.get(input.issuerId)
  if (target === undefined || issuer === undefined) return fail(error('INVALID_STATE', 'Every actor must have an initialized reputation.'))
  const nextReputations = state.reputations.map((item) => {
    if (item.actorId === input.targetId) return { ...item, score: clampFixedPoint(item.score + input.targetReputationDelta) }
    if (item.actorId === input.issuerId) return { ...item, score: clampFixedPoint(item.score + input.issuerReputationDelta) }
    return item
  })
  return ok({
    state: cloneWith(state, { sanctions: [...state.sanctions, sanction].sort((left, right) => compareStrings(left.sanctionId, right.sanctionId)), reputations: nextReputations }),
    effects: [{ type: 'sanction-imposed', sanctionId: sanction.sanctionId, targetId: sanction.targetId, issuerId: sanction.issuerId }],
  })
}

export function advanceSanctions(state: ForeignPolicyState, tick: number): Result<MutationResult> {
  if (!validTick(tick)) return fail(error('INVALID_TICK', 'Sanction advancement tick must be valid.'))
  const expiring = state.sanctions.filter((sanction) => sanction.status === 'active' && sanction.expiresAtTick !== undefined && tick >= sanction.expiresAtTick)
  if (expiring.length === 0) return ok({ state, effects: [] })
  const expiringIds = new Set(expiring.map((sanction) => sanction.sanctionId))
  const sanctions = state.sanctions.map((sanction) => expiringIds.has(sanction.sanctionId) ? { ...sanction, status: 'expired' as const } : sanction)
  return ok({
    state: cloneWith(state, { sanctions }),
    effects: expiring
      .sort((left, right) => compareStrings(left.sanctionId, right.sanctionId))
      .map((sanction) => ({ type: 'sanction-expired' as const, sanctionId: sanction.sanctionId, tick })),
  })
}

export interface LiftSanctionInput {
  readonly sanctionId: string
  readonly tick: number
}

export function liftSanction(state: ForeignPolicyState, input: LiftSanctionInput): Result<MutationResult> {
  if (!validTick(input.tick)) return fail(error('INVALID_TICK', 'Sanction lift tick must be valid.'))
  const sanction = state.sanctions.find((candidate) => candidate.sanctionId === input.sanctionId)
  if (sanction === undefined) return fail(error('UNKNOWN_SANCTION', `Sanction ${input.sanctionId} does not exist.`))
  if (sanction.status !== 'active') return fail(error('SANCTION_NOT_ACTIVE', 'Only active sanctions can be lifted.'))
  const replacement: Sanction = { ...sanction, status: 'lifted' }
  return ok({
    state: cloneWith(state, { sanctions: state.sanctions.map((item) => item.sanctionId === sanction.sanctionId ? replacement : item) }),
    effects: [{ type: 'sanction-lifted', sanctionId: sanction.sanctionId, tick: input.tick }],
  })
}

export function unavailableExternalData(reasonCode: UnavailableExternalData['reasonCode'], reason: string): UnavailableExternalData {
  return { status: 'unavailable', reasonCode, reason }
}

export interface CreateAvailableExternalDataInput {
  readonly provenance: HistoricalProvenance
  readonly observedAtTick: number
}

export function createAvailableExternalData(input: CreateAvailableExternalDataInput): Result<AvailableExternalData> {
  if (!validTick(input.observedAtTick) || !hasProvenance([input.provenance])) return fail(error('INVALID_PROVENANCE', 'Available external data requires valid provenance and tick.'))
  return ok({ status: 'available', observedAtTick: input.observedAtTick, provenance: Object.freeze({ ...input.provenance }) })
}

export function requireAvailableExternalData(data: ExternalDataAvailability): Result<AvailableExternalData> {
  if (data.status === 'available') return ok(data)
  return fail(error('UNAVAILABLE_EXTERNAL_DATA', data.reason))
}

export function isInstitutionalPathPassed(state: ForeignPolicyState, coalitionId: string): boolean {
  const coalition = coalitionMap(state).get(coalitionId)
  return coalition !== undefined && coalitionPassed(coalition, coalition.votes)
}

export function relationStateForScores(affinity: number, trust: number): RelationState {
  if (!validFixedPoint(affinity) || !validFixedPoint(trust)) throw new RangeError('Relation scores must be bounded fixed-point values.')
  return deriveRelationState(affinity, trust)
}
