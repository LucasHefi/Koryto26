/**
 * Pure, deterministic integrity mechanics for the simulation.
 *
 * This package models simulated lobbying, patronage, funding and relationships.
 * Simulated records carry the explicit `SIMULATED` marker; they are mechanics,
 * not allegations or claims about real people.
 */

export const INTEGRITY_SCHEMA_VERSION = 1 as const
export const SIMULATION_LABEL = 'SIMULATED' as const
const MAX_SAFE_INTEGER = 9_007_199_254_740_991

export type ActorId = string & { readonly __entity: 'integrity-actor-id' }
export type ActionId = string & { readonly __entity: 'integrity-action-id' }
export type RelationshipId = string & { readonly __entity: 'integrity-relationship-id' }
export type FundingSourceId = string & { readonly __entity: 'integrity-funding-source-id' }
export type CurrencyAmount = number & { readonly __unit: 'integrity-currency' }
export type RelationshipStrength = number & { readonly __unit: 'integrity-strength-basis-points' }

export type ActorKind = 'person' | 'official' | 'institution' | 'interest-group' | 'party'
export type IntegrityActionKind = 'lobbying' | 'patronage' | 'funding'
export type IntegrityClassification = 'legal' | 'illegal' | 'unclassified'
export type IntegrityMode = 'simulated' | 'observed'
export type RelationshipKind = IntegrityActionKind | 'personal' | 'institutional' | 'influence'
export type IntegrityActionStatus = 'proposed' | 'offered' | 'accepted' | 'rejected' | 'expired'

export interface IntegrityActor {
  readonly actorId: ActorId | string
  readonly label: string
  readonly kind: ActorKind
  /** True for a fixture/simulation actor; this is not a real-person claim. */
  readonly fictional: boolean
}

export type ProvenanceKind = 'simulation' | 'declared' | 'public-record' | 'direct-observation'

export interface ProvenanceRecord {
  readonly provenanceId: string
  readonly kind: ProvenanceKind
  readonly reference: string
  readonly note?: string
}

export interface FundingSource {
  readonly sourceId: FundingSourceId | string
  readonly ownerActorId: ActorId | string
  readonly label: string
  readonly balance: CurrencyAmount | number
  readonly provenance: readonly ProvenanceRecord[]
  readonly mode: IntegrityMode
  readonly simulationLabel?: typeof SIMULATION_LABEL
}

export interface ActorAccount {
  readonly actorId: ActorId | string
  readonly balance: CurrencyAmount | number
}

export interface FundingInstruction {
  readonly sourceId: FundingSourceId | string
  readonly amount: CurrencyAmount | number
  readonly provenance?: readonly ProvenanceRecord[]
}

export interface IntegrityAction {
  readonly actionId: ActionId | string
  readonly kind: IntegrityActionKind
  readonly proposerId: ActorId | string
  readonly targetId: ActorId | string
  readonly description: string
  readonly classification: IntegrityClassification
  /** A rule-pack label, never an implicit accusation. */
  readonly classificationBasis: string
  readonly mode: IntegrityMode
  readonly simulationLabel?: typeof SIMULATION_LABEL
  readonly status: IntegrityActionStatus
  readonly proposedAtTick: number
  readonly offeredAtTick?: number
  readonly resolvedAtTick?: number
  readonly expiresAtTick: number
  readonly offeredBy?: ActorId | string
  readonly resolvedBy?: ActorId | string
  readonly funding?: FundingInstruction & { readonly provenance: readonly ProvenanceRecord[] }
}

export interface RelationshipEdge {
  readonly relationshipId: RelationshipId | string
  readonly fromActorId: ActorId | string
  readonly toActorId: ActorId | string
  readonly kind: RelationshipKind
  readonly strength: RelationshipStrength | number
  readonly mode: IntegrityMode
  readonly simulationLabel?: typeof SIMULATION_LABEL
  readonly atTick: number
}

interface AuditBase {
  readonly eventId: string
  readonly sequence: number
  readonly atTick: number
  readonly mode: IntegrityMode
  readonly simulationLabel?: typeof SIMULATION_LABEL
}

export type IntegrityAuditEvent =
  | (AuditBase & { readonly type: 'proposed'; readonly actionId: string; readonly actionKind: IntegrityActionKind })
  | (AuditBase & { readonly type: 'offered'; readonly actionId: string; readonly actorId: string })
  | (AuditBase & { readonly type: 'accepted'; readonly actionId: string; readonly actorId: string })
  | (AuditBase & { readonly type: 'rejected'; readonly actionId: string; readonly actorId: string })
  | (AuditBase & { readonly type: 'expired'; readonly actionId: string })
  | (AuditBase & {
      readonly type: 'funds-transferred'
      readonly actionId: string
      readonly sourceId: string
      readonly fromActorId: string
      readonly toActorId: string
      readonly amount: CurrencyAmount | number
      readonly provenance: readonly ProvenanceRecord[]
    })
  | (AuditBase & {
      readonly type: 'relationship-added'
      readonly relationshipId: string
      readonly fromActorId: string
      readonly toActorId: string
      readonly relationshipKind: RelationshipKind
    })

export interface IntegrityState {
  readonly schemaVersion: typeof INTEGRITY_SCHEMA_VERSION
  readonly actors: readonly IntegrityActor[]
  readonly fundingSources: readonly FundingSource[]
  readonly accounts: readonly ActorAccount[]
  readonly actions: readonly IntegrityAction[]
  readonly relationships: readonly RelationshipEdge[]
  readonly audit: readonly IntegrityAuditEvent[]
  readonly nextAuditSequence: number
}

export type IntegrityErrorCode =
  | 'INVALID_RECORD' | 'INVALID_TICK' | 'INVALID_AMOUNT' | 'INVALID_STRENGTH'
  | 'INVALID_SIMULATION_LABEL' | 'DUPLICATE_ACTOR' | 'DUPLICATE_ACTION'
  | 'DUPLICATE_RELATIONSHIP' | 'DUPLICATE_FUNDING_SOURCE' | 'UNKNOWN_ACTOR'
  | 'UNKNOWN_ACTION' | 'UNKNOWN_FUNDING_SOURCE' | 'UNAUTHORIZED'
  | 'INVALID_LIFECYCLE' | 'INSUFFICIENT_FUNDS' | 'FUNDING_SOURCE_UNAUTHORIZED'
  | 'FUNDING_CONSERVATION' | 'INVALID_PROVENANCE' | 'INVALID_GRAPH'

export interface IntegrityError {
  readonly code: IntegrityErrorCode
  readonly message: string
  readonly path?: string
}

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: IntegrityError }

export interface IntegrityMutationResult {
  readonly state: IntegrityState
  readonly auditEvents: readonly IntegrityAuditEvent[]
  readonly events: readonly IntegrityAuditEvent[]
}

export interface IntegrityActionMutationResult extends IntegrityMutationResult {
  readonly action: IntegrityAction
}

export interface IntegrityRelationshipMutationResult extends IntegrityMutationResult {
  readonly relationship: RelationshipEdge
}

export interface CreateIntegrityStateInput {
  readonly actors: readonly IntegrityActor[]
  readonly fundingSources?: readonly FundingSource[]
  readonly accounts?: readonly ActorAccount[]
  readonly relationships?: readonly RelationshipEdge[]
}

export interface ProposeIntegrityActionInput {
  readonly actionId: string
  readonly kind: IntegrityActionKind
  readonly proposerId: string
  readonly targetId: string
  readonly description: string
  readonly classification: IntegrityClassification
  readonly classificationBasis: string
  readonly mode: IntegrityMode
  readonly simulationLabel?: typeof SIMULATION_LABEL
  readonly expiresAtTick: number
  readonly atTick: number
  readonly funding?: FundingInstruction
}

export interface ActionActorInput {
  readonly actionId: string
  readonly actorId: string
  readonly atTick: number
}

export interface ExpireActionInput {
  readonly actionId: string
  readonly atTick: number
}

export interface AddRelationshipInput {
  readonly relationshipId: string
  readonly fromActorId: string
  readonly toActorId: string
  readonly kind: RelationshipKind
  readonly strength: number
  readonly mode: IntegrityMode
  readonly simulationLabel?: typeof SIMULATION_LABEL
  readonly atTick: number
}

interface AuditInput {
  readonly type: IntegrityAuditEvent['type']
  readonly atTick: number
  readonly mode: IntegrityMode
  readonly simulationLabel?: typeof SIMULATION_LABEL
  readonly actionId?: string
  readonly actionKind?: IntegrityActionKind
  readonly actorId?: string
  readonly sourceId?: string
  readonly fromActorId?: string
  readonly toActorId?: string
  readonly amount?: CurrencyAmount | number
  readonly provenance?: readonly ProvenanceRecord[]
  readonly relationshipId?: string
  readonly relationshipKind?: RelationshipKind
}

function ok<T>(value: T): Result<T> { return { ok: true, value } }
function fail(code: IntegrityErrorCode, message: string, path?: string): Result<never> {
  return { ok: false, error: path === undefined ? { code, message } : { code, message, path } }
}
function compareStrings(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0 }
function isNonEmptyString(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0 }
function isSafeNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_SAFE_INTEGER
}
function isValidId(value: unknown): value is string { return isNonEmptyString(value) && value.length <= 128 }
function isMode(value: unknown): value is IntegrityMode { return value === 'simulated' || value === 'observed' }
function validateSimulationLabel(mode: IntegrityMode, label: unknown): boolean {
  return mode === 'observed' ? label === undefined : label === SIMULATION_LABEL
}
function validateMode(mode: unknown, label: unknown, path = '$'): IntegrityError | undefined {
  if (!isMode(mode)) return { code: 'INVALID_RECORD', message: 'mode must be simulated or observed.', path }
  if (!validateSimulationLabel(mode, label)) {
    return { code: 'INVALID_SIMULATION_LABEL', message: mode === 'simulated'
      ? `Simulated mechanics require the literal ${SIMULATION_LABEL} label.`
      : 'Observed records must not carry a simulation label.', path: `${path}.simulationLabel` }
  }
  return undefined
}
function validateProvenance(items: readonly ProvenanceRecord[] | undefined): boolean {
  if (!Array.isArray(items) || items.length === 0) return false
  const ids = new Set<string>()
  return items.every((item) => {
    if (!item || !isValidId(item.provenanceId) || !isNonEmptyString(item.reference)) return false
    if (item.kind !== 'simulation' && item.kind !== 'declared' && item.kind !== 'public-record' && item.kind !== 'direct-observation') return false
    if (ids.has(item.provenanceId)) return false
    ids.add(item.provenanceId)
    return item.note === undefined || typeof item.note === 'string'
  })
}
function freezeProvenance(items: readonly ProvenanceRecord[]): readonly ProvenanceRecord[] {
  return Object.freeze(items.map((item) => Object.freeze({ ...item })))
}
function freezeAction(action: IntegrityAction): IntegrityAction {
  if (action.funding === undefined) return Object.freeze({ ...action })
  return Object.freeze({ ...action, funding: Object.freeze({ ...action.funding, provenance: freezeProvenance(action.funding.provenance) }) })
}
function freezeState(input: IntegrityState): IntegrityState {
  const actors = Object.freeze(input.actors.map((actor) => Object.freeze({ ...actor })))
  const fundingSources = Object.freeze(input.fundingSources.map((source) => Object.freeze({ ...source, provenance: freezeProvenance(source.provenance) })))
  const accounts = Object.freeze(input.accounts.map((account) => Object.freeze({ ...account })))
  const actions = Object.freeze(input.actions.map(freezeAction))
  const relationships = Object.freeze(input.relationships.map((relationship) => Object.freeze({ ...relationship })))
  const audit = Object.freeze(input.audit.map((event) => Object.freeze({
    ...event,
    ...('provenance' in event ? { provenance: freezeProvenance(event.provenance) } : {}),
  })))
  return Object.freeze({ ...input, actors, fundingSources, accounts, actions, relationships, audit })
}
function sortBy<T>(items: readonly T[], key: (item: T) => string): T[] {
  return [...items].sort((left, right) => compareStrings(key(left), key(right)))
}
function actorMap(state: IntegrityState): Map<string, IntegrityActor> {
  return new Map(state.actors.map((actor) => [String(actor.actorId), actor]))
}
function actionMap(state: IntegrityState): Map<string, IntegrityAction> {
  return new Map(state.actions.map((action) => [String(action.actionId), action]))
}
function sourceMap(state: IntegrityState): Map<string, FundingSource> {
  return new Map(state.fundingSources.map((source) => [String(source.sourceId), source]))
}
function actorIssue(state: IntegrityState, actorId: string, path: string): IntegrityError | undefined {
  return actorMap(state).has(actorId) ? undefined : { code: 'UNKNOWN_ACTOR', message: `Unknown actor ${actorId}.`, path }
}
function audit(state: IntegrityState, input: AuditInput): { readonly state: IntegrityState; readonly event: IntegrityAuditEvent } {
  const sequence = state.nextAuditSequence
  const { type, atTick, mode, simulationLabel, ...details } = input
  const event = Object.freeze({
    ...details,
    type,
    atTick,
    mode,
    ...(simulationLabel === undefined ? {} : { simulationLabel }),
    sequence,
    eventId: `audit:${String(sequence).padStart(10, '0')}`,
  }) as IntegrityAuditEvent
  return { state: freezeState({ ...state, audit: [...state.audit, event], nextAuditSequence: sequence + 1 }), event }
}
function result<T extends IntegrityMutationResult>(state: IntegrityState, events: readonly IntegrityAuditEvent[], extra: Omit<T, 'state' | 'events' | 'auditEvents'>): T {
  return { ...extra, state, auditEvents: events, events } as unknown as T
}
function replaceAction(state: IntegrityState, action: IntegrityAction): IntegrityState {
  return freezeState({ ...state, actions: sortBy(state.actions.map((item) => String(item.actionId) === String(action.actionId) ? action : item), (item) => String(item.actionId)) })
}
function actionMutation(state: IntegrityState, action: IntegrityAction, input: AuditInput): IntegrityActionMutationResult {
  const audited = audit(replaceAction(state, action), input)
  return result<IntegrityActionMutationResult>(audited.state, [audited.event], { action })
}
function emptyState(): IntegrityState {
  return { schemaVersion: INTEGRITY_SCHEMA_VERSION, actors: [], fundingSources: [], accounts: [], actions: [], relationships: [], audit: [], nextAuditSequence: 1 }
}

export function isCurrencyAmount(value: unknown): value is CurrencyAmount { return isSafeNonNegativeInteger(value) }
export function currencyAmount(value: number): CurrencyAmount {
  if (!isCurrencyAmount(value)) throw new RangeError('Currency amount must be a non-negative safe integer.')
  return value
}
export function isRelationshipStrength(value: unknown): value is RelationshipStrength {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000
}
export function relationshipStrength(value: number): RelationshipStrength {
  if (!isRelationshipStrength(value)) throw new RangeError('Relationship strength must be an integer from 0 through 10,000.')
  return value
}

export function createIntegrityState(input: CreateIntegrityStateInput): Result<IntegrityState> {
  if (!input || !Array.isArray(input.actors)) return fail('INVALID_RECORD', 'actors must be an array.', '$.actors')
  const actorIds = new Set<string>()
  const actors: IntegrityActor[] = []
  for (const [index, actor] of input.actors.entries()) {
    const path = `$.actors[${index}]`
    if (!actor || !isValidId(actor.actorId) || !isNonEmptyString(actor.label) || typeof actor.fictional !== 'boolean' || !['person', 'official', 'institution', 'interest-group', 'party'].includes(actor.kind)) return fail('INVALID_RECORD', 'Actor id, label, kind, and fictional flag are required.', path)
    if (actorIds.has(actor.actorId)) return fail('DUPLICATE_ACTOR', `Actor ${actor.actorId} is declared more than once.`, `${path}.actorId`)
    actorIds.add(actor.actorId)
    actors.push({ actorId: actor.actorId, label: actor.label, kind: actor.kind, fictional: actor.fictional })
  }
  const known = (actorId: string, path: string) => actorIds.has(actorId) ? undefined : { code: 'UNKNOWN_ACTOR' as const, message: `Unknown actor ${actorId}.`, path }

  const sourceIds = new Set<string>()
  const fundingSources: FundingSource[] = []
  for (const [index, source] of (input.fundingSources ?? []).entries()) {
    const path = `$.fundingSources[${index}]`
    if (!source || !isValidId(source.sourceId) || !isValidId(source.ownerActorId) || !isNonEmptyString(source.label) || !isCurrencyAmount(source.balance) || !validateProvenance(source.provenance)) return fail('INVALID_RECORD', 'Funding source requires id, owner, label, balance, and provenance.', path)
    if (sourceIds.has(source.sourceId)) return fail('DUPLICATE_FUNDING_SOURCE', `Funding source ${source.sourceId} is declared more than once.`, `${path}.sourceId`)
    const ownerError = known(source.ownerActorId, `${path}.ownerActorId`)
    if (ownerError) return fail(ownerError.code, ownerError.message, ownerError.path)
    const modeError = validateMode(source.mode, source.simulationLabel, path)
    if (modeError) return fail(modeError.code, modeError.message, modeError.path)
    sourceIds.add(source.sourceId)
    fundingSources.push({ sourceId: source.sourceId, ownerActorId: source.ownerActorId, label: source.label, balance: source.balance, provenance: freezeProvenance(source.provenance), mode: source.mode, ...(source.mode === 'simulated' ? { simulationLabel: SIMULATION_LABEL } : {}) })
  }

  const accountIds = new Set<string>()
  const accounts: ActorAccount[] = []
  for (const [index, account] of (input.accounts ?? []).entries()) {
    const path = `$.accounts[${index}]`
    if (!account || !isValidId(account.actorId) || !isCurrencyAmount(account.balance)) return fail('INVALID_AMOUNT', 'Account actorId and non-negative balance are required.', path)
    if (accountIds.has(account.actorId)) return fail('DUPLICATE_ACTOR', `Account ${account.actorId} is declared more than once.`, `${path}.actorId`)
    const actorError = known(account.actorId, `${path}.actorId`)
    if (actorError) return fail(actorError.code, actorError.message, actorError.path)
    accountIds.add(account.actorId)
    accounts.push({ actorId: account.actorId, balance: account.balance })
  }

  const relationshipIds = new Set<string>()
  const relationships: RelationshipEdge[] = []
  for (const [index, edge] of (input.relationships ?? []).entries()) {
    const path = `$.relationships[${index}]`
    if (!edge || !isValidId(edge.relationshipId) || !isValidId(edge.fromActorId) || !isValidId(edge.toActorId) || !['lobbying', 'patronage', 'funding', 'personal', 'institutional', 'influence'].includes(edge.kind) || !isRelationshipStrength(edge.strength) || !isSafeNonNegativeInteger(edge.atTick)) return fail('INVALID_GRAPH', 'Relationship fields are invalid.', path)
    if (relationshipIds.has(edge.relationshipId)) return fail('DUPLICATE_RELATIONSHIP', `Relationship ${edge.relationshipId} is declared more than once.`, `${path}.relationshipId`)
    const fromError = known(edge.fromActorId, `${path}.fromActorId`)
    if (fromError) return fail(fromError.code, fromError.message, fromError.path)
    const toError = known(edge.toActorId, `${path}.toActorId`)
    if (toError) return fail(toError.code, toError.message, toError.path)
    const modeError = validateMode(edge.mode, edge.simulationLabel, path)
    if (modeError) return fail(modeError.code, modeError.message, modeError.path)
    relationshipIds.add(edge.relationshipId)
    relationships.push({ relationshipId: edge.relationshipId, fromActorId: edge.fromActorId, toActorId: edge.toActorId, kind: edge.kind, strength: edge.strength, mode: edge.mode, ...(edge.mode === 'simulated' ? { simulationLabel: SIMULATION_LABEL } : {}), atTick: edge.atTick })
  }

  return ok(freezeState({ schemaVersion: INTEGRITY_SCHEMA_VERSION, actors: sortBy(actors, (item) => String(item.actorId)), fundingSources: sortBy(fundingSources, (item) => String(item.sourceId)), accounts: sortBy(accounts, (item) => String(item.actorId)), actions: [], relationships: sortBy(relationships, (item) => String(item.relationshipId)), audit: [], nextAuditSequence: 1 }))
}

export function proposeIntegrityAction(state: IntegrityState, input: ProposeIntegrityActionInput): Result<IntegrityActionMutationResult> {
  if (!input || !isValidId(input.actionId) || !isValidId(input.proposerId) || !isValidId(input.targetId) || !isNonEmptyString(input.description) || !isNonEmptyString(input.classificationBasis)) return fail('INVALID_RECORD', 'Action identifiers, description, and classificationBasis are required.')
  if (!['lobbying', 'patronage', 'funding'].includes(input.kind) || !['legal', 'illegal', 'unclassified'].includes(input.classification)) return fail('INVALID_RECORD', 'Action kind or classification is invalid.')
  if (!isSafeNonNegativeInteger(input.atTick) || !isSafeNonNegativeInteger(input.expiresAtTick) || input.expiresAtTick <= input.atTick) return fail('INVALID_TICK', 'expiresAtTick must be greater than atTick.', '$.expiresAtTick')
  const modeError = validateMode(input.mode, input.simulationLabel)
  if (modeError) return fail(modeError.code, modeError.message, modeError.path)
  const proposerError = actorIssue(state, input.proposerId, '$.proposerId')
  if (proposerError) return fail(proposerError.code, proposerError.message, proposerError.path)
  const targetError = actorIssue(state, input.targetId, '$.targetId')
  if (targetError) return fail(targetError.code, targetError.message, targetError.path)
  if (actionMap(state).has(input.actionId)) return fail('DUPLICATE_ACTION', `Action ${input.actionId} already exists.`, '$.actionId')

  let funding: IntegrityAction['funding']
  if (input.funding !== undefined) {
    if (input.kind !== 'funding') return fail('INVALID_RECORD', 'Funding instructions are only valid for funding actions.', '$.funding')
    if (!isValidId(input.funding.sourceId) || !isCurrencyAmount(input.funding.amount) || input.funding.amount <= 0) return fail('INVALID_AMOUNT', 'Funding source and amount must be positive.', '$.funding')
    const source = sourceMap(state).get(input.funding.sourceId)
    if (!source) return fail('UNKNOWN_FUNDING_SOURCE', `Unknown funding source ${input.funding.sourceId}.`, '$.funding.sourceId')
    if (String(source.ownerActorId) !== input.proposerId) return fail('FUNDING_SOURCE_UNAUTHORIZED', 'Only the funding source owner may propose a transfer.', '$.funding.sourceId')
    const provenance = input.funding.provenance ?? source.provenance
    if (!validateProvenance(provenance)) return fail('INVALID_PROVENANCE', 'Funding provenance must contain unique valid records.', '$.funding.provenance')
    funding = { sourceId: input.funding.sourceId, amount: input.funding.amount, provenance: freezeProvenance(provenance) }
  } else if (input.kind === 'funding') return fail('INVALID_RECORD', 'Funding actions require a funding instruction.', '$.funding')

  const action: IntegrityAction = freezeAction({ actionId: input.actionId, kind: input.kind, proposerId: input.proposerId, targetId: input.targetId, description: input.description, classification: input.classification, classificationBasis: input.classificationBasis, mode: input.mode, ...(input.mode === 'simulated' ? { simulationLabel: SIMULATION_LABEL } : {}), status: 'proposed', proposedAtTick: input.atTick, expiresAtTick: input.expiresAtTick, ...(funding === undefined ? {} : { funding }) })
  const withAction = freezeState({ ...state, actions: sortBy([...state.actions, action], (item) => String(item.actionId)) })
  const audited = audit(withAction, { type: 'proposed', actionId: input.actionId, actionKind: input.kind, atTick: input.atTick, mode: input.mode, ...(input.mode === 'simulated' ? { simulationLabel: SIMULATION_LABEL } : {}) })
  return ok(result<IntegrityActionMutationResult>(audited.state, [audited.event], { action }))
}

function lifecycleAuthorization(action: IntegrityAction, actorId: string, role: 'proposer' | 'target'): IntegrityError | undefined {
  const expected = role === 'proposer' ? String(action.proposerId) : String(action.targetId)
  return actorId === expected ? undefined : { code: 'UNAUTHORIZED', message: `Only the ${role} may perform this lifecycle transition.`, path: '$.actorId' }
}

export function offerIntegrityAction(state: IntegrityState, input: ActionActorInput): Result<IntegrityActionMutationResult> {
  const action = actionMap(state).get(input.actionId)
  if (!action) return fail('UNKNOWN_ACTION', `Action ${input.actionId} does not exist.`, '$.actionId')
  if (action.status !== 'proposed') return fail('INVALID_LIFECYCLE', 'Only proposed actions may be offered.', '$.actionId')
  if (!isSafeNonNegativeInteger(input.atTick) || input.atTick >= action.expiresAtTick) return fail('INVALID_LIFECYCLE', 'An action cannot be offered at or after expiry.', '$.atTick')
  const authorization = lifecycleAuthorization(action, input.actorId, 'proposer')
  if (authorization) return fail(authorization.code, authorization.message, authorization.path)
  const next = freezeAction({ ...action, status: 'offered', offeredAtTick: input.atTick, offeredBy: input.actorId })
  return ok(actionMutation(state, next, { type: 'offered', actionId: input.actionId, actorId: input.actorId, atTick: input.atTick, mode: action.mode, ...(action.mode === 'simulated' ? { simulationLabel: SIMULATION_LABEL } : {}) }))
}

export function acceptIntegrityAction(state: IntegrityState, input: ActionActorInput): Result<IntegrityActionMutationResult> {
  return resolveIntegrityAction(state, input, 'accepted')
}
export function rejectIntegrityAction(state: IntegrityState, input: ActionActorInput): Result<IntegrityActionMutationResult> {
  return resolveIntegrityAction(state, input, 'rejected')
}

function resolveIntegrityAction(state: IntegrityState, input: ActionActorInput, resolution: 'accepted' | 'rejected'): Result<IntegrityActionMutationResult> {
  const action = actionMap(state).get(input.actionId)
  if (!action) return fail('UNKNOWN_ACTION', `Action ${input.actionId} does not exist.`, '$.actionId')
  if (action.status !== 'offered') return fail('INVALID_LIFECYCLE', 'Only offered actions may be resolved.', '$.actionId')
  if (!isSafeNonNegativeInteger(input.atTick) || input.atTick >= action.expiresAtTick || input.atTick < (action.offeredAtTick ?? action.proposedAtTick)) return fail('INVALID_LIFECYCLE', 'Resolution tick is outside the action lifecycle.', '$.atTick')
  const authorization = lifecycleAuthorization(action, input.actorId, 'target')
  if (authorization) return fail(authorization.code, authorization.message, authorization.path)
  if (resolution === 'accepted' && action.funding) {
    const source = sourceMap(state).get(String(action.funding.sourceId))
    if (!source) return fail('UNKNOWN_FUNDING_SOURCE', `Unknown funding source ${action.funding.sourceId}.`, '$.funding.sourceId')
    if (source.balance < action.funding.amount) return fail('INSUFFICIENT_FUNDS', 'Funding source balance is insufficient.', '$.funding.amount')
  }

  const nextAction = freezeAction({ ...action, status: resolution, resolvedAtTick: input.atTick, resolvedBy: input.actorId })
  const actionResult = actionMutation(state, nextAction, { type: resolution, actionId: input.actionId, actorId: input.actorId, atTick: input.atTick, mode: action.mode, ...(action.mode === 'simulated' ? { simulationLabel: SIMULATION_LABEL } : {}) })
  let nextState = actionResult.state
  const events: IntegrityAuditEvent[] = [...actionResult.auditEvents]

  if (resolution === 'accepted' && action.funding) {
    const sourceId = String(action.funding.sourceId)
    const targetId = String(action.targetId)
    const source = sourceMap(nextState).get(sourceId)
    if (!source) return fail('UNKNOWN_FUNDING_SOURCE', `Unknown funding source ${sourceId}.`, '$.funding.sourceId')
    const amount = action.funding.amount
    const accounts: ActorAccount[] = nextState.accounts.some((account) => String(account.actorId) === targetId)
      ? nextState.accounts.map((account) => String(account.actorId) === targetId ? { ...account, balance: account.balance + amount } : account)
      : [...nextState.accounts, { actorId: targetId, balance: amount }]
    const sources = nextState.fundingSources.map((candidate) => String(candidate.sourceId) === sourceId ? { ...candidate, balance: candidate.balance - amount } : candidate)
    const beforeTotal = nextState.fundingSources.reduce((sum, item) => sum + item.balance, 0) + nextState.accounts.reduce((sum, item) => sum + item.balance, 0)
    const afterTotal = sources.reduce((sum, item) => sum + item.balance, 0) + accounts.reduce((sum, item) => sum + item.balance, 0)
    if (beforeTotal !== afterTotal) return fail('FUNDING_CONSERVATION', 'Funding transfer must conserve total currency.', '$.funding.amount')
    const transferred = audit(freezeState({ ...nextState, fundingSources: sources, accounts: sortBy(accounts, (item) => String(item.actorId)) }), { type: 'funds-transferred', actionId: input.actionId, sourceId, fromActorId: String(source.ownerActorId), toActorId: targetId, amount, provenance: action.funding.provenance, atTick: input.atTick, mode: action.mode, ...(action.mode === 'simulated' ? { simulationLabel: SIMULATION_LABEL } : {}) })
    nextState = transferred.state
    events.push(transferred.event)
  }
  const finalAction = nextState.actions.find((item) => String(item.actionId) === input.actionId) ?? nextAction
  return ok({ state: nextState, action: finalAction, auditEvents: events, events })
}

export function expireIntegrityAction(state: IntegrityState, input: ExpireActionInput): Result<IntegrityActionMutationResult> {
  const action = actionMap(state).get(input.actionId)
  if (!action) return fail('UNKNOWN_ACTION', `Action ${input.actionId} does not exist.`, '$.actionId')
  if (action.status !== 'proposed' && action.status !== 'offered') return fail('INVALID_LIFECYCLE', 'Only open actions may expire.', '$.actionId')
  if (!isSafeNonNegativeInteger(input.atTick) || input.atTick < action.expiresAtTick) return fail('INVALID_LIFECYCLE', 'Action expiry occurs at expiresAtTick or later.', '$.atTick')
  const next = freezeAction({ ...action, status: 'expired', resolvedAtTick: input.atTick })
  return ok(actionMutation(state, next, { type: 'expired', actionId: input.actionId, atTick: input.atTick, mode: action.mode, ...(action.mode === 'simulated' ? { simulationLabel: SIMULATION_LABEL } : {}) }))
}

export function expireIntegrityActions(state: IntegrityState, atTick: number): Result<IntegrityMutationResult> {
  if (!isSafeNonNegativeInteger(atTick)) return fail('INVALID_TICK', 'atTick must be a non-negative safe integer.', '$.atTick')
  let current = state
  const events: IntegrityAuditEvent[] = []
  const candidates = state.actions.filter((action) => (action.status === 'proposed' || action.status === 'offered') && action.expiresAtTick <= atTick).sort((left, right) => left.expiresAtTick - right.expiresAtTick || compareStrings(String(left.actionId), String(right.actionId)))
  for (const action of candidates) {
    const expired = expireIntegrityAction(current, { actionId: String(action.actionId), atTick })
    if (!expired.ok) return expired
    current = expired.value.state
    events.push(...expired.value.auditEvents)
  }
  return ok({ state: current, auditEvents: events, events })
}

export function addRelationship(state: IntegrityState, input: AddRelationshipInput): Result<IntegrityRelationshipMutationResult> {
  if (!input || !isValidId(input.relationshipId) || !isValidId(input.fromActorId) || !isValidId(input.toActorId) || !['lobbying', 'patronage', 'funding', 'personal', 'institutional', 'influence'].includes(input.kind)) return fail('INVALID_GRAPH', 'Relationship identifiers and kind are required.')
  if (!isRelationshipStrength(input.strength)) return fail('INVALID_STRENGTH', 'Relationship strength must be an integer from 0 through 10,000.', '$.strength')
  if (!isSafeNonNegativeInteger(input.atTick)) return fail('INVALID_TICK', 'atTick must be a non-negative safe integer.', '$.atTick')
  const modeError = validateMode(input.mode, input.simulationLabel)
  if (modeError) return fail(modeError.code, modeError.message, modeError.path)
  const fromError = actorIssue(state, input.fromActorId, '$.fromActorId')
  if (fromError) return fail(fromError.code, fromError.message, fromError.path)
  const toError = actorIssue(state, input.toActorId, '$.toActorId')
  if (toError) return fail(toError.code, toError.message, toError.path)
  if (state.relationships.some((edge) => String(edge.relationshipId) === input.relationshipId)) return fail('DUPLICATE_RELATIONSHIP', `Relationship ${input.relationshipId} already exists.`, '$.relationshipId')
  const relationship: RelationshipEdge = Object.freeze({ relationshipId: input.relationshipId, fromActorId: input.fromActorId, toActorId: input.toActorId, kind: input.kind, strength: input.strength, mode: input.mode, ...(input.mode === 'simulated' ? { simulationLabel: SIMULATION_LABEL } : {}), atTick: input.atTick })
  const withRelationship = freezeState({ ...state, relationships: sortBy([...state.relationships, relationship], (item) => String(item.relationshipId)) })
  const audited = audit(withRelationship, { type: 'relationship-added', relationshipId: input.relationshipId, fromActorId: input.fromActorId, toActorId: input.toActorId, relationshipKind: input.kind, atTick: input.atTick, mode: input.mode, ...(input.mode === 'simulated' ? { simulationLabel: SIMULATION_LABEL } : {}) })
  return ok(result<IntegrityRelationshipMutationResult>(audited.state, [audited.event], { relationship }))
}

export function getRelationshipsFrom(state: IntegrityState, actorId: string): readonly RelationshipEdge[] { return state.relationships.filter((edge) => String(edge.fromActorId) === actorId) }
export function getRelationshipsTo(state: IntegrityState, actorId: string): readonly RelationshipEdge[] { return state.relationships.filter((edge) => String(edge.toActorId) === actorId) }
export function getRelatedActors(state: IntegrityState, actorId: string): readonly string[] {
  const related = new Set<string>()
  for (const edge of state.relationships) {
    if (String(edge.fromActorId) === actorId) related.add(String(edge.toActorId))
    if (String(edge.toActorId) === actorId) related.add(String(edge.fromActorId))
  }
  return [...related].sort(compareStrings)
}
export function getIntegrityAudit(state: IntegrityState): readonly IntegrityAuditEvent[] {
  return [...state.audit].sort((left, right) => left.sequence - right.sequence || compareStrings(left.eventId, right.eventId))
}

export const proposeLobbying = proposeIntegrityAction
export const proposePatronage = proposeIntegrityAction
export const proposeFunding = proposeIntegrityAction
export const offerAction = offerIntegrityAction
export const acceptAction = acceptIntegrityAction
export const rejectAction = rejectIntegrityAction
export const expireAction = expireIntegrityAction
