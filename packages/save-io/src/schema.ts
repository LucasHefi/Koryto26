export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject
export interface JsonObject {
  readonly [key: string]: JsonValue
}

export type SaveFormatErrorCode =
  | 'RESOURCE_LIMIT_EXCEEDED'
  | 'INVALID_BYTES'
  | 'INVALID_ENVELOPE'
  | 'INVALID_SCHEMA'
  | 'INVALID_PAYLOAD'
  | 'INVALID_CHECKSUM'
  | 'CHECKSUM_MISMATCH'
  | 'UNSUPPORTED_VERSION'
  | 'NO_SAFE_MIGRATION'
  | 'MIGRATION_FAILED'

export class SaveFormatError extends Error {
  readonly name = 'SaveFormatError'
  readonly code: SaveFormatErrorCode
  readonly path: string | undefined

  constructor(code: SaveFormatErrorCode, message: string, path?: string) {
    super(message)
    this.code = code
    this.path = path
  }
}

/** One finite contract for every untrusted save boundary. */
export const SAVE_RESOURCE_LIMITS = {
  encodedBytes: 1_048_576,
  decodedTextUnits: 524_288,
  maxDepth: 32,
  totalNodes: 50_000,
  totalKeys: 25_000,
  maxObjectKeys: 256,
  maxArrays: 2_048,
  maxArrayItems: 10_000,
  maxStrings: 25_000,
  maxStringUnits: 16_384,
  aggregateStringUnits: 131_072,
} as const

export const RESOURCE_LIMIT_MESSAGE = 'Importovaný save překročil bezpečnostní limit zdrojů.'

function resourceLimit(): never {
  throw new SaveFormatError('RESOURCE_LIMIT_EXCEEDED', RESOURCE_LIMIT_MESSAGE)
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  } catch {
    return false
  }
}

function invalidValue(message: string, path: string): never {
  throw new SaveFormatError('INVALID_PAYLOAD', message, path)
}

function isFiniteNumber(value: number): boolean {
  return value === value && value !== Infinity && value !== -Infinity
}

export function normalizeJsonValue(value: unknown, path = '$'): JsonValue {
  const active = new Set<object>()
  let normalized: JsonValue | undefined
  const stack: Array<{ value: unknown; depth: number; exit?: boolean; assign?: (value: JsonValue) => void }> = [{ value, depth: 0, assign: (item) => { normalized = item } }]
  let nodes = 0, keys = 0, arrays = 0, strings = 0, stringUnits = 0
  while (stack.length > 0) {
    const current = stack.pop()!
    if (current.exit) {
      active.delete(current.value as object)
      continue
    }
    nodes += 1
    if (nodes > SAVE_RESOURCE_LIMITS.totalNodes || current.depth > SAVE_RESOURCE_LIMITS.maxDepth) resourceLimit()
    if (typeof current.value === 'string') {
      strings += 1; stringUnits += current.value.length
      if (strings > SAVE_RESOURCE_LIMITS.maxStrings || current.value.length > SAVE_RESOURCE_LIMITS.maxStringUnits || stringUnits > SAVE_RESOURCE_LIMITS.aggregateStringUnits) resourceLimit()
      current.assign?.(current.value)
      continue
    }
    if (current.value === null || typeof current.value === 'boolean') { current.assign?.(current.value); continue }
    if (typeof current.value === 'number') {
      if (!isFiniteNumber(current.value)) throw new SaveFormatError('INVALID_PAYLOAD', 'JSON numbers must be finite.', path)
      current.assign?.(current.value)
      continue
    }
    if (typeof current.value !== 'object') invalidValue('Value is not JSON-safe.', path)
    if (active.has(current.value)) throw new SaveFormatError('INVALID_PAYLOAD', 'Cyclic structures are not JSON-safe.', path)
    active.add(current.value)
    let isArray: boolean
    try { isArray = Array.isArray(current.value) } catch { invalidValue('Unable to inspect JSON value.', path) }
    if (isArray) {
      arrays += 1
      let length: PropertyDescriptor | undefined
      try { length = Object.getOwnPropertyDescriptor(current.value, 'length') } catch { invalidValue('Unable to inspect JSON value.', path) }
      if (arrays > SAVE_RESOURCE_LIMITS.maxArrays) resourceLimit()
      if (length === undefined || !('value' in length) || typeof length.value !== 'number' || !Number.isSafeInteger(length.value)) throw new SaveFormatError('INVALID_PAYLOAD', 'Arrays must expose a data length.', path)
      if (length.value > SAVE_RESOURCE_LIMITS.maxArrayItems) resourceLimit()
      let prototype: object | null
      let ownKeys: (string | symbol)[]
      try { prototype = Object.getPrototypeOf(current.value); ownKeys = Reflect.ownKeys(current.value) } catch { invalidValue('Unable to inspect JSON value.', path) }
      if (prototype !== Array.prototype) invalidValue('Arrays must use the standard Array prototype.', path)
      if (ownKeys.length !== length.value + 1) invalidValue('Arrays must contain own data elements.', path)
      const expected = new Set<string>(['length'])
      for (let index = 0; index < length.value; index += 1) expected.add(String(index))
      for (const key of ownKeys) if (typeof key !== 'string' || !expected.has(key)) invalidValue('Arrays may only contain canonical indexed keys.', path)
      const result: JsonValue[] = []
      current.assign?.(result)
      stack.push({ value: current.value, depth: current.depth, exit: true })
      for (let index = 0; index < length.value; index += 1) {
        let descriptor: PropertyDescriptor | undefined
        try { descriptor = Object.getOwnPropertyDescriptor(current.value, String(index)) } catch { invalidValue('Unable to inspect JSON value.', path) }
        if (descriptor === undefined || !('value' in descriptor)) invalidValue('Only own data properties are JSON-safe.', path)
        stack.push({ value: descriptor.value, depth: current.depth + 1, assign: (item) => { result[index] = item } })
      }
      continue
    }
    if (!isPlainObject(current.value)) throw new SaveFormatError('INVALID_PAYLOAD', 'Only plain objects and arrays are JSON-safe.', path)
    let ownKeys: (string | symbol)[]
    try { ownKeys = Reflect.ownKeys(current.value) } catch { invalidValue('Unable to inspect JSON value.', path) }
    if (ownKeys.some((key) => typeof key !== 'string')) throw new SaveFormatError('INVALID_PAYLOAD', 'Only own data properties are JSON-safe.', path)
    if (ownKeys.length > SAVE_RESOURCE_LIMITS.maxObjectKeys) resourceLimit()
    keys += ownKeys.length
    if (keys > SAVE_RESOURCE_LIMITS.totalKeys) resourceLimit()
    const result: Record<string, JsonValue> = ownKeys.includes('__proto__')
      ? Object.create(null) as Record<string, JsonValue>
      : {}
    current.assign?.(result)
    stack.push({ value: current.value, depth: current.depth, exit: true })
    for (const key of ownKeys as string[]) {
      stringUnits += key.length
      if (stringUnits > SAVE_RESOURCE_LIMITS.aggregateStringUnits) resourceLimit()
      let descriptor: PropertyDescriptor | undefined
      try { descriptor = Object.getOwnPropertyDescriptor(current.value, key) } catch { invalidValue('Unable to inspect JSON value.', path) }
      if (descriptor === undefined || !('value' in descriptor)) invalidValue('Only own data properties are JSON-safe.', path)
      stack.push({ value: descriptor.value, depth: current.depth + 1, assign: (item) => { result[key] = item } })
    }
  }
  if (typeof value === 'object' && value !== null) {
    if (typeof globalThis.structuredClone !== 'function') {
      throw new SaveFormatError('INVALID_PAYLOAD', 'Unable to inspect JSON value.', path)
    }
    try {
      globalThis.structuredClone(value)
    } catch {
      throw new SaveFormatError('INVALID_PAYLOAD', 'Unable to inspect JSON value.', path)
    }
  }
  return normalized!
}

export function assertJsonValue(value: unknown, path = '$', _ancestors: object[] = []): asserts value is JsonValue {
  normalizeJsonValue(value, path)
}

export function canonicalJson(value: unknown): string {
  const normalized = normalizeJsonValue(value)
  return canonicalJsonValue(normalized)
}

function canonicalJsonValue(value: JsonValue): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonValue(item)).join(',')}]`
  }
  const objectValue = value as JsonObject
  return `{${Object.keys(objectValue)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJsonValue(objectValue[key]!)}`)
    .join(',')}}`
}

export function parseJsonBytes(bytes: Uint8Array): unknown {
  if (bytes.byteLength > SAVE_RESOURCE_LIMITS.encodedBytes) resourceLimit()
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new SaveFormatError('INVALID_BYTES', 'Save bytes are not valid UTF-8.')
  }
  if (text.length > SAVE_RESOURCE_LIMITS.decodedTextUnits) resourceLimit()
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new SaveFormatError('INVALID_ENVELOPE', 'Save bytes do not contain valid JSON.')
  }
}

export function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}
