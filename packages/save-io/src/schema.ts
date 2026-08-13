export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject
export interface JsonObject {
  readonly [key: string]: JsonValue
}

export type SaveFormatErrorCode =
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

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isFiniteNumber(value: number): boolean {
  return value === value && value !== Infinity && value !== -Infinity
}

export function assertJsonValue(value: unknown, path = '$', ancestors: object[] = []): asserts value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (isFiniteNumber(value)) return
    throw new SaveFormatError('INVALID_PAYLOAD', 'JSON numbers must be finite.', path)
  }
  if (typeof value !== 'object') {
    throw new SaveFormatError('INVALID_PAYLOAD', 'Value is not JSON-safe.', path)
  }
  if (ancestors.indexOf(value) !== -1) {
    throw new SaveFormatError('INVALID_PAYLOAD', 'Cyclic structures are not JSON-safe.', path)
  }

  ancestors.push(value)
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      assertJsonValue(value[index], `${path}[${index}]`, ancestors)
    }
  } else if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      assertJsonValue(value[key], `${path}.${key}`, ancestors)
    }
  } else {
    throw new SaveFormatError('INVALID_PAYLOAD', 'Only plain objects and arrays are JSON-safe.', path)
  }
  ancestors.pop()
}

export function canonicalJson(value: unknown): string {
  assertJsonValue(value)
  return canonicalJsonValue(value)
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
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new SaveFormatError('INVALID_BYTES', 'Save bytes are not valid UTF-8.')
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new SaveFormatError('INVALID_ENVELOPE', 'Save bytes do not contain valid JSON.')
  }
}

export function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}
