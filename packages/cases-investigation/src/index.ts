/**
 * Pure, typed domain mechanics for simulated leads, journalism, investigations,
 * cases, and court proceedings. This package never establishes real-world truth:
 * every evidence item must resolve to explicit provenance and carries uncertainty.
 */

export const CASES_INVESTIGATION_SCHEMA_VERSION = 1 as const
export const REDACTED_STATEMENT = '[REDACTED]' as const

export type Uncertainty = 'none' | 'low' | 'medium' | 'high' | 'unknown'
export type EvidenceKind = 'lead' | 'article' | 'investigation' | 'case'
export type ClaimKind = 'observation' | 'allegation' | 'finding' | 'procedure'
export type SourceKind = 'official' | 'public-record' | 'journalistic' | 'direct-observation' | 'anonymous' | 'generated-test'
export type SourceTrust = 'verified' | 'corroborated' | 'unverified' | 'test-only'

export type LeadStage = 'new' | 'triaged' | 'corroborating' | 'promoted' | 'dismissed' | 'expired'
export type ArticleStage = 'pitched' | 'reported' | 'edited' | 'published' | 'retracted' | 'withdrawn'
export type InvestigationStage = 'lead' | 'opened' | 'active' | 'paused' | 'referred' | 'closed'
export type CaseStage = 'intake' | 'investigating' | 'referred' | 'charged' | 'in-court' | 'appealed' | 'resolved' | 'closed'
export type LegalStatus = 'unclassified' | 'alleged' | 'under-investigation' | 'not-charged' | 'charged' | 'acquitted' | 'convicted' | 'dismissed' | 'appealed'
export type CourtState = 'not-filed' | 'filed' | 'hearing' | 'trial' | 'judgment' | 'appealed' | 'closed'

export interface ProvenanceRecord {
  readonly provenanceId: string
  readonly sourceKind: SourceKind
  readonly locator: string
  readonly label: string
  readonly acquiredAt: string
  readonly trust: SourceTrust
  readonly note?: string
}

export interface EvidenceItem {
  readonly evidenceId: string
  readonly kind: EvidenceKind
  /** Simulated labels are encouraged; this package makes no claim about a real subject. */
  readonly subject: string
  readonly statement: string
  readonly uncertainty: Uncertainty
  readonly provenanceIds: readonly string[]
  readonly disclosed: boolean
  readonly expiresAt: number
  readonly observedAtTick?: number
  readonly publishedAt?: string
  readonly claimKind?: ClaimKind
  readonly redacted?: boolean
}

export interface LeadRecord {
  readonly leadId: string
  readonly stage: LeadStage
  readonly evidenceIds: readonly string[]
}

export interface ArticleRecord {
  readonly articleId: string
  readonly stage: ArticleStage
  readonly evidenceIds: readonly string[]
}

export interface InvestigationRecord {
  readonly investigationId: string
  readonly stage: InvestigationStage
  readonly evidenceIds: readonly string[]
}

export interface CaseEvent {
  readonly eventId: string
  readonly sequence: number
  readonly type:
    | 'evidence-appended'
    | 'evidence-disclosed'
    | 'evidence-redacted'
    | 'lead-stage-changed'
    | 'article-stage-changed'
    | 'investigation-stage-changed'
    | 'case-stage-changed'
    | 'legal-status-changed'
    | 'court-state-changed'
  readonly atTick: number
  readonly subjectId: string
  readonly from?: string
  readonly to?: string
  readonly evidenceIds?: readonly string[]
  readonly provenanceIds?: readonly string[]
}

export interface CaseState {
  readonly schemaVersion: typeof CASES_INVESTIGATION_SCHEMA_VERSION
  readonly caseId: string
  readonly provenance: readonly ProvenanceRecord[]
  readonly evidence: readonly EvidenceItem[]
  readonly leads: readonly LeadRecord[]
  readonly articles: readonly ArticleRecord[]
  readonly investigations: readonly InvestigationRecord[]
  readonly caseStage: CaseStage
  readonly legalStatus: LegalStatus
  readonly courtState: CourtState
  readonly events: readonly CaseEvent[]
  readonly nextSequence: number
}

export type ErrorCode =
  | 'INVALID_RECORD'
  | 'INVALID_TICK'
  | 'DUPLICATE_ID'
  | 'MISSING_PROVENANCE'
  | 'INVALID_PROVENANCE'
  | 'UNSUPPORTED_CLAIM'
  | 'UNKNOWN_EVIDENCE'
  | 'UNKNOWN_LEAD'
  | 'UNKNOWN_ARTICLE'
  | 'UNKNOWN_INVESTIGATION'
  | 'INVALID_STAGE'
  | 'IMPOSSIBLE_TRANSITION'
  | 'NO_EVIDENCE'
  | 'EXPIRED_EVIDENCE'
  | 'INVALID_DISCLOSURE'
  | 'ALREADY_DISCLOSED'
  | 'NO_REDACTIONS_APPLIED'
  | 'LEGAL_STATUS_CONFLICT'
  | 'COURT_STATE_CONFLICT'

export interface DomainError {
  readonly code: ErrorCode
  readonly message: string
  readonly path?: string
}

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: DomainError }

export interface MutationResult {
  readonly state: CaseState
  readonly events: readonly CaseEvent[]
}

export interface CreateCaseStateInput {
  readonly caseId: string
  readonly provenance: readonly ProvenanceRecord[]
}

export interface StageTransitionInput {
  readonly from: string
  readonly to: string
  readonly atTick: number
  readonly supportingEvidenceIds: readonly string[]
}

export interface EntityTransitionInput extends StageTransitionInput {
  readonly leadId?: string
  readonly articleId?: string
  readonly investigationId?: string
}

export interface CaseStageTransitionInput extends StageTransitionInput {
  readonly caseId: string
}

export interface StatusTransitionInput {
  readonly from: LegalStatus
  readonly to: LegalStatus
  readonly atTick: number
  readonly supportingEvidenceIds: readonly string[]
}

export interface CourtTransitionInput {
  readonly from: CourtState
  readonly to: CourtState
  readonly atTick: number
  readonly supportingEvidenceIds: readonly string[]
}

export interface EvidenceDisclosureInput {
  readonly evidenceId: string
  readonly atTick: number
}

function ok<T>(value: T): Result<T> { return { ok: true, value } }
function fail(code: ErrorCode, message: string, path?: string): Result<never> {
  return { ok: false, error: path === undefined ? { code, message } : { code, message, path } }
}
function compare(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0 }
function nonEmpty(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0 }
function plainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
function onlyKeys(value: object, allowed: readonly string[]): boolean {
  const allowedKeys = new Set(allowed)
  return Object.keys(value).every((key) => allowedKeys.has(key))
}
function safeTick(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function validIso(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value))
}
function clone<T>(value: T): T { return value }
function freeze<T>(value: T): T { return Object.freeze(value) }

function isFailure<T>(result: Result<T>): result is { readonly ok: false; readonly error: DomainError } {
  return result.ok === false
}

function validateProvenance(item: ProvenanceRecord, path: string): DomainError | undefined {
  if (!plainRecord(item) || !onlyKeys(item, ['provenanceId', 'sourceKind', 'locator', 'label', 'acquiredAt', 'trust', 'note'])) {
    return { code: 'INVALID_PROVENANCE', message: 'Provenance contains an unsupported field.', path }
  }
  if (!nonEmpty(item.provenanceId) || !nonEmpty(item.locator) || !nonEmpty(item.label) || !validIso(item.acquiredAt)) {
    return { code: 'INVALID_PROVENANCE', message: 'Provenance requires a non-empty id, label, locator, and ISO acquisition time.', path }
  }
  const sourceKinds: readonly SourceKind[] = ['official', 'public-record', 'journalistic', 'direct-observation', 'anonymous', 'generated-test']
  const trusts: readonly SourceTrust[] = ['verified', 'corroborated', 'unverified', 'test-only']
  if (!sourceKinds.includes(item.sourceKind) || !trusts.includes(item.trust)) {
    return { code: 'INVALID_PROVENANCE', message: 'Unsupported provenance kind or trust level.', path }
  }
  if (item.sourceKind === 'generated-test' && (!item.locator.startsWith('fixture://') || item.trust !== 'test-only')) {
    return { code: 'INVALID_PROVENANCE', message: 'Generated test provenance must be test-only and use a fixture:// locator.', path }
  }
  return undefined
}

function validUncertainty(value: unknown): value is Uncertainty {
  return value === 'none' || value === 'low' || value === 'medium' || value === 'high' || value === 'unknown'
}

function normalizeState(input: {
  readonly caseId: string
  readonly provenance: readonly ProvenanceRecord[]
}): CaseState {
  return freezeCaseState({
    schemaVersion: CASES_INVESTIGATION_SCHEMA_VERSION,
    caseId: input.caseId,
    provenance: freeze(input.provenance.map((item) => freeze({ ...item }))),
    evidence: freeze([]),
    leads: freeze([]),
    articles: freeze([]),
    investigations: freeze([]),
    caseStage: 'intake',
    legalStatus: 'unclassified',
    courtState: 'not-filed',
    events: freeze([]),
    nextSequence: 1,
  })
}

function freezeCaseState(state: CaseState): CaseState {
  return freeze({
    ...state,
    provenance: freeze(state.provenance.map((item) => freeze({ ...item }))),
    evidence: freeze(state.evidence.map((item) => freeze({ ...item, provenanceIds: freeze([...item.provenanceIds]) }))),
    leads: freeze(state.leads.map((item) => freeze({ ...item, evidenceIds: freeze([...item.evidenceIds]) }))),
    articles: freeze(state.articles.map((item) => freeze({ ...item, evidenceIds: freeze([...item.evidenceIds]) }))),
    investigations: freeze(state.investigations.map((item) => freeze({ ...item, evidenceIds: freeze([...item.evidenceIds]) }))),
    events: freeze(state.events.map((item) => freeze({
      ...item,
      ...(item.evidenceIds === undefined ? {} : { evidenceIds: freeze([...item.evidenceIds]) }),
      ...(item.provenanceIds === undefined ? {} : { provenanceIds: freeze([...item.provenanceIds]) }),
    }))),
  })
}

export function createCaseState(input: CreateCaseStateInput): Result<CaseState> {
  if (!nonEmpty(input.caseId)) return fail('INVALID_RECORD', 'Case id must be non-empty.', '$.caseId')
  if (!Array.isArray(input.provenance) || input.provenance.length === 0) return fail('INVALID_PROVENANCE', 'At least one provenance record is required.', '$.provenance')
  const ids = new Set<string>()
  for (let index = 0; index < input.provenance.length; index += 1) {
    const item = input.provenance[index]
    const issue = validateProvenance(item, `$.provenance[${index}]`)
    if (issue) return fail(issue.code, issue.message, issue.path)
    if (ids.has(item.provenanceId)) return fail('DUPLICATE_ID', `Duplicate provenance id ${item.provenanceId}.`, `$.provenance[${index}].provenanceId`)
    ids.add(item.provenanceId)
  }
  return ok(normalizeState(input))
}

function nextEvent(state: CaseState, input: Omit<CaseEvent, 'eventId' | 'sequence'>): { readonly state: CaseState; readonly event: CaseEvent } {
  const event: CaseEvent = freeze({
    ...input,
    eventId: `${state.caseId}:event:${state.nextSequence}`,
    sequence: state.nextSequence,
    ...(input.evidenceIds ? { evidenceIds: freeze([...input.evidenceIds]) } : {}),
    ...(input.provenanceIds ? { provenanceIds: freeze([...input.provenanceIds]) } : {}),
  })
  return { state: freezeCaseState({ ...state, events: [...state.events, event], nextSequence: state.nextSequence + 1 }), event }
}

function withEvent(state: CaseState, input: Omit<CaseEvent, 'eventId' | 'sequence'>): MutationResult {
  const emitted = nextEvent(state, input)
  return { state: emitted.state, events: freeze([emitted.event]) }
}

function evidenceMap(state: CaseState): Map<string, EvidenceItem> {
  return new Map(state.evidence.map((item) => [item.evidenceId, item]))
}

function requireEvidence(state: CaseState, ids: readonly string[], atTick?: number): Result<readonly EvidenceItem[]> {
  if (!Array.isArray(ids) || ids.length === 0) return fail('NO_EVIDENCE', 'A transition requires at least one supporting evidence item.')
  const map = evidenceMap(state)
  const seen = new Set<string>()
  const found: EvidenceItem[] = []
  for (let index = 0; index < ids.length; index += 1) {
    const id = ids[index]
    if (!nonEmpty(id) || seen.has(id)) return fail('UNKNOWN_EVIDENCE', `Invalid or duplicate evidence id ${id}.`, `$.supportingEvidenceIds[${index}]`)
    const item = map.get(id)
    if (!item) return fail('UNKNOWN_EVIDENCE', `Unknown evidence ${id}.`, `$.supportingEvidenceIds[${index}]`)
    if (atTick !== undefined && atTick >= item.expiresAt) return fail('EXPIRED_EVIDENCE', `Evidence ${id} has expired at tick ${item.expiresAt}.`, `$.supportingEvidenceIds[${index}]`)
    seen.add(id)
    found.push(item)
  }
  return ok(freeze(found))
}

function validateTransitionInput(input: StageTransitionInput): DomainError | undefined {
  if (!nonEmpty(input.from) || !nonEmpty(input.to) || input.from === input.to) return { code: 'IMPOSSIBLE_TRANSITION', message: 'A stage transition must change to a distinct non-empty stage.' }
  if (!safeTick(input.atTick)) return { code: 'INVALID_TICK', message: 'Transition tick must be a non-negative safe integer.' }
  if (!Array.isArray(input.supportingEvidenceIds)) return { code: 'NO_EVIDENCE', message: 'Supporting evidence ids must be an array.' }
  return undefined
}

const LEAD_TRANSITIONS: Readonly<Record<LeadStage, readonly LeadStage[]>> = {
  new: ['triaged'],
  triaged: ['corroborating', 'dismissed', 'expired'],
  corroborating: ['promoted', 'dismissed', 'expired'],
  promoted: [], dismissed: [], expired: [],
}
const ARTICLE_TRANSITIONS: Readonly<Record<ArticleStage, readonly ArticleStage[]>> = {
  pitched: ['reported', 'withdrawn'],
  reported: ['edited', 'retracted'],
  edited: ['published', 'retracted'],
  published: ['retracted'],
  retracted: [], withdrawn: [],
}
const INVESTIGATION_TRANSITIONS: Readonly<Record<InvestigationStage, readonly InvestigationStage[]>> = {
  lead: ['opened'],
  opened: ['active', 'paused'],
  active: ['paused', 'referred', 'closed'],
  paused: ['active', 'closed'],
  referred: ['closed'],
  closed: [],
}
const CASE_TRANSITIONS: Readonly<Record<CaseStage, readonly CaseStage[]>> = {
  intake: ['investigating'],
  investigating: ['referred', 'charged', 'closed'],
  referred: ['investigating', 'closed'],
  charged: ['in-court', 'closed'],
  'in-court': ['appealed', 'resolved'],
  appealed: ['resolved', 'closed'],
  resolved: ['closed'],
  closed: [],
}

function transitionAllowed<T extends string>(table: Readonly<Record<T, readonly T[]>>, from: string, to: string): boolean {
  const next = table[from as T]
  return next !== undefined && next.indexOf(to as T) >= 0
}

function replaceEvidence(state: CaseState, evidence: EvidenceItem): CaseState {
  return freezeCaseState({ ...state, evidence: state.evidence.map((item) => item.evidenceId === evidence.evidenceId ? freeze({ ...evidence, provenanceIds: freeze([...evidence.provenanceIds]) }) : item) })
}

export function appendEvidence(state: CaseState, item: EvidenceItem): Result<MutationResult> {
  if (!plainRecord(item) || !onlyKeys(item, ['evidenceId', 'kind', 'subject', 'statement', 'uncertainty', 'provenanceIds', 'disclosed', 'expiresAt', 'observedAtTick', 'publishedAt', 'claimKind', 'redacted'])) {
    return fail('INVALID_RECORD', 'Evidence contains an unsupported field.')
  }
  if (!nonEmpty(item.evidenceId) || !nonEmpty(item.subject) || !nonEmpty(item.statement)) return fail('INVALID_RECORD', 'Evidence id, subject, and statement must be non-empty.')
  if (!validUncertainty(item.uncertainty) || !safeTick(item.expiresAt)) return fail('INVALID_RECORD', 'Evidence uncertainty or expiry is invalid.')
  if (item.observedAtTick !== undefined && !safeTick(item.observedAtTick)) return fail('INVALID_TICK', 'Evidence observation tick is invalid.')
  if (item.publishedAt !== undefined && !validIso(item.publishedAt)) return fail('INVALID_RECORD', 'Published time must be an ISO timestamp.')
  if (state.evidence.some((existing) => existing.evidenceId === item.evidenceId)) return fail('DUPLICATE_ID', `Evidence ${item.evidenceId} already exists.`)
  if (!Array.isArray(item.provenanceIds) || item.provenanceIds.length === 0) return fail('MISSING_PROVENANCE', 'Evidence must reference at least one provenance record.')
  const sourceIds = new Set(state.provenance.map((source) => source.provenanceId))
  const uniqueSources = new Set<string>()
  for (let index = 0; index < item.provenanceIds.length; index += 1) {
    const id = item.provenanceIds[index]
    if (!nonEmpty(id) || uniqueSources.has(id) || !sourceIds.has(id)) return fail('MISSING_PROVENANCE', `Evidence provenance ${id} does not resolve uniquely.`, `$.provenanceIds[${index}]`)
    uniqueSources.add(id)
  }
  const accusation = /\b(committed a crime|is guilty|guilty of|criminal|stole|fraud)\b/i.test(item.statement)
  if ((item.uncertainty === 'none' && item.provenanceIds.length < 2) || (accusation && item.claimKind !== 'allegation')) {
    return fail('UNSUPPORTED_CLAIM', 'Claim is not supported as a bounded observation or allegation; keep uncertainty explicit and provide provenance.')
  }
  const evidence: EvidenceItem = freeze({ ...item, disclosed: item.disclosed === true, redacted: false, provenanceIds: freeze([...item.provenanceIds]) })
  const emitted = nextEvent(state, {
    type: 'evidence-appended',
    atTick: item.observedAtTick ?? 0,
    subjectId: item.evidenceId,
    evidenceIds: [item.evidenceId],
    provenanceIds: item.provenanceIds,
  })
  const nextState: CaseState = freezeCaseState({
    ...emitted.state,
    evidence: [...emitted.state.evidence, evidence].sort((left, right) => compare(left.evidenceId, right.evidenceId)),
  })
  return ok({ state: nextState, events: freeze([emitted.event]) })
}

export function discloseEvidence(state: CaseState, input: EvidenceDisclosureInput): Result<MutationResult> {
  if (!safeTick(input.atTick)) return fail('INVALID_TICK', 'Disclosure tick must be a non-negative safe integer.')
  const item = state.evidence.find((candidate) => candidate.evidenceId === input.evidenceId)
  if (!item) return fail('UNKNOWN_EVIDENCE', `Unknown evidence ${input.evidenceId}.`)
  if (item.redacted === true || input.atTick >= item.expiresAt) return fail('EXPIRED_EVIDENCE', `Evidence ${input.evidenceId} is not disclosable at tick ${input.atTick}.`)
  if (item.disclosed) return fail('ALREADY_DISCLOSED', `Evidence ${input.evidenceId} is already publicly disclosed.`)
  const next = replaceEvidence(state, { ...item, disclosed: true })
  return ok(withEvent(next, {
    type: 'evidence-disclosed',
    atTick: input.atTick,
    subjectId: input.evidenceId,
    evidenceIds: [input.evidenceId],
    provenanceIds: item.provenanceIds,
  }))
}

export function redactExpiredEvidence(state: CaseState, atTick: number): Result<MutationResult> {
  if (!safeTick(atTick)) return fail('INVALID_TICK', 'Redaction tick must be a non-negative safe integer.')
  let next = state
  let redactedCount = 0
  for (const item of state.evidence) {
    if (!item.redacted && atTick >= item.expiresAt) {
      const redacted = replaceEvidence(next, { ...item, statement: REDACTED_STATEMENT, redacted: true })
      const emitted = nextEvent(redacted, {
        type: 'evidence-redacted',
        atTick,
        subjectId: item.evidenceId,
        evidenceIds: [item.evidenceId],
        provenanceIds: item.provenanceIds,
      })
      next = emitted.state
      redactedCount += 1
    }
  }
  if (redactedCount === 0) return fail('NO_REDACTIONS_APPLIED', `No evidence expired at tick ${atTick}.`)
  return ok({ state: next, events: freeze(next.events.slice(state.events.length)) })
}

function transitionLeadRecord(state: CaseState, input: EntityTransitionInput): Result<MutationResult> {
  const leadId = input.leadId
  if (!nonEmpty(leadId)) return fail('INVALID_RECORD', 'Lead id is required.')
  const issue = validateTransitionInput(input)
  if (issue) return fail(issue.code, issue.message, issue.path)
  if (!transitionAllowed(LEAD_TRANSITIONS, input.from, input.to)) return fail('IMPOSSIBLE_TRANSITION', `Lead cannot transition from ${input.from} to ${input.to}.`)
  const evidence = requireEvidence(state, input.supportingEvidenceIds, input.atTick)
  if (isFailure(evidence)) return fail(evidence.error.code, evidence.error.message, evidence.error.path)
  const existing = state.leads.find((lead) => lead.leadId === leadId)
  if (existing && existing.stage !== input.from) return fail('INVALID_STAGE', `Lead ${leadId} is ${existing.stage}, not ${input.from}.`)
  if (!existing && input.from !== 'new') return fail('UNKNOWN_LEAD', `Unknown lead ${leadId}.`)
  const record: LeadRecord = freeze({ leadId, stage: input.to as LeadStage, evidenceIds: freeze([...input.supportingEvidenceIds]) })
  const emitted = nextEvent(state, { type: 'lead-stage-changed', atTick: input.atTick, subjectId: leadId, from: input.from, to: input.to, evidenceIds: input.supportingEvidenceIds })
  const leads = existing ? state.leads.map((lead) => lead.leadId === leadId ? record : lead) : [...state.leads, record]
  return ok({ state: freezeCaseState({ ...emitted.state, leads: leads.sort((left, right) => compare(left.leadId, right.leadId)) }), events: freeze([emitted.event]) })
}

export function transitionLead(state: CaseState, input: EntityTransitionInput & { readonly leadId: string }): Result<MutationResult> {
  return transitionLeadRecord(state, input)
}

function transitionArticleRecord(state: CaseState, input: EntityTransitionInput): Result<MutationResult> {
  const articleId = input.articleId
  if (!nonEmpty(articleId)) return fail('INVALID_RECORD', 'Article id is required.')
  const issue = validateTransitionInput(input)
  if (issue) return fail(issue.code, issue.message, issue.path)
  if (!transitionAllowed(ARTICLE_TRANSITIONS, input.from, input.to)) return fail('IMPOSSIBLE_TRANSITION', `Article cannot transition from ${input.from} to ${input.to}.`)
  const evidence = requireEvidence(state, input.supportingEvidenceIds, input.atTick)
  if (isFailure(evidence)) return fail(evidence.error.code, evidence.error.message, evidence.error.path)
  const existing = state.articles.find((article) => article.articleId === articleId)
  if (existing && existing.stage !== input.from) return fail('INVALID_STAGE', `Article ${articleId} is ${existing.stage}, not ${input.from}.`)
  if (!existing && input.from !== 'pitched') return fail('UNKNOWN_ARTICLE', `Unknown article ${articleId}.`)
  const record: ArticleRecord = freeze({ articleId, stage: input.to as ArticleStage, evidenceIds: freeze([...input.supportingEvidenceIds]) })
  const emitted = nextEvent(state, { type: 'article-stage-changed', atTick: input.atTick, subjectId: articleId, from: input.from, to: input.to, evidenceIds: input.supportingEvidenceIds })
  const articles = existing ? state.articles.map((article) => article.articleId === articleId ? record : article) : [...state.articles, record]
  return ok({ state: freezeCaseState({ ...emitted.state, articles: articles.sort((left, right) => compare(left.articleId, right.articleId)) }), events: freeze([emitted.event]) })
}

export function transitionArticle(state: CaseState, input: EntityTransitionInput & { readonly articleId: string }): Result<MutationResult> {
  return transitionArticleRecord(state, input)
}

function transitionInvestigationRecord(state: CaseState, input: EntityTransitionInput): Result<MutationResult> {
  const investigationId = input.investigationId
  if (!nonEmpty(investigationId)) return fail('INVALID_RECORD', 'Investigation id is required.')
  const issue = validateTransitionInput(input)
  if (issue) return fail(issue.code, issue.message, issue.path)
  if (!transitionAllowed(INVESTIGATION_TRANSITIONS, input.from, input.to)) return fail('IMPOSSIBLE_TRANSITION', `Investigation cannot transition from ${input.from} to ${input.to}.`)
  const evidence = requireEvidence(state, input.supportingEvidenceIds, input.atTick)
  if (isFailure(evidence)) return fail(evidence.error.code, evidence.error.message, evidence.error.path)
  const existing = state.investigations.find((investigation) => investigation.investigationId === investigationId)
  if (existing && existing.stage !== input.from) return fail('INVALID_STAGE', `Investigation ${investigationId} is ${existing.stage}, not ${input.from}.`)
  if (!existing && input.from !== 'lead') return fail('UNKNOWN_INVESTIGATION', `Unknown investigation ${investigationId}.`)
  const record: InvestigationRecord = freeze({ investigationId, stage: input.to as InvestigationStage, evidenceIds: freeze([...input.supportingEvidenceIds]) })
  const emitted = nextEvent(state, { type: 'investigation-stage-changed', atTick: input.atTick, subjectId: investigationId, from: input.from, to: input.to, evidenceIds: input.supportingEvidenceIds })
  const investigations = existing ? state.investigations.map((item) => item.investigationId === investigationId ? record : item) : [...state.investigations, record]
  return ok({ state: freezeCaseState({ ...emitted.state, investigations: investigations.sort((left, right) => compare(left.investigationId, right.investigationId)) }), events: freeze([emitted.event]) })
}

export function transitionInvestigation(state: CaseState, input: EntityTransitionInput & { readonly investigationId: string }): Result<MutationResult> {
  return transitionInvestigationRecord(state, input)
}

export function transitionCase(state: CaseState, input: CaseStageTransitionInput): Result<MutationResult> {
  const issue = validateTransitionInput(input)
  if (issue) return fail(issue.code, issue.message, issue.path)
  if (input.caseId !== state.caseId) return fail('INVALID_RECORD', `Transition targets ${input.caseId}, not ${state.caseId}.`)
  if (!transitionAllowed(CASE_TRANSITIONS, input.from, input.to)) return fail('IMPOSSIBLE_TRANSITION', `Case cannot transition from ${input.from} to ${input.to}.`)
  if (state.caseStage !== input.from) return fail('INVALID_STAGE', `Case is ${state.caseStage}, not ${input.from}.`)
  const evidence = requireEvidence(state, input.supportingEvidenceIds, input.atTick)
  if (isFailure(evidence)) return fail(evidence.error.code, evidence.error.message, evidence.error.path)
  const emitted = nextEvent(state, { type: 'case-stage-changed', atTick: input.atTick, subjectId: state.caseId, from: input.from, to: input.to, evidenceIds: input.supportingEvidenceIds })
  return ok({ state: freezeCaseState({ ...emitted.state, caseStage: input.to as CaseStage }), events: freeze([emitted.event]) })
}

const LEGAL_TRANSITIONS: Readonly<Record<LegalStatus, readonly LegalStatus[]>> = {
  unclassified: ['alleged', 'under-investigation', 'dismissed'],
  alleged: ['under-investigation', 'not-charged', 'dismissed'],
  'under-investigation': ['charged', 'not-charged', 'dismissed'],
  'not-charged': [],
  charged: ['acquitted', 'convicted', 'dismissed', 'appealed'],
  acquitted: ['appealed'],
  convicted: ['appealed'],
  dismissed: [],
  appealed: ['acquitted', 'convicted'],
}

export function transitionLegalStatus(state: CaseState, input: StatusTransitionInput): Result<MutationResult> {
  if (!safeTick(input.atTick)) return fail('INVALID_TICK', 'Legal status tick must be a non-negative safe integer.')
  if (state.legalStatus !== input.from) return fail('LEGAL_STATUS_CONFLICT', `Legal status is ${state.legalStatus}, not ${input.from}.`)
  if (!transitionAllowed(LEGAL_TRANSITIONS, input.from, input.to)) return fail('LEGAL_STATUS_CONFLICT', `Legal status cannot transition from ${input.from} to ${input.to}.`)
  const evidence = requireEvidence(state, input.supportingEvidenceIds, input.atTick)
  if (isFailure(evidence)) return fail(evidence.error.code, evidence.error.message, evidence.error.path)
  const emitted = nextEvent(state, { type: 'legal-status-changed', atTick: input.atTick, subjectId: state.caseId, from: input.from, to: input.to, evidenceIds: input.supportingEvidenceIds })
  return ok({ state: freezeCaseState({ ...emitted.state, legalStatus: input.to }), events: freeze([emitted.event]) })
}

const COURT_TRANSITIONS: Readonly<Record<CourtState, readonly CourtState[]>> = {
  'not-filed': ['filed'],
  filed: ['hearing'],
  hearing: ['trial'],
  trial: ['judgment'],
  judgment: ['appealed', 'closed'],
  appealed: ['judgment', 'closed'],
  closed: [],
}

export function transitionCourt(state: CaseState, input: CourtTransitionInput): Result<MutationResult> {
  if (!safeTick(input.atTick)) return fail('INVALID_TICK', 'Court transition tick must be a non-negative safe integer.')
  if (state.courtState !== input.from) return fail('COURT_STATE_CONFLICT', `Court state is ${state.courtState}, not ${input.from}.`)
  if (!transitionAllowed(COURT_TRANSITIONS, input.from, input.to)) return fail('IMPOSSIBLE_TRANSITION', `Court cannot transition from ${input.from} to ${input.to}.`)
  if (input.from === 'not-filed' && state.legalStatus !== 'charged') return fail('COURT_STATE_CONFLICT', 'A court filing requires a charged legal status.')
  const evidence = requireEvidence(state, input.supportingEvidenceIds, input.atTick)
  if (isFailure(evidence)) return fail(evidence.error.code, evidence.error.message, evidence.error.path)
  const emitted = nextEvent(state, { type: 'court-state-changed', atTick: input.atTick, subjectId: state.caseId, from: input.from, to: input.to, evidenceIds: input.supportingEvidenceIds })
  return ok({ state: freezeCaseState({ ...emitted.state, courtState: input.to }), events: freeze([emitted.event]) })
}

/** Only disclosed, non-redacted evidence inside its retention window is public. */
export function publicEvidenceAt(state: CaseState, atTick: number): Result<readonly EvidenceItem[]> {
  if (!safeTick(atTick)) return fail('INVALID_TICK', 'Public evidence tick must be a non-negative safe integer.')
  return ok(freeze(state.evidence.filter((item) => item.disclosed && !item.redacted && atTick < item.expiresAt)))
}

export const appendCaseEvidence = appendEvidence
export const transitionInvestigationStage = transitionInvestigation
export const transitionCaseStage = transitionCase
export const transitionCourtState = transitionCourt
