export type ActorId = string
export type ObservationId = string
export type BeliefId = string
export type RelationshipId = string
export type MemoryId = string

export type BoundedValue = number & { readonly __type: 'BoundedValue01' }
export type SignedBoundedValue = number & { readonly __type: 'SignedBoundedValue11' }

export type ActorKind = 'person' | 'institution' | 'party' | 'media' | 'interest-group'
export type EvidenceKind =
  | 'public-record'
  | 'direct-observation'
  | 'reported-statement'
  | 'simulation'
  | 'generated-test'

export interface EvidenceSource {
  readonly kind: EvidenceKind
  readonly reference: string
}

export interface ActorIdentity {
  readonly actorId: ActorId
  readonly displayName: string
  readonly kind: ActorKind
  /** True for a simulated actor; this does not assert a real person exists. */
  readonly fictional: boolean
}

export interface ActorRole {
  readonly roleKey: string
  readonly label: string
  readonly evidence: readonly EvidenceSource[]
  readonly observedAt: number
}

export interface ObservedTrait {
  readonly subjectId: ActorId
  readonly traitKey: string
  readonly value: BoundedValue
  readonly evidence: readonly EvidenceSource[]
  readonly observedAt: number
}

export type BeliefBasis = 'observed' | 'simulated'

export interface Belief {
  readonly beliefId: BeliefId
  readonly subjectId: ActorId
  readonly proposition: string
  readonly stance: SignedBoundedValue
  readonly confidence: BoundedValue
  /** Beliefs are explicitly labelled; this is not hidden ground truth. */
  readonly basis: BeliefBasis
  readonly evidence: readonly EvidenceSource[]
  readonly updatedAt: number
}

export interface BeliefState {
  readonly ownerId: ActorId
  readonly beliefs: readonly Belief[]
}

export interface RelationshipEdge {
  readonly relationshipId: RelationshipId
  readonly fromActorId: ActorId
  readonly toActorId: ActorId
  readonly affinity: SignedBoundedValue
  readonly trust: BoundedValue
  readonly influence: BoundedValue
  readonly evidence: readonly EvidenceSource[]
  readonly updatedAt: number
}

export type MemoryKind = 'observation' | 'belief' | 'interaction' | 'role'

export interface MemoryEntry {
  readonly memoryId: MemoryId
  readonly ownerId: ActorId
  readonly kind: MemoryKind
  readonly summary: string
  readonly salience: BoundedValue
  readonly createdAt: number
  readonly sourceObservationId?: ObservationId
  readonly decayedSalience?: number
}

export interface RetentionPolicy {
  readonly halfLifeTicks: number
  readonly forgetBelow: BoundedValue
  readonly maxEntries?: number
}

export interface ActorState {
  readonly identity: ActorIdentity
  readonly roles: readonly ActorRole[]
  readonly observedTraits: readonly ObservedTrait[]
  readonly beliefs: readonly Belief[]
  readonly relationships: readonly RelationshipEdge[]
  readonly memories: readonly MemoryEntry[]
}

export type ActorObservationPayload =
  | {
      readonly kind: 'trait'
      readonly traitKey: string
      readonly value: BoundedValue
    }
  | {
      readonly kind: 'belief'
      readonly beliefId: BeliefId
      readonly proposition: string
      readonly stance: SignedBoundedValue
      readonly confidence: BoundedValue
    }
  | {
      readonly kind: 'relationship'
      readonly relationshipId: RelationshipId
      readonly affinity: SignedBoundedValue
      readonly trust: BoundedValue
      readonly influence: BoundedValue
    }

export interface ActorObservation {
  readonly observationId: ObservationId
  readonly observerId: ActorId
  readonly subjectId: ActorId
  readonly sequence: number
  readonly observedAt: number
  readonly source: EvidenceSource
  readonly payload: ActorObservationPayload
}

export interface ObservationMemoryProposal {
  readonly kind: 'remember-observation'
  readonly orderKey: string
  readonly sourceObservationId: ObservationId
  readonly memory: MemoryEntry
}

export interface TraitUpdateProposal {
  readonly kind: 'upsert-observed-trait'
  readonly orderKey: string
  readonly sourceObservationId: ObservationId
  readonly subjectId: ActorId
  readonly trait: ObservedTrait
}

export interface BeliefUpdateProposal {
  readonly kind: 'upsert-belief'
  readonly orderKey: string
  readonly sourceObservationId: ObservationId
  readonly subjectId: ActorId
  readonly belief: Belief
}

export interface RelationshipUpdateProposal {
  readonly kind: 'upsert-relationship'
  readonly orderKey: string
  readonly sourceObservationId: ObservationId
  readonly relationship: RelationshipEdge
}

export type ActorUpdateProposal =
  | ObservationMemoryProposal
  | TraitUpdateProposal
  | BeliefUpdateProposal
  | RelationshipUpdateProposal

export type ActorValidationCode =
  | 'INVALID_RECORD'
  | 'UNKNOWN_FIELD'
  | 'INVALID_VALUE'
  | 'OUT_OF_RANGE'
  | 'INVALID_SEQUENCE'
  | 'INVALID_SOURCE'

export interface ActorValidationIssue {
  readonly code: ActorValidationCode
  readonly path: string
  readonly message: string
}

export type ActorValidationResult =
  | { readonly valid: true; readonly issues: readonly [] }
  | { readonly valid: false; readonly issues: readonly ActorValidationIssue[] }

const ACTOR_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const MAX_SEQUENCE = Number.MAX_SAFE_INTEGER

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasOnlyFields(record: Record<string, unknown>, fields: readonly string[], path: string): ActorValidationIssue[] {
  const allowed = new Set(fields)
  return Object.keys(record)
    .filter((key) => !allowed.has(key))
    .map((key) => ({
      code: 'UNKNOWN_FIELD' as const,
      path: `${path}.${key}`,
      message: `Unknown field '${key}'.`,
    }))
}

function validRecord(value: unknown): value is Record<string, unknown> {
  return isPlainRecord(value)
}

function isEvidenceKind(value: unknown): value is EvidenceKind {
  return value === 'public-record'
    || value === 'direct-observation'
    || value === 'reported-statement'
    || value === 'simulation'
    || value === 'generated-test'
}

function isActorKind(value: unknown): value is ActorKind {
  return value === 'person'
    || value === 'institution'
    || value === 'party'
    || value === 'media'
    || value === 'interest-group'
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isObservationIdentifier(value: unknown): value is string {
  return isNonEmptyString(value) && ACTOR_ID_PATTERN.test(value)
}

function isPlainEvidence(value: unknown): value is EvidenceSource {
  if (!validRecord(value)) return false
  return isEvidenceKind(value.kind) && isNonEmptyString(value.reference)
}

export function isActorId(value: unknown): value is ActorId {
  return typeof value === 'string' && ACTOR_ID_PATTERN.test(value)
}

export function tryActorId(value: unknown): { readonly ok: true; readonly value: ActorId } | { readonly ok: false; readonly error: string } {
  return isActorId(value)
    ? { ok: true, value }
    : { ok: false, error: 'ActorId must be 1–128 safe identifier characters.' }
}

export function actorId(value: string): ActorId {
  const result = tryActorId(value)
  if (!result.ok) throw new RangeError(result.error)
  return result.value
}

export function isBoundedValue(value: unknown): value is BoundedValue {
  return isFiniteNumber(value) && value >= 0 && value <= 1
}

export function isSignedBoundedValue(value: unknown): value is SignedBoundedValue {
  return isFiniteNumber(value) && value >= -1 && value <= 1
}

export function tryBoundedValue(value: unknown):
  | { readonly ok: true; readonly value: BoundedValue }
  | { readonly ok: false; readonly error: string } {
  return isBoundedValue(value)
    ? { ok: true, value }
    : { ok: false, error: 'Value must be a finite number between 0 and 1.' }
}

export function trySignedBoundedValue(value: unknown):
  | { readonly ok: true; readonly value: SignedBoundedValue }
  | { readonly ok: false; readonly error: string } {
  return isSignedBoundedValue(value)
    ? { ok: true, value }
    : { ok: false, error: 'Value must be a finite number between -1 and 1.' }
}

export function boundedValue(value: number): BoundedValue {
  const result = tryBoundedValue(value)
  if (!result.ok) throw new RangeError(result.error)
  return result.value
}

export function signedBoundedValue(value: number): SignedBoundedValue {
  const result = trySignedBoundedValue(value)
  if (!result.ok) throw new RangeError(result.error)
  return result.value
}

function issue(code: ActorValidationCode, path: string, message: string): ActorValidationIssue {
  return { code, path, message }
}

function validTick(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isSafeInteger(value) && value >= 0 && value <= MAX_SEQUENCE
}

function validateEvidence(value: unknown, path: string): ActorValidationIssue[] {
  if (!Array.isArray(value)) return [issue('INVALID_SOURCE', path, 'Evidence must be an array.')]
  const issues: ActorValidationIssue[] = []
  value.forEach((item, index) => {
    const itemPath = `${path}[${index}]`
    if (!validRecord(item)) {
      issues.push(issue('INVALID_SOURCE', itemPath, 'Evidence must be a plain object.'))
      return
    }
    issues.push(...hasOnlyFields(item, ['kind', 'reference'], itemPath))
    if (typeof item.kind !== 'string' || !['public-record', 'direct-observation', 'reported-statement', 'simulation', 'generated-test'].includes(item.kind)) {
      issues.push(issue('INVALID_SOURCE', `${itemPath}.kind`, 'Evidence kind is not recognised.'))
    }
    if (typeof item.reference !== 'string' || item.reference.length === 0) {
      issues.push(issue('INVALID_SOURCE', `${itemPath}.reference`, 'Evidence reference must be non-empty.'))
    }
  })
  return issues
}

export function validateObservation(value: unknown): ActorValidationResult {
  const issues: ActorValidationIssue[] = []
  if (!validRecord(value)) return { valid: false, issues: [issue('INVALID_RECORD', '$', 'Observation must be a plain object.')] }
  issues.push(...hasOnlyFields(value, ['observationId', 'observerId', 'subjectId', 'sequence', 'observedAt', 'source', 'payload'], '$'))
  for (const field of ['observationId', 'observerId', 'subjectId'] as const) {
    if (!isObservationIdentifier(value[field])) {
      issues.push(issue('INVALID_VALUE', `$.${field}`, `${field} must be a safe non-empty identifier.`))
    }
  }
  if (!validTick(value.sequence)) issues.push(issue('INVALID_SEQUENCE', '$.sequence', 'Sequence must be a non-negative safe integer.'))
  if (!validTick(value.observedAt)) issues.push(issue('INVALID_VALUE', '$.observedAt', 'observedAt must be a non-negative safe integer tick.'))
  if (!validRecord(value.source)) issues.push(issue('INVALID_SOURCE', '$.source', 'source must be a plain object.'))
  else {
    issues.push(...hasOnlyFields(value.source, ['kind', 'reference'], '$.source'))
    if (!isEvidenceKind(value.source.kind)) issues.push(issue('INVALID_SOURCE', '$.source.kind', 'source.kind is not recognised.'))
    if (!isNonEmptyString(value.source.reference)) issues.push(issue('INVALID_SOURCE', '$.source.reference', 'source.reference must be non-empty.'))
  }
  if (!validRecord(value.payload)) {
    issues.push(issue('INVALID_VALUE', '$.payload', 'payload must be a plain object.'))
  } else {
    const payload = value.payload
    if (payload.kind === 'trait') {
      issues.push(...hasOnlyFields(payload, ['kind', 'traitKey', 'value'], '$.payload'))
      if (typeof payload.traitKey !== 'string' || payload.traitKey.length === 0) issues.push(issue('INVALID_VALUE', '$.payload.traitKey', 'traitKey must be non-empty.'))
      if (!isBoundedValue(payload.value)) issues.push(issue('OUT_OF_RANGE', '$.payload.value', 'Trait value must be between 0 and 1.'))
    } else if (payload.kind === 'belief') {
      issues.push(...hasOnlyFields(payload, ['kind', 'beliefId', 'proposition', 'stance', 'confidence'], '$.payload'))
      if (typeof payload.proposition !== 'string' || payload.proposition.length === 0) issues.push(issue('INVALID_VALUE', '$.payload.proposition', 'proposition must be non-empty.'))
      if (!isSignedBoundedValue(payload.stance)) issues.push(issue('OUT_OF_RANGE', '$.payload.stance', 'stance must be between -1 and 1.'))
      if (!isBoundedValue(payload.confidence)) issues.push(issue('OUT_OF_RANGE', '$.payload.confidence', 'confidence must be between 0 and 1.'))
    } else if (payload.kind === 'relationship') {
      issues.push(...hasOnlyFields(payload, ['kind', 'relationshipId', 'affinity', 'trust', 'influence'], '$.payload'))
      if (!isSignedBoundedValue(payload.affinity)) issues.push(issue('OUT_OF_RANGE', '$.payload.affinity', 'affinity must be between -1 and 1.'))
      if (!isBoundedValue(payload.trust)) issues.push(issue('OUT_OF_RANGE', '$.payload.trust', 'trust must be between 0 and 1.'))
      if (!isBoundedValue(payload.influence)) issues.push(issue('OUT_OF_RANGE', '$.payload.influence', 'influence must be between 0 and 1.'))
    } else {
      issues.push(issue('INVALID_VALUE', '$.payload.kind', 'payload.kind must be trait, belief, or relationship.'))
    }
  }
  return issues.length === 0 ? { valid: true, issues: [] } : { valid: false, issues }
}

export function validateActorState(value: unknown): ActorValidationResult {
  if (!validRecord(value)) return { valid: false, issues: [issue('INVALID_RECORD', '$', 'Actor state must be a plain object.')] }
  const issues: ActorValidationIssue[] = []
  issues.push(...hasOnlyFields(value, ['identity', 'roles', 'observedTraits', 'beliefs', 'relationships', 'memories'], '$'))

  if (!validRecord(value.identity)) issues.push(issue('INVALID_RECORD', '$.identity', 'identity must be a plain object.'))
  else {
    issues.push(...hasOnlyFields(value.identity, ['actorId', 'displayName', 'kind', 'fictional'], '$.identity'))
    if (!isActorId(value.identity.actorId)) issues.push(issue('INVALID_VALUE', '$.identity.actorId', 'actorId is invalid.'))
    if (!isNonEmptyString(value.identity.displayName)) issues.push(issue('INVALID_VALUE', '$.identity.displayName', 'displayName must be non-empty.'))
    if (!isActorKind(value.identity.kind)) issues.push(issue('INVALID_VALUE', '$.identity.kind', 'kind is invalid.'))
    if (typeof value.identity.fictional !== 'boolean') issues.push(issue('INVALID_VALUE', '$.identity.fictional', 'fictional must be boolean.'))
  }

  if (Array.isArray(value.roles)) {
    value.roles.forEach((role, index) => {
      const path = `$.roles[${index}]`
      if (!validRecord(role)) {
        issues.push(issue('INVALID_RECORD', path, 'Role must be a plain object.'))
        return
      }
      issues.push(...hasOnlyFields(role, ['roleKey', 'label', 'evidence', 'observedAt'], path))
      if (!isNonEmptyString(role.roleKey)) issues.push(issue('INVALID_VALUE', `${path}.roleKey`, 'roleKey must be non-empty.'))
      if (!isNonEmptyString(role.label)) issues.push(issue('INVALID_VALUE', `${path}.label`, 'label must be non-empty.'))
      if (!validTick(role.observedAt)) issues.push(issue('INVALID_VALUE', `${path}.observedAt`, 'observedAt must be a non-negative safe integer tick.'))
      issues.push(...validateEvidence(role.evidence, `${path}.evidence`))
    })
  } else issues.push(issue('INVALID_VALUE', '$.roles', 'roles must be an array.'))

  if (Array.isArray(value.observedTraits)) {
    value.observedTraits.forEach((trait, index) => {
      const path = `$.observedTraits[${index}]`
      if (!validRecord(trait)) {
        issues.push(issue('INVALID_RECORD', path, 'Trait must be a plain object.'))
        return
      }
      issues.push(...hasOnlyFields(trait, ['subjectId', 'traitKey', 'value', 'evidence', 'observedAt'], path))
      if (!isActorId(trait.subjectId)) issues.push(issue('INVALID_VALUE', `${path}.subjectId`, 'subjectId is invalid.'))
      if (!isNonEmptyString(trait.traitKey)) issues.push(issue('INVALID_VALUE', `${path}.traitKey`, 'traitKey must be non-empty.'))
      if (!isBoundedValue(trait.value)) issues.push(issue('OUT_OF_RANGE', `${path}.value`, 'Trait value must be between 0 and 1.'))
      if (!validTick(trait.observedAt)) issues.push(issue('INVALID_VALUE', `${path}.observedAt`, 'observedAt must be a non-negative safe integer tick.'))
      issues.push(...validateEvidence(trait.evidence, `${path}.evidence`))
    })
  } else issues.push(issue('INVALID_VALUE', '$.observedTraits', 'observedTraits must be an array.'))

  if (Array.isArray(value.beliefs)) {
    value.beliefs.forEach((belief, index) => {
      const path = `$.beliefs[${index}]`
      if (!validRecord(belief)) {
        issues.push(issue('INVALID_RECORD', path, 'Belief must be a plain object.'))
        return
      }
      issues.push(...hasOnlyFields(belief, ['beliefId', 'subjectId', 'proposition', 'stance', 'confidence', 'basis', 'evidence', 'updatedAt'], path))
      if (!isObservationIdentifier(belief.beliefId)) issues.push(issue('INVALID_VALUE', `${path}.beliefId`, 'beliefId is invalid.'))
      if (!isActorId(belief.subjectId)) issues.push(issue('INVALID_VALUE', `${path}.subjectId`, 'subjectId is invalid.'))
      if (!isNonEmptyString(belief.proposition)) issues.push(issue('INVALID_VALUE', `${path}.proposition`, 'proposition must be non-empty.'))
      if (!isSignedBoundedValue(belief.stance)) issues.push(issue('OUT_OF_RANGE', `${path}.stance`, 'stance must be between -1 and 1.'))
      if (!isBoundedValue(belief.confidence)) issues.push(issue('OUT_OF_RANGE', `${path}.confidence`, 'confidence must be between 0 and 1.'))
      if (belief.basis !== 'observed' && belief.basis !== 'simulated') issues.push(issue('INVALID_VALUE', `${path}.basis`, 'basis must be observed or simulated.'))
      if (!validTick(belief.updatedAt)) issues.push(issue('INVALID_VALUE', `${path}.updatedAt`, 'updatedAt must be a non-negative safe integer tick.'))
      issues.push(...validateEvidence(belief.evidence, `${path}.evidence`))
    })
  } else issues.push(issue('INVALID_VALUE', '$.beliefs', 'beliefs must be an array.'))

  if (Array.isArray(value.relationships)) {
    value.relationships.forEach((relationship, index) => {
      const path = `$.relationships[${index}]`
      if (!validRecord(relationship)) {
        issues.push(issue('INVALID_RECORD', path, 'Relationship must be a plain object.'))
        return
      }
      issues.push(...hasOnlyFields(relationship, ['relationshipId', 'fromActorId', 'toActorId', 'affinity', 'trust', 'influence', 'evidence', 'updatedAt'], path))
      if (!isObservationIdentifier(relationship.relationshipId)) issues.push(issue('INVALID_VALUE', `${path}.relationshipId`, 'relationshipId is invalid.'))
      if (!isActorId(relationship.fromActorId)) issues.push(issue('INVALID_VALUE', `${path}.fromActorId`, 'fromActorId is invalid.'))
      if (!isActorId(relationship.toActorId)) issues.push(issue('INVALID_VALUE', `${path}.toActorId`, 'toActorId is invalid.'))
      if (!isSignedBoundedValue(relationship.affinity)) issues.push(issue('OUT_OF_RANGE', `${path}.affinity`, 'affinity must be between -1 and 1.'))
      if (!isBoundedValue(relationship.trust)) issues.push(issue('OUT_OF_RANGE', `${path}.trust`, 'trust must be between 0 and 1.'))
      if (!isBoundedValue(relationship.influence)) issues.push(issue('OUT_OF_RANGE', `${path}.influence`, 'influence must be between 0 and 1.'))
      if (!validTick(relationship.updatedAt)) issues.push(issue('INVALID_VALUE', `${path}.updatedAt`, 'updatedAt must be a non-negative safe integer tick.'))
      issues.push(...validateEvidence(relationship.evidence, `${path}.evidence`))
    })
  } else issues.push(issue('INVALID_VALUE', '$.relationships', 'relationships must be an array.'))

  if (Array.isArray(value.memories)) {
    value.memories.forEach((memory, index) => {
      const path = `$.memories[${index}]`
      if (!validRecord(memory)) {
        issues.push(issue('INVALID_RECORD', path, 'Memory must be a plain object.'))
        return
      }
      issues.push(...hasOnlyFields(memory, ['memoryId', 'ownerId', 'kind', 'summary', 'salience', 'createdAt', 'sourceObservationId', 'decayedSalience'], path))
      if (!isObservationIdentifier(memory.memoryId)) issues.push(issue('INVALID_VALUE', `${path}.memoryId`, 'memoryId is invalid.'))
      if (!isActorId(memory.ownerId)) issues.push(issue('INVALID_VALUE', `${path}.ownerId`, 'ownerId is invalid.'))
      if (memory.kind !== 'observation' && memory.kind !== 'belief' && memory.kind !== 'interaction' && memory.kind !== 'role') issues.push(issue('INVALID_VALUE', `${path}.kind`, 'kind is invalid.'))
      if (!isNonEmptyString(memory.summary)) issues.push(issue('INVALID_VALUE', `${path}.summary`, 'summary must be non-empty.'))
      if (!isBoundedValue(memory.salience)) issues.push(issue('OUT_OF_RANGE', `${path}.salience`, 'salience must be between 0 and 1.'))
      if (!validTick(memory.createdAt)) issues.push(issue('INVALID_VALUE', `${path}.createdAt`, 'createdAt must be a non-negative safe integer tick.'))
      if (memory.sourceObservationId !== undefined && !isObservationIdentifier(memory.sourceObservationId)) issues.push(issue('INVALID_VALUE', `${path}.sourceObservationId`, 'sourceObservationId is invalid.'))
      if (memory.decayedSalience !== undefined && !isBoundedValue(memory.decayedSalience)) issues.push(issue('OUT_OF_RANGE', `${path}.decayedSalience`, 'decayedSalience must be between 0 and 1.'))
    })
  } else issues.push(issue('INVALID_VALUE', '$.memories', 'memories must be an array.'))

  return issues.length === 0 ? { valid: true, issues: [] } : { valid: false, issues }
}

function padSequence(sequence: number): string {
  return sequence.toString().padStart(10, '0')
}

function sourceForObservation(observation: ActorObservation): readonly EvidenceSource[] {
  return [observation.source]
}

function memoryForObservation(observation: ActorObservation): MemoryEntry {
  return {
    memoryId: `memory:${observation.observationId}` as MemoryId,
    ownerId: observation.observerId,
    kind: observation.payload.kind === 'belief' ? 'belief' : 'observation',
    summary: `Observed ${observation.observationId}`,
    salience: observation.payload.kind === 'belief' ? observation.payload.confidence : boundedValue(0.5),
    createdAt: observation.observedAt,
    sourceObservationId: observation.observationId,
  }
}

export function proposeActorUpdates(observations: readonly ActorObservation[]): readonly ActorUpdateProposal[] {
  const ordered = [...observations].sort((left, right) =>
    left.sequence - right.sequence || left.observationId.localeCompare(right.observationId),
  )
  const proposals: ActorUpdateProposal[] = []
  for (const observation of ordered) {
    const base = `${padSequence(observation.sequence)}|${observation.observationId}`
    proposals.push({
      kind: 'remember-observation',
      orderKey: `${base}|remember-observation`,
      sourceObservationId: observation.observationId,
      memory: memoryForObservation(observation),
    })
    if (observation.payload.kind === 'trait') {
      proposals.push({
        kind: 'upsert-observed-trait',
        orderKey: `${base}|upsert-observed-trait`,
        sourceObservationId: observation.observationId,
        subjectId: observation.subjectId,
        trait: {
          subjectId: observation.subjectId,
          traitKey: observation.payload.traitKey,
          value: observation.payload.value,
          evidence: sourceForObservation(observation),
          observedAt: observation.observedAt,
        },
      })
    } else if (observation.payload.kind === 'belief') {
      proposals.push({
        kind: 'upsert-belief',
        orderKey: `${base}|upsert-belief`,
        sourceObservationId: observation.observationId,
        subjectId: observation.subjectId,
        belief: {
          beliefId: observation.payload.beliefId,
          subjectId: observation.subjectId,
          proposition: observation.payload.proposition,
          stance: observation.payload.stance,
          confidence: observation.payload.confidence,
          basis: 'observed',
          evidence: sourceForObservation(observation),
          updatedAt: observation.observedAt,
        },
      })
    } else {
      proposals.push({
        kind: 'upsert-relationship',
        orderKey: `${base}|upsert-relationship`,
        sourceObservationId: observation.observationId,
        relationship: {
          relationshipId: observation.payload.relationshipId,
          fromActorId: observation.observerId,
          toActorId: observation.subjectId,
          affinity: observation.payload.affinity,
          trust: observation.payload.trust,
          influence: observation.payload.influence,
          evidence: sourceForObservation(observation),
          updatedAt: observation.observedAt,
        },
      })
    }
  }
  return proposals
}

export interface MemoryInput {
  readonly memoryId: MemoryId
  readonly ownerId: ActorId
  readonly kind: MemoryKind
  readonly summary: string
  readonly salience: BoundedValue
  readonly createdAt: number
  readonly sourceObservationId?: ObservationId
}

export function createMemoryEntry(input: MemoryInput): MemoryEntry {
  if (!validTick(input.createdAt)) throw new RangeError('Memory createdAt must be a non-negative safe integer tick.')
  if (!isBoundedValue(input.salience)) throw new RangeError('Memory salience must be between 0 and 1.')
  if (input.summary.length === 0) throw new RangeError('Memory summary must be non-empty.')
  return { ...input }
}

export function decayMemories(
  memories: readonly MemoryEntry[],
  currentTick: number,
  policy: RetentionPolicy,
): readonly MemoryEntry[] {
  if (!validTick(currentTick)) throw new RangeError('currentTick must be a non-negative safe integer tick.')
  if (!isFiniteNumber(policy.halfLifeTicks) || policy.halfLifeTicks <= 0) throw new RangeError('halfLifeTicks must be positive and finite.')
  if (!isBoundedValue(policy.forgetBelow)) throw new RangeError('forgetBelow must be between 0 and 1.')
  if (policy.maxEntries !== undefined && (!Number.isSafeInteger(policy.maxEntries) || policy.maxEntries < 0)) throw new RangeError('maxEntries must be a non-negative safe integer.')

  const retained = memories
    .map((memory) => {
      const age = Math.max(0, currentTick - memory.createdAt)
      const decayedSalience = memory.salience * 2 ** (-age / policy.halfLifeTicks)
      return { ...memory, decayedSalience }
    })
    .filter((memory) => memory.decayedSalience !== undefined && memory.decayedSalience >= policy.forgetBelow)
    .sort((left, right) =>
      (right.decayedSalience ?? 0) - (left.decayedSalience ?? 0)
      || left.createdAt - right.createdAt
      || left.memoryId.localeCompare(right.memoryId),
    )

  return policy.maxEntries === undefined ? retained : retained.slice(0, policy.maxEntries)
}

export function createBeliefState(ownerId: ActorId, beliefs: readonly Belief[] = []): BeliefState {
  return { ownerId, beliefs: [...beliefs] }
}
