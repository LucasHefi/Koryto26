/**
 * Provider-neutral boundary for optional narrative presentation.
 *
 * This package deliberately owns request shaping, provenance, deterministic
 * context, limits, and safe errors only. It has no provider, network, model,
 * credential, or engine-rule integration.
 */

export const NARRATIVE_BOUNDARY_VERSION = 'narrative-boundary-v1' as const

export type JsonPrimitive = null | boolean | number | string
export interface JsonObject {
  readonly [key: string]: JsonValue
}
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject

export interface DeterministicSnapshotInput {
  readonly schemaVersion: string
  readonly rulesVersion: string
  readonly tick: number
  readonly date: string
  readonly state: JsonObject
}

export interface PromptSource {
  readonly kind: 'system' | 'rules' | 'scenario' | 'user'
  readonly sourceId: string
  readonly label: string
}

export interface PromptProvenance {
  readonly promptId: string
  readonly templateId: string
  readonly templateVersion: string
  readonly sources: readonly PromptSource[]
}

export interface NarrativePrivacyPolicy {
  /** Exact case-insensitive object keys whose values must not cross the boundary. */
  readonly redactKeys: readonly string[]
}

export type NarrativeAvailability =
  | { readonly status: 'enabled' }
  | {
      readonly status: 'disabled'
      readonly reason: 'offline' | 'not-configured' | 'user-disabled' | 'policy'
    }

export interface NarrativeLimits {
  readonly maxSnapshotBytes: number
  readonly maxContextTokens: number
  readonly maxPromptChars: number
  readonly maxOutputTokens: number
  readonly maxOutputChars: number
}

export const DEFAULT_NARRATIVE_LIMITS: NarrativeLimits = Object.freeze({
  maxSnapshotBytes: 16_384,
  maxContextTokens: 4_096,
  maxPromptChars: 8_192,
  maxOutputTokens: 512,
  maxOutputChars: 16_384,
})

export interface NarrativeRequestInput {
  readonly availability: NarrativeAvailability
  readonly requestId: string
  readonly snapshot: DeterministicSnapshotInput
  readonly prompt: PromptProvenance
  readonly privacy?: NarrativePrivacyPolicy
  readonly limits?: Partial<NarrativeLimits>
  readonly instruction?: string
}

export interface NarrativeRequest {
  readonly kind: 'narrative-request'
  readonly boundaryVersion: typeof NARRATIVE_BOUNDARY_VERSION
  readonly requestId: string
  readonly instruction: string
  readonly promptProvenance: PromptProvenance
  readonly snapshot: DeterministicSnapshotInput
  /** Canonical JSON; object keys are sorted recursively and arrays retain order. */
  readonly deterministicContext: string
  /** Stable, provider-independent identity of deterministicContext. */
  readonly contextHash: string
  readonly estimatedInputTokens: number
  readonly limits: NarrativeLimits
}

export type NarrativeErrorCode =
  | 'OFFLINE_DISABLED'
  | 'INVALID_REQUEST'
  | 'REQUEST_TOO_LARGE'
  | 'OUTPUT_TOO_LARGE'
  | 'PROVIDER_FAILURE'
  | 'INTERNAL_ERROR'

export interface NarrativeBoundaryError {
  readonly code: NarrativeErrorCode
  readonly message: string
}

export interface NarrativeResponseInput {
  readonly requestId: string
  readonly status: 'completed' | 'failed' | 'disabled'
  readonly text?: string
  readonly outputTokens?: number
  readonly error?: unknown
  readonly limits?: Partial<NarrativeLimits>
}

export interface NarrativeResponse {
  readonly kind: 'narrative-response'
  readonly boundaryVersion: typeof NARRATIVE_BOUNDARY_VERSION
  readonly requestId: string
  readonly status: NarrativeResponseInput['status']
  readonly text: string
  readonly outputTokens: number
  readonly error?: NarrativeBoundaryError
}

export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E }

const DEFAULT_REDACT_KEYS = Object.freeze([
  'apikey',
  'authorization',
  'password',
  'privatenotes',
  'secret',
  'token',
])

function success<T>(value: T): Result<T, never> {
  return { ok: true, value }
}

function failure<E>(error: E): Result<never, E> {
  return { ok: false, error }
}

function safeMessage(code: NarrativeErrorCode): string {
  switch (code) {
    case 'OFFLINE_DISABLED': return 'Narrative generation is disabled while offline.'
    case 'REQUEST_TOO_LARGE': return 'Narrative request exceeds the configured safety limits.'
    case 'OUTPUT_TOO_LARGE': return 'Narrative response exceeds the configured safety limits.'
    case 'PROVIDER_FAILURE': return 'Narrative generation failed.'
    case 'INVALID_REQUEST': return 'Narrative request is invalid.'
    case 'INTERNAL_ERROR': return 'Narrative boundary encountered an internal error.'
  }
}

function errorOf(code: NarrativeErrorCode): NarrativeBoundaryError {
  return Object.freeze({ code, message: safeMessage(code) })
}

function isPlainObject(value: object): value is JsonObject {
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function utf8ByteLength(value: string): number {
  let bytes = 0
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4
  }
  return bytes
}

function validateJson(value: unknown, ancestors: readonly object[] = []): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  if (ancestors.includes(value)) return false
  if (Array.isArray(value)) return value.every((item) => validateJson(item, [...ancestors, value]))
  if (!isPlainObject(value)) return false
  return Object.values(value).every((item) => validateJson(item, [...ancestors, value]))
}

function canonicalJson(value: JsonValue, ancestors: readonly object[] = []): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Non-finite numbers are not valid narrative context.')
    return JSON.stringify(value)
  }
  if (typeof value !== 'object' || ancestors.includes(value)) {
    throw new TypeError('Narrative context must contain JSON-safe acyclic values.')
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item, [...ancestors, value])).join(',')}]`
  }
  if (!isPlainObject(value)) throw new TypeError('Narrative context must contain plain objects.')
  return `{${Object.keys(value).sort().map((key) => (
    `${JSON.stringify(key)}:${canonicalJson(value[key] as JsonValue, [...ancestors, value])}`
  )).join(',')}}`
}

function cloneAndRedact(value: JsonObject, redactKeys: ReadonlySet<string>, ancestors?: readonly object[]): JsonObject
function cloneAndRedact(value: JsonValue, redactKeys: ReadonlySet<string>, ancestors?: readonly object[]): JsonValue
function cloneAndRedact(value: JsonValue, redactKeys: ReadonlySet<string>, ancestors: readonly object[] = []): JsonValue {
  if (value === null || typeof value !== 'object') return value
  if (ancestors.includes(value)) throw new TypeError('Narrative snapshot cannot contain cycles.')
  if (Array.isArray(value)) {
    return value.map((item) => cloneAndRedact(item, redactKeys, [...ancestors, value]))
  }
  if (!isPlainObject(value)) throw new TypeError('Narrative snapshot must contain plain objects.')
  const result: Record<string, JsonValue> = {}
  for (const key of Object.keys(value)) {
    result[key] = redactKeys.has(key.toLowerCase())
      ? '[REDACTED]'
      : cloneAndRedact(value[key] as JsonValue, redactKeys, [...ancestors, value])
  }
  return result
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value as object)) deepFreeze(child)
  }
  return value
}

function mergeLimits(input: Partial<NarrativeLimits> | undefined): NarrativeLimits {
  const limits = {
    ...DEFAULT_NARRATIVE_LIMITS,
    ...input,
  }
  const valid = Object.values(limits).every((limit) => Number.isSafeInteger(limit) && limit >= 0)
  if (!valid || limits.maxOutputChars < 1 || limits.maxPromptChars < 1) {
    throw new TypeError('Narrative limits must be non-negative safe integers.')
  }
  return Object.freeze(limits)
}

function stableHash(value: string): string {
  let hash = 0x811c9dc5
  for (const character of value) {
    hash ^= character.codePointAt(0) ?? 0
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function clonePrompt(prompt: PromptProvenance): PromptProvenance {
  return {
    promptId: prompt.promptId,
    templateId: prompt.templateId,
    templateVersion: prompt.templateVersion,
    sources: prompt.sources.map((source) => ({
      kind: source.kind,
      sourceId: source.sourceId,
      label: source.label,
    })),
  }
}

function requestFailure(code: NarrativeErrorCode): Result<never, NarrativeBoundaryError> {
  return failure(errorOf(code))
}

export function prepareNarrativeRequest(
  input: NarrativeRequestInput,
): Result<NarrativeRequest, NarrativeBoundaryError> {
  if (input.availability.status === 'disabled') return requestFailure('OFFLINE_DISABLED')

  let limits: NarrativeLimits
  try {
    limits = mergeLimits(input.limits)
  } catch {
    return requestFailure('INVALID_REQUEST')
  }

  const instruction = input.instruction ?? ''
  if (typeof input.requestId !== 'string' || input.requestId.length === 0) return requestFailure('INVALID_REQUEST')
  if (instruction.length > limits.maxPromptChars || !validateJson(input.snapshot)) return requestFailure('INVALID_REQUEST')

  const redactedKeys = new Set([
    ...DEFAULT_REDACT_KEYS,
    ...(input.privacy?.redactKeys ?? []).map((key) => key.toLowerCase()),
  ])

  try {
    const redactedState = cloneAndRedact(input.snapshot.state, redactedKeys)
    const redactedSnapshot: DeterministicSnapshotInput = {
      schemaVersion: input.snapshot.schemaVersion,
      rulesVersion: input.snapshot.rulesVersion,
      tick: input.snapshot.tick,
      date: input.snapshot.date,
      state: redactedState,
    }
    const promptProvenance = clonePrompt(input.prompt)
    const redactedSnapshotValue: JsonValue = {
      schemaVersion: redactedSnapshot.schemaVersion,
      rulesVersion: redactedSnapshot.rulesVersion,
      tick: redactedSnapshot.tick,
      date: redactedSnapshot.date,
      state: redactedSnapshot.state,
    }
    const promptProvenanceValue: JsonValue = {
      promptId: promptProvenance.promptId,
      templateId: promptProvenance.templateId,
      templateVersion: promptProvenance.templateVersion,
      sources: promptProvenance.sources.map((source) => ({
        kind: source.kind,
        sourceId: source.sourceId,
        label: source.label,
      })),
    }
    const contextValue: JsonValue = {
      instruction,
      promptProvenance: promptProvenanceValue,
      snapshot: redactedSnapshotValue,
    }
    const deterministicContext = canonicalJson(contextValue)
    const snapshotBytes = utf8ByteLength(canonicalJson(redactedSnapshotValue))
    const estimatedInputTokens = Math.ceil(utf8ByteLength(deterministicContext) / 4)

    if (snapshotBytes > limits.maxSnapshotBytes || estimatedInputTokens > limits.maxContextTokens) {
      return requestFailure('REQUEST_TOO_LARGE')
    }

    const request: NarrativeRequest = {
      kind: 'narrative-request',
      boundaryVersion: NARRATIVE_BOUNDARY_VERSION,
      requestId: input.requestId,
      instruction,
      promptProvenance: deepFreeze(promptProvenance),
      snapshot: deepFreeze(redactedSnapshot),
      deterministicContext,
      contextHash: stableHash(deterministicContext),
      estimatedInputTokens,
      limits,
    }
    return success(Object.freeze(request))
  } catch {
    return requestFailure('INVALID_REQUEST')
  }
}

export function createNarrativeResponse(
  input: NarrativeResponseInput,
): Result<NarrativeResponse, NarrativeBoundaryError> {
  let limits: NarrativeLimits
  try {
    limits = mergeLimits(input.limits)
  } catch {
    return failure(errorOf('INVALID_REQUEST'))
  }

  const text = input.text ?? ''
  const outputTokens = input.outputTokens ?? Math.ceil(utf8ByteLength(text) / 4)
  if (!Number.isSafeInteger(outputTokens) || outputTokens < 0) return failure(errorOf('INVALID_REQUEST'))
  if (outputTokens > limits.maxOutputTokens || utf8ByteLength(text) > limits.maxOutputChars) {
    return failure(errorOf('OUTPUT_TOO_LARGE'))
  }

  const response: NarrativeResponse = {
    kind: 'narrative-response',
    boundaryVersion: NARRATIVE_BOUNDARY_VERSION,
    requestId: input.requestId,
    status: input.status,
    text,
    outputTokens,
    ...(input.error === undefined ? {} : { error: redactNarrativeError(input.error) }),
  }
  return success(Object.freeze(response))
}

export function redactNarrativeError(input: unknown): NarrativeBoundaryError {
  if (typeof input === 'object' && input !== null && 'code' in input) {
    const candidate = input.code
    if (candidate === 'OFFLINE_DISABLED'
      || candidate === 'INVALID_REQUEST'
      || candidate === 'REQUEST_TOO_LARGE'
      || candidate === 'OUTPUT_TOO_LARGE'
      || candidate === 'PROVIDER_FAILURE'
      || candidate === 'INTERNAL_ERROR') {
      return errorOf(candidate)
    }
  }
  return errorOf('INTERNAL_ERROR')
}
