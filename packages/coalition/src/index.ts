export const BASIS_POINTS_MAX = 10_000

export type BasisPoints = number & { readonly __unit: 'basis-points' }
export type CoalitionId = string & { readonly __entity: 'coalition-id' }

export type CoalitionErrorCode =
  | 'INVALID_STATE'
  | 'INVALID_UNIT'
  | 'UNKNOWN_PARTY'
  | 'UNKNOWN_FACTION'
  | 'DUPLICATE_PARTY'
  | 'DUPLICATE_FACTION'
  | 'DUPLICATE_COALITION'
  | 'DUPLICATE_CABINET'
  | 'PARTY_FACTION_MISMATCH'
  | 'MISSING_FACTION_MEMBER'
  | 'INVALID_COALITION'
  | 'PROPOSER_NOT_MEMBER'
  | 'COALITION_NOT_FOUND'
  | 'COALITION_NOT_ACCEPTED'
  | 'PARTY_NOT_MEMBER'
  | 'ALREADY_ACCEPTED'
  | 'INVALID_CABINET'
  | 'CABINET_SEAT_OVERFLOW'
  | 'SEAT_CONSERVATION'

export interface CoalitionError {
  readonly code: CoalitionErrorCode
  readonly message: string
  readonly path?: string
}

export type Result<T, E = CoalitionError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E }

export interface Party {
  readonly partyId: string
  readonly name: string
  readonly seats: number
  readonly factionId: string
  /** Party discipline/confidence in basis points, from 0 through 10,000. */
  readonly confidence: number
}

export interface Faction {
  readonly factionId: string
  readonly name: string
  readonly partyIds: readonly string[]
}

export interface Coalition {
  readonly coalitionId: string
  readonly proposerPartyId: string
  readonly partyIds: readonly string[]
  readonly acceptedPartyIds: readonly string[]
  readonly status: 'proposed' | 'accepted'
}

export interface CabinetSeatAllocation {
  readonly partyId: string
  readonly seats: number
}

export interface Cabinet {
  readonly coalitionId: string
  readonly totalSeats: number
  readonly seatsByParty: readonly CabinetSeatAllocation[]
}

export interface CoalitionState {
  readonly totalSeats: number
  readonly parties: readonly Party[]
  readonly factions: readonly Faction[]
  readonly coalitions: readonly Coalition[]
  readonly cabinets: readonly Cabinet[]
}

export type CoalitionEffect =
  | {
      readonly type: 'coalition-proposed'
      readonly coalitionId: string
      readonly partyIds: readonly string[]
    }
  | {
      readonly type: 'coalition-accepted'
      readonly coalitionId: string
      readonly partyId: string
      readonly accepted: boolean
    }
  | {
      readonly type: 'cabinet-seats-allocated'
      readonly coalitionId: string
      readonly totalSeats: number
      readonly seatsByParty: readonly CabinetSeatAllocation[]
    }

export interface MutationResult {
  readonly state: CoalitionState
  readonly effects: readonly CoalitionEffect[]
}

export interface CabinetAllocationResult extends MutationResult {
  readonly cabinet: Cabinet
}

export interface ParliamentarySupport {
  readonly partyIds: readonly string[]
  readonly seats: number
  readonly totalSeats: number
  readonly support: BasisPoints
  readonly hasMajority: boolean
}

export interface GovernmentStabilityInput {
  readonly state: CoalitionState
  readonly governingPartyIds: readonly string[]
  readonly supportingPartyIds?: readonly string[]
  /** Optional vote confidence in basis points; defaults to the seat-weighted party confidence. */
  readonly confidence?: number
}

export interface GovernmentStability {
  readonly governingPartyIds: readonly string[]
  readonly supportingPartyIds: readonly string[]
  readonly supportedPartyIds: readonly string[]
  readonly supportSeats: number
  readonly totalSeats: number
  readonly support: BasisPoints
  readonly confidence: BasisPoints
  readonly stability: BasisPoints
  readonly hasMajority: boolean
  /** A confidence vote at exactly half is treated as held. */
  readonly confidencePassed: boolean
}

const MAX_SAFE_INTEGER = 9007199254740991

function ok<T>(value: T): Result<T> {
  return { ok: true, value }
}

function err<T = never>(error: CoalitionError): Result<T> {
  return { ok: false, error }
}

function failure(code: CoalitionErrorCode, message: string, path?: string): CoalitionError {
  return path === undefined ? { code, message } : { code, message, path }
}

function isSafeNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isSafeInteger(value)
    && value >= 0
}

export function isBasisPoints(value: unknown): value is BasisPoints {
  return typeof value === 'number'
    && Number.isSafeInteger(value)
    && value >= 0
    && value <= BASIS_POINTS_MAX
}

export function tryBasisPoints(value: unknown): Result<BasisPoints> {
  return isBasisPoints(value)
    ? ok(value)
    : err(failure('INVALID_UNIT', `Basis points must be an integer from 0 through ${BASIS_POINTS_MAX}.`))
}

export function basisPoints(value: number): BasisPoints {
  const result = tryBasisPoints(value)
  if (result.ok === false) throw new RangeError(result.error.message)
  return result.value
}

export function isCoalitionId(value: unknown): value is CoalitionId {
  return typeof value === 'string' && value.length > 0
}

export function coalitionId(value: string): CoalitionId {
  if (!isCoalitionId(value)) throw new RangeError('Coalition id must be a non-empty string.')
  return value
}

function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function compareIds(left: { readonly partyId: string }, right: { readonly partyId: string }): number {
  return compareStrings(left.partyId, right.partyId)
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sortedUniqueStrings(values: readonly string[]): string[] | undefined {
  const unique = new Set<string>()
  for (const value of values) {
    if (typeof value !== 'string' || value.length === 0 || unique.has(value)) return undefined
    unique.add(value)
  }
  return [...unique].sort(compareStrings)
}

function freezeState(input: CoalitionState): CoalitionState {
  const parties = Object.freeze(input.parties.map((party) => Object.freeze({ ...party })))
  const factions = Object.freeze(input.factions.map((faction) => Object.freeze({
    ...faction,
    partyIds: Object.freeze([...faction.partyIds]),
  })))
  const coalitions = Object.freeze(input.coalitions.map((coalition) => Object.freeze({
    ...coalition,
    partyIds: Object.freeze([...coalition.partyIds]),
    acceptedPartyIds: Object.freeze([...coalition.acceptedPartyIds]),
  })))
  const cabinets = Object.freeze(input.cabinets.map((cabinet) => Object.freeze({
    ...cabinet,
    seatsByParty: Object.freeze(cabinet.seatsByParty.map((allocation) => Object.freeze({ ...allocation }))),
  })))
  return Object.freeze({ ...input, parties, factions, coalitions, cabinets })
}

function partyMap(state: CoalitionState): Map<string, Party> {
  return new Map(state.parties.map((party) => [party.partyId, party]))
}

function coalitionMap(state: CoalitionState): Map<string, Coalition> {
  return new Map(state.coalitions.map((coalition) => [coalition.coalitionId, coalition]))
}

function replaceCoalition(state: CoalitionState, replacement: Coalition): CoalitionState {
  return freezeState({
    ...state,
    coalitions: state.coalitions.map((coalition) => (
      coalition.coalitionId === replacement.coalitionId ? replacement : coalition
    )),
  })
}

export interface CreateCoalitionStateInput {
  readonly totalSeats: number
  readonly parties: readonly Party[]
  readonly factions: readonly Faction[]
}

export function createCoalitionState(input: CreateCoalitionStateInput): Result<CoalitionState> {
  if (!isSafeNonNegativeInteger(input.totalSeats)) {
    return err(failure('INVALID_STATE', 'totalSeats must be a non-negative safe integer.', '$.totalSeats'))
  }
  if (!Array.isArray(input.parties) || !Array.isArray(input.factions)) {
    return err(failure('INVALID_STATE', 'parties and factions must be arrays.'))
  }

  const partyIds = new Set<string>()
  let partySeatTotal = 0
  const parties: Party[] = []
  for (const [index, party] of input.parties.entries()) {
    const path = `$.parties[${index}]`
    if (!party || !nonEmptyText(party.partyId) || !nonEmptyText(party.name) || !nonEmptyText(party.factionId)) {
      return err(failure('INVALID_STATE', 'Party id, name, and factionId must be non-empty strings.', path))
    }
    if (partyIds.has(party.partyId)) {
      return err(failure('DUPLICATE_PARTY', `Party ${party.partyId} is declared more than once.`, `${path}.partyId`))
    }
    if (!isSafeNonNegativeInteger(party.seats)) {
      return err(failure('INVALID_STATE', 'Party seats must be a non-negative safe integer.', `${path}.seats`))
    }
    if (!isBasisPoints(party.confidence)) {
      return err(failure('INVALID_UNIT', 'Party confidence must be bounded basis points.', `${path}.confidence`))
    }
    partyIds.add(party.partyId)
    partySeatTotal += party.seats
    if (!Number.isSafeInteger(partySeatTotal)) {
      return err(failure('INVALID_STATE', 'The party seat total exceeds safe integer bounds.', '$.parties'))
    }
    parties.push({
      partyId: party.partyId,
      name: party.name,
      seats: party.seats,
      factionId: party.factionId,
      confidence: party.confidence,
    })
  }
  if (partySeatTotal > input.totalSeats) {
    return err(failure('SEAT_CONSERVATION', 'Party seats cannot exceed total parliamentary seats.', '$.parties'))
  }

  const factionIds = new Set<string>()
  const memberships = new Set<string>()
  const factions: Faction[] = []
  for (const [index, faction] of input.factions.entries()) {
    const path = `$.factions[${index}]`
    if (!faction || !nonEmptyText(faction.factionId) || !nonEmptyText(faction.name)) {
      return err(failure('INVALID_STATE', 'Faction id and name must be non-empty strings.', path))
    }
    if (factionIds.has(faction.factionId)) {
      return err(failure('DUPLICATE_FACTION', `Faction ${faction.factionId} is declared more than once.`, `${path}.factionId`))
    }
    const memberIds = sortedUniqueStrings(faction.partyIds)
    if (memberIds === undefined) {
      return err(failure('DUPLICATE_PARTY', 'Faction partyIds must contain unique non-empty party ids.', `${path}.partyIds`))
    }
    factionIds.add(faction.factionId)
    for (const memberId of memberIds) {
      const party = parties.find((candidate) => candidate.partyId === memberId)
      if (party === undefined) {
        return err(failure('UNKNOWN_PARTY', `Faction ${faction.factionId} references unknown party ${memberId}.`, `${path}.partyIds`))
      }
      if (party.factionId !== faction.factionId) {
        return err(failure('PARTY_FACTION_MISMATCH', `Party ${memberId} does not belong to faction ${faction.factionId}.`, `${path}.partyIds`))
      }
      if (memberships.has(memberId)) {
        return err(failure('DUPLICATE_PARTY', `Party ${memberId} belongs to more than one faction.`, `${path}.partyIds`))
      }
      memberships.add(memberId)
    }
    factions.push({ factionId: faction.factionId, name: faction.name, partyIds: memberIds })
  }

  for (const party of parties) {
    if (!factionIds.has(party.factionId)) {
      return err(failure('UNKNOWN_FACTION', `Party ${party.partyId} references unknown faction ${party.factionId}.`, '$.parties'))
    }
    if (!memberships.has(party.partyId)) {
      return err(failure('MISSING_FACTION_MEMBER', `Party ${party.partyId} is missing from its faction membership.`, '$.factions'))
    }
  }

  return ok(freezeState({
    totalSeats: input.totalSeats,
    parties: parties.sort(compareIds),
    factions: factions.sort((left, right) => compareStrings(left.factionId, right.factionId)),
    coalitions: [],
    cabinets: [],
  }))
}

export interface ProposeCoalitionInput {
  readonly coalitionId: string
  readonly proposerPartyId: string
  readonly partyIds: readonly string[]
}

export function proposeCoalition(
  state: CoalitionState,
  input: ProposeCoalitionInput,
): Result<MutationResult> {
  const parties = sortedUniqueStrings(input.partyIds)
  if (parties === undefined) {
    const duplicate = new Set(input.partyIds).size !== input.partyIds.length
    return err(failure(duplicate ? 'DUPLICATE_PARTY' : 'INVALID_COALITION', 'Coalition partyIds must be unique non-empty strings.', '$.partyIds'))
  }
  if (parties.length < 2) {
    return err(failure('INVALID_COALITION', 'A coalition must contain at least two parties.', '$.partyIds'))
  }
  if (!isCoalitionId(input.coalitionId)) {
    return err(failure('INVALID_COALITION', 'Coalition id must be a non-empty string.', '$.coalitionId'))
  }
  const knownParties = partyMap(state)
  for (const partyId of parties) {
    if (!knownParties.has(partyId)) {
      return err(failure('UNKNOWN_PARTY', `Coalition references unknown party ${partyId}.`, '$.partyIds'))
    }
  }
  if (!knownParties.has(input.proposerPartyId)) {
    return err(failure('UNKNOWN_PARTY', `Unknown proposer party ${input.proposerPartyId}.`, '$.proposerPartyId'))
  }
  if (!parties.includes(input.proposerPartyId)) {
    return err(failure('PROPOSER_NOT_MEMBER', 'The proposer must be a member of the coalition.', '$.proposerPartyId'))
  }
  if (coalitionMap(state).has(input.coalitionId)) {
    return err(failure('DUPLICATE_COALITION', `Coalition ${input.coalitionId} already exists.`, '$.coalitionId'))
  }

  const coalition: Coalition = {
    coalitionId: input.coalitionId,
    proposerPartyId: input.proposerPartyId,
    partyIds: parties,
    acceptedPartyIds: [],
    status: 'proposed',
  }
  const nextState = freezeState({ ...state, coalitions: [...state.coalitions, coalition].sort((left, right) => compareStrings(left.coalitionId, right.coalitionId)) })
  return ok({
    state: nextState,
    effects: [{ type: 'coalition-proposed', coalitionId: coalition.coalitionId, partyIds: coalition.partyIds }],
  })
}

export interface AcceptCoalitionInput {
  readonly coalitionId: string
  readonly partyId: string
}

export function acceptCoalition(
  state: CoalitionState,
  input: AcceptCoalitionInput,
): Result<MutationResult> {
  const coalition = coalitionMap(state).get(input.coalitionId)
  if (coalition === undefined) {
    return err(failure('COALITION_NOT_FOUND', `Coalition ${input.coalitionId} does not exist.`, '$.coalitionId'))
  }
  if (coalition.status === 'accepted') {
    return err(failure('COALITION_NOT_ACCEPTED', 'Coalition has already been fully accepted.', '$.coalitionId'))
  }
  if (!coalition.partyIds.includes(input.partyId)) {
    return err(failure('PARTY_NOT_MEMBER', `Party ${input.partyId} is not a coalition member.`, '$.partyId'))
  }
  if (coalition.acceptedPartyIds.includes(input.partyId)) {
    return err(failure('ALREADY_ACCEPTED', `Party ${input.partyId} has already accepted the coalition.`, '$.partyId'))
  }

  const acceptedPartyIds = [...coalition.acceptedPartyIds, input.partyId].sort(compareStrings)
  const accepted = acceptedPartyIds.length === coalition.partyIds.length
  const replacement: Coalition = {
    ...coalition,
    acceptedPartyIds,
    status: accepted ? 'accepted' : 'proposed',
  }
  const nextState = replaceCoalition(state, replacement)
  return ok({
    state: nextState,
    effects: [{
      type: 'coalition-accepted',
      coalitionId: input.coalitionId,
      partyId: input.partyId,
      accepted,
    }],
  })
}

export interface AllocateCabinetSeatsInput {
  readonly coalitionId: string
  readonly cabinetSize: number
  readonly seatsByParty: readonly CabinetSeatAllocation[]
}

export function allocateCabinetSeats(
  state: CoalitionState,
  input: AllocateCabinetSeatsInput,
): Result<CabinetAllocationResult> {
  const coalition = coalitionMap(state).get(input.coalitionId)
  if (coalition === undefined) {
    return err(failure('COALITION_NOT_FOUND', `Coalition ${input.coalitionId} does not exist.`, '$.coalitionId'))
  }
  if (coalition.status !== 'accepted') {
    return err(failure('COALITION_NOT_ACCEPTED', 'Cabinet seats require a fully accepted coalition.', '$.coalitionId'))
  }
  if (state.cabinets.some((cabinet) => cabinet.coalitionId === input.coalitionId)) {
    return err(failure('DUPLICATE_CABINET', `Cabinet for ${input.coalitionId} already exists.`, '$.coalitionId'))
  }
  if (!isSafeNonNegativeInteger(input.cabinetSize) || input.cabinetSize > state.totalSeats) {
    return err(failure('INVALID_CABINET', 'cabinetSize must be a non-negative integer no greater than totalSeats.', '$.cabinetSize'))
  }
  if (!Array.isArray(input.seatsByParty)) {
    return err(failure('INVALID_CABINET', 'seatsByParty must be an array.', '$.seatsByParty'))
  }

  const members = new Set(coalition.partyIds)
  const parties = partyMap(state)
  const allocationIds = new Set<string>()
  const allocations: CabinetSeatAllocation[] = []
  let allocatedTotal = 0
  for (const [index, allocation] of input.seatsByParty.entries()) {
    const path = `$.seatsByParty[${index}]`
    if (!allocation || !nonEmptyText(allocation.partyId)) {
      return err(failure('INVALID_CABINET', 'Each cabinet allocation needs a partyId.', path))
    }
    if (allocationIds.has(allocation.partyId)) {
      return err(failure('DUPLICATE_PARTY', `Cabinet party ${allocation.partyId} is listed more than once.`, `${path}.partyId`))
    }
    if (!members.has(allocation.partyId)) {
      return err(failure('PARTY_NOT_MEMBER', `Party ${allocation.partyId} is not in the governing coalition.`, `${path}.partyId`))
    }
    if (!isSafeNonNegativeInteger(allocation.seats)) {
      return err(failure('INVALID_CABINET', 'Cabinet seats must be a non-negative safe integer.', `${path}.seats`))
    }
    const party = parties.get(allocation.partyId)
    if (party === undefined) {
      return err(failure('UNKNOWN_PARTY', `Unknown party ${allocation.partyId}.`, `${path}.partyId`))
    }
    if (allocation.seats > party.seats) {
      return err(failure('CABINET_SEAT_OVERFLOW', `Cabinet allocation exceeds parliamentary seats for ${allocation.partyId}.`, `${path}.seats`))
    }
    allocationIds.add(allocation.partyId)
    allocatedTotal += allocation.seats
    if (!Number.isSafeInteger(allocatedTotal)) {
      return err(failure('INVALID_CABINET', 'Cabinet seat total exceeds safe integer bounds.', '$.seatsByParty'))
    }
    allocations.push({ partyId: allocation.partyId, seats: allocation.seats })
  }
  if (allocatedTotal !== input.cabinetSize) {
    return err(failure('SEAT_CONSERVATION', 'Cabinet allocations must conserve the requested cabinet seat total.', '$.seatsByParty'))
  }

  const cabinet: Cabinet = {
    coalitionId: input.coalitionId,
    totalSeats: input.cabinetSize,
    seatsByParty: allocations.sort((left, right) => compareStrings(left.partyId, right.partyId)),
  }
  const nextState = freezeState({ ...state, cabinets: [...state.cabinets, cabinet].sort((left, right) => compareStrings(left.coalitionId, right.coalitionId)) })
  return ok({
    state: nextState,
    cabinet,
    effects: [{
      type: 'cabinet-seats-allocated',
      coalitionId: cabinet.coalitionId,
      totalSeats: cabinet.totalSeats,
      seatsByParty: cabinet.seatsByParty,
    }],
  })
}

export function calculateParliamentarySupport(
  state: CoalitionState,
  partyIds: readonly string[],
): ParliamentarySupport {
  const sortedIds = sortedUniqueStrings(partyIds)
  if (sortedIds === undefined) throw new RangeError('Support partyIds must be unique non-empty strings.')
  const parties = partyMap(state)
  let seats = 0
  for (const partyId of sortedIds) {
    const party = parties.get(partyId)
    if (party === undefined) throw new RangeError(`Unknown party ${partyId}.`)
    seats += party.seats
  }
  const support = state.totalSeats === 0
    ? 0
    : Number((BigInt(seats) * BigInt(BASIS_POINTS_MAX)) / BigInt(state.totalSeats))
  return {
    partyIds: sortedIds,
    seats,
    totalSeats: state.totalSeats,
    support: basisPoints(Math.min(BASIS_POINTS_MAX, support)),
    hasMajority: state.totalSeats > 0 && BigInt(seats) * 2n > BigInt(state.totalSeats),
  }
}

function weightedConfidence(state: CoalitionState, partyIds: readonly string[]): BasisPoints {
  const parties = partyMap(state)
  let seats = 0
  let weighted = 0n
  for (const partyId of partyIds) {
    const party = parties.get(partyId)
    if (party === undefined) throw new RangeError(`Unknown party ${partyId}.`)
    seats += party.seats
    weighted += BigInt(party.seats) * BigInt(party.confidence)
  }
  if (seats === 0) return basisPoints(0)
  return basisPoints(Number(weighted / BigInt(seats)))
}

export function calculateGovernmentStability(input: GovernmentStabilityInput): GovernmentStability {
  const governingPartyIds = sortedUniqueStrings(input.governingPartyIds)
  const supportingPartyIds = sortedUniqueStrings(input.supportingPartyIds ?? [])
  if (governingPartyIds === undefined || governingPartyIds.length === 0) {
    throw new RangeError('governingPartyIds must contain unique non-empty party ids.')
  }
  if (supportingPartyIds === undefined) {
    throw new RangeError('supportingPartyIds must contain unique non-empty party ids.')
  }
  const governingSet = new Set(governingPartyIds)
  for (const partyId of supportingPartyIds) {
    if (governingSet.has(partyId)) throw new RangeError(`Party ${partyId} cannot be both governing and supporting.`)
  }
  const supportedPartyIds = [...governingPartyIds, ...supportingPartyIds].sort(compareStrings)
  const support = calculateParliamentarySupport(input.state, supportedPartyIds)
  const confidence = input.confidence === undefined
    ? weightedConfidence(input.state, supportedPartyIds)
    : basisPoints(input.confidence)
  const stability = basisPoints(Math.floor((support.support * confidence) / BASIS_POINTS_MAX))
  return {
    governingPartyIds,
    supportingPartyIds,
    supportedPartyIds,
    supportSeats: support.seats,
    totalSeats: support.totalSeats,
    support: support.support,
    confidence,
    stability,
    hasMajority: support.hasMajority,
    confidencePassed: confidence >= basisPoints(BASIS_POINTS_MAX / 2),
  }
}

export const MAX_BASIS_POINTS = BASIS_POINTS_MAX
export const MAX_SAFE_SEATS = MAX_SAFE_INTEGER
