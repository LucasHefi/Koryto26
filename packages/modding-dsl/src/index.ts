/**
 * Safe, data-only modding DSL and the internal Data Studio contract.
 *
 * This package intentionally has no evaluator, callbacks, runtime imports, or
 * expression language. A mod pack is inert JSON data that the game may choose
 * to consume after validation.
 */

export const MODDING_DSL_SCHEMA_VERSION = 1 as const

export const DEFAULT_MODDING_DSL_LIMITS = Object.freeze({
  maxBytes: 64 * 1024,
  maxDepth: 8,
  maxStringLength: 4 * 1024,
  maxCollectionItems: 256,
})

export type ModdingDslErrorCode =
  | 'INVALID_JSON'
  | 'INVALID_VALUE'
  | 'INPUT_TOO_LARGE'
  | 'MAX_DEPTH_EXCEEDED'
  | 'MAX_COLLECTION_ITEMS_EXCEEDED'
  | 'STRING_TOO_LONG'
  | 'CYCLIC_INPUT'
  | 'UNKNOWN_FIELD'
  | 'EXECUTABLE_FIELD'
  | 'UNSUPPORTED_VERSION'
  | 'INVALID_KIND'
  | 'INVALID_FIELD'
  | 'DUPLICATE_ID'
  | 'INVALID_ID'
  | 'INVALID_REFERENCE'

export interface ModdingDslLimits {
  readonly maxBytes: number
  readonly maxDepth: number
  readonly maxStringLength: number
  readonly maxCollectionItems: number
}

export type ModSourceKind = 'authoring' | 'community' | 'generated-test'

export interface ModPackProvenance {
  readonly license: string
  readonly locator: string
  readonly sourceId: string
  readonly sourceKind: ModSourceKind
}

export interface ModLabel {
  readonly id: string
  readonly locale: string
  readonly text: string
}

export interface ModLocation {
  readonly id: string
  readonly name: string
  readonly region: string
  readonly tags: readonly string[]
}

export interface ModFaction {
  readonly description?: string
  readonly id: string
  readonly name: string
  readonly tags: readonly string[]
}

export interface ModPackContent {
  readonly factions: readonly ModFaction[]
  readonly labels: readonly ModLabel[]
  readonly locations: readonly ModLocation[]
}

export interface ModPack {
  readonly content: ModPackContent
  readonly kind: 'koryto-mod-pack'
  readonly packId: string
  readonly provenance: ModPackProvenance
  readonly schemaVersion: typeof MODDING_DSL_SCHEMA_VERSION
  readonly title: string
}

export class ModdingDslValidationError extends Error {
  readonly code: ModdingDslErrorCode
  readonly path: string

  constructor(code: ModdingDslErrorCode, path: string, message: string) {
    super(`${code} at ${path}: ${message}`)
    this.name = 'ModdingDslValidationError'
    this.code = code
    this.path = path
  }
}

const EXECUTABLE_FIELD_NAMES = new Set([
  'callback',
  'code',
  'computed',
  'eval',
  'expression',
  'formula',
  'function',
  'handler',
  'script',
  'transform',
])

const hasOwn = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key)

function fail(code: ModdingDslErrorCode, path: string, message: string): never {
  throw new ModdingDslValidationError(code, path, message)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function pathForKey(path: string, key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`
}

function pathForIndex(path: string, index: number): string {
  return `${path}[${index}]`
}

function utf8ByteLength(value: string): number {
  let bytes = 0
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4
  }
  return bytes
}

function validateLimits(limits: ModdingDslLimits): void {
  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value < 1) fail('INVALID_FIELD', '$.limits', `${key} must be a positive safe integer`)
  }
}

function validateJsonTree(value: unknown, limits: ModdingDslLimits, path: string, depth: number, seen: WeakSet<object>): void {
  if (depth > limits.maxDepth) fail('MAX_DEPTH_EXCEEDED', path, `maximum depth is ${limits.maxDepth}`)

  if (value === null || typeof value === 'boolean') return
  if (typeof value === 'string') {
    if (value.length > limits.maxStringLength) fail('STRING_TOO_LONG', path, `maximum string length is ${limits.maxStringLength}`)
    return
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('INVALID_VALUE', path, 'numbers must be finite')
    return
  }
  if (typeof value === 'undefined') fail('INVALID_VALUE', path, 'undefined is not valid JSON data')
  if (typeof value === 'function') fail('EXECUTABLE_FIELD', path, 'functions and executable values are not allowed')
  if (typeof value !== 'object') fail('INVALID_VALUE', path, 'value is not JSON data')

  if (seen.has(value)) fail('CYCLIC_INPUT', path, 'cyclic references are not allowed')
  seen.add(value)

  if (Array.isArray(value)) {
    if (value.length > limits.maxCollectionItems) {
      fail('MAX_COLLECTION_ITEMS_EXCEEDED', path, `maximum collection size is ${limits.maxCollectionItems}`)
    }
    value.forEach((item, index) => validateJsonTree(item, limits, pathForIndex(path, index), depth + 1, seen))
    seen.delete(value)
    return
  }

  if (!isPlainObject(value)) fail('INVALID_VALUE', path, 'only plain JSON objects are allowed')
  const descriptors = Object.getOwnPropertyDescriptors(value)
  for (const key of Object.keys(value).sort()) {
    const descriptor = descriptors[key]
    if (descriptor === undefined || !('value' in descriptor)) {
      fail('INVALID_VALUE', pathForKey(path, key), 'accessor properties are not allowed')
    }
    validateJsonTree(descriptor.value, limits, pathForKey(path, key), depth + 1, seen)
  }
  seen.delete(value)
}

function assertObject(value: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(value)) fail('INVALID_FIELD', path, 'expected a plain object')
  return value
}

function assertAllowedKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): void {
  const allowedSet = new Set(allowed)
  for (const key of Object.keys(value).sort()) {
    if (EXECUTABLE_FIELD_NAMES.has(key.toLowerCase())) {
      fail('EXECUTABLE_FIELD', pathForKey(path, key), 'executable expressions are not part of the DSL')
    }
    if (!allowedSet.has(key)) fail('UNKNOWN_FIELD', pathForKey(path, key), 'field is not in the allowlist')
  }
}

function assertString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) fail('INVALID_FIELD', path, 'expected a non-empty string')
  return value
}

function assertId(value: unknown, path: string): string {
  const id = assertString(value, path)
  if (!/^[A-Za-z0-9][A-Za-z0-9:._/-]*$/.test(id)) fail('INVALID_ID', path, 'id contains unsupported characters')
  return id
}

function assertRequiredKeys(value: Record<string, unknown>, required: readonly string[], path: string): void {
  for (const key of required) {
    if (!hasOwn(value, key)) fail('INVALID_FIELD', pathForKey(path, key), 'required field is missing')
  }
}

function assertStringArray(value: unknown, path: string, limits: ModdingDslLimits): string[] {
  if (!Array.isArray(value)) fail('INVALID_FIELD', path, 'expected an array of strings')
  if (value.length > limits.maxCollectionItems) {
    fail('MAX_COLLECTION_ITEMS_EXCEEDED', path, `maximum collection size is ${limits.maxCollectionItems}`)
  }
  const values = value.map((item, index) => assertString(item, pathForIndex(path, index)))
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}

function parseLabel(value: unknown, path: string): ModLabel {
  const record = assertObject(value, path)
  assertAllowedKeys(record, ['id', 'locale', 'text'], path)
  assertRequiredKeys(record, ['id', 'locale', 'text'], path)
  return {
    id: assertId(record.id, pathForKey(path, 'id')),
    locale: assertString(record.locale, pathForKey(path, 'locale')),
    text: assertString(record.text, pathForKey(path, 'text')),
  }
}

function parseLocation(value: unknown, path: string, limits: ModdingDslLimits): ModLocation {
  const record = assertObject(value, path)
  assertAllowedKeys(record, ['id', 'name', 'region', 'tags'], path)
  assertRequiredKeys(record, ['id', 'name', 'region', 'tags'], path)
  return {
    id: assertId(record.id, pathForKey(path, 'id')),
    name: assertString(record.name, pathForKey(path, 'name')),
    region: assertString(record.region, pathForKey(path, 'region')),
    tags: assertStringArray(record.tags, pathForKey(path, 'tags'), limits),
  }
}

function parseFaction(value: unknown, path: string, limits: ModdingDslLimits): ModFaction {
  const record = assertObject(value, path)
  assertAllowedKeys(record, ['description', 'id', 'name', 'tags'], path)
  assertRequiredKeys(record, ['id', 'name', 'tags'], path)
  const description = hasOwn(record, 'description')
    ? assertString(record.description, pathForKey(path, 'description'))
    : undefined
  return description === undefined
    ? {
        id: assertId(record.id, pathForKey(path, 'id')),
        name: assertString(record.name, pathForKey(path, 'name')),
        tags: assertStringArray(record.tags, pathForKey(path, 'tags'), limits),
      }
    : {
        description,
        id: assertId(record.id, pathForKey(path, 'id')),
        name: assertString(record.name, pathForKey(path, 'name')),
        tags: assertStringArray(record.tags, pathForKey(path, 'tags'), limits),
      }
}

function assertUniqueIds(records: readonly { readonly id: string }[], path: string): void {
  const seen = new Set<string>()
  records.forEach((record, index) => {
    if (seen.has(record.id)) fail('DUPLICATE_ID', `${path}[${index}].id`, `duplicate id ${record.id}`)
    seen.add(record.id)
  })
}

function parseContent(value: unknown, path: string, limits: ModdingDslLimits): ModPackContent {
  const record = assertObject(value, path)
  assertAllowedKeys(record, ['factions', 'labels', 'locations'], path)
  assertRequiredKeys(record, ['factions', 'labels', 'locations'], path)
  const labels = parseArray(record.labels, pathForKey(path, 'labels'), parseLabel, limits)
  const locations = parseArray(record.locations, pathForKey(path, 'locations'), (item, itemPath) => parseLocation(item, itemPath, limits), limits)
  const factions = parseArray(record.factions, pathForKey(path, 'factions'), (item, itemPath) => parseFaction(item, itemPath, limits), limits)
  assertUniqueIds(labels, pathForKey(path, 'labels'))
  assertUniqueIds(locations, pathForKey(path, 'locations'))
  assertUniqueIds(factions, pathForKey(path, 'factions'))
  return {
    factions: sortById(factions),
    labels: labels.sort((left, right) => `${left.id}\u0000${left.locale}`.localeCompare(`${right.id}\u0000${right.locale}`)),
    locations: sortById(locations),
  }
}

function parseArray<T>(value: unknown, path: string, parser: (item: unknown, path: string) => T, limits: ModdingDslLimits): T[] {
  if (!Array.isArray(value)) fail('INVALID_FIELD', path, 'expected an array')
  if (value.length > limits.maxCollectionItems) {
    fail('MAX_COLLECTION_ITEMS_EXCEEDED', path, `maximum collection size is ${limits.maxCollectionItems}`)
  }
  return value.map((item, index) => parser(item, pathForIndex(path, index)))
}

function sortById<T extends { readonly id: string }>(records: readonly T[]): T[] {
  return [...records].sort((left, right) => left.id.localeCompare(right.id))
}

function parseProvenance(value: unknown, path: string): ModPackProvenance {
  const record = assertObject(value, path)
  assertAllowedKeys(record, ['license', 'locator', 'sourceId', 'sourceKind'], path)
  assertRequiredKeys(record, ['license', 'locator', 'sourceId', 'sourceKind'], path)
  const sourceKind = assertString(record.sourceKind, pathForKey(path, 'sourceKind'))
  if (sourceKind !== 'authoring' && sourceKind !== 'community' && sourceKind !== 'generated-test') {
    fail('INVALID_FIELD', pathForKey(path, 'sourceKind'), 'unsupported source kind')
  }
  return {
    license: assertString(record.license, pathForKey(path, 'license')),
    locator: assertString(record.locator, pathForKey(path, 'locator')),
    sourceId: assertId(record.sourceId, pathForKey(path, 'sourceId')),
    sourceKind,
  }
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (!isPlainObject(value)) return value
  const result: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) result[key] = canonicalize(value[key])
  return result
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value))
}

export function parseModPack(input: unknown, suppliedLimits: Partial<ModdingDslLimits> = {}): ModPack {
  const limits: ModdingDslLimits = { ...DEFAULT_MODDING_DSL_LIMITS, ...suppliedLimits }
  validateLimits(limits)
  validateJsonTree(input, limits, '$', 0, new WeakSet<object>())

  const inputJson = JSON.stringify(input)
  if (inputJson === undefined) fail('INVALID_VALUE', '$', 'input must be JSON data')
  if (utf8ByteLength(inputJson) > limits.maxBytes) fail('INPUT_TOO_LARGE', '$', `maximum input size is ${limits.maxBytes} bytes`)

  const root = assertObject(input, '$')
  assertAllowedKeys(root, ['content', 'kind', 'packId', 'provenance', 'schemaVersion', 'title'], '$')
  assertRequiredKeys(root, ['content', 'kind', 'packId', 'provenance', 'schemaVersion', 'title'], '$')
  if (root.kind !== 'koryto-mod-pack') fail('INVALID_KIND', '$.kind', 'expected koryto-mod-pack')
  if (root.schemaVersion !== MODDING_DSL_SCHEMA_VERSION) {
    fail('UNSUPPORTED_VERSION', '$.schemaVersion', `supported version is ${MODDING_DSL_SCHEMA_VERSION}`)
  }

  const normalized: ModPack = {
    content: parseContent(root.content, '$.content', limits),
    kind: 'koryto-mod-pack',
    packId: assertId(root.packId, '$.packId'),
    provenance: parseProvenance(root.provenance, '$.provenance'),
    schemaVersion: MODDING_DSL_SCHEMA_VERSION,
    title: assertString(root.title, '$.title'),
  }
  return canonicalize(normalized) as ModPack
}

export function parseModPackJson(json: string, suppliedLimits: Partial<ModdingDslLimits> = {}): ModPack {
  const limits: ModdingDslLimits = { ...DEFAULT_MODDING_DSL_LIMITS, ...suppliedLimits }
  validateLimits(limits)
  if (typeof json !== 'string') fail('INVALID_JSON', '$', 'expected a JSON string')
  if (utf8ByteLength(json) > limits.maxBytes) fail('INPUT_TOO_LARGE', '$', `maximum input size is ${limits.maxBytes} bytes`)
  let parsed: unknown
  try {
    parsed = JSON.parse(json) as unknown
  } catch {
    fail('INVALID_JSON', '$', 'input is not valid JSON')
  }
  return parseModPack(parsed, limits)
}

export function serializeModPack(pack: ModPack): string {
  return canonicalJson(parseModPack(pack))
}
