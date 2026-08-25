import {
  normalizeJsonValue,
  canonicalJson,
  isPlainObject,
  parseJsonBytes,
  SaveFormatError,
  SAVE_RESOURCE_LIMITS,
  utf8Bytes,
  type JsonObject,
  type JsonValue,
} from './schema.ts'
import { createSha256ChecksumAdapter, type ChecksumAdapter } from './checksum.ts'

export const SAVE_FORMAT = 'koryto-save' as const
export const CURRENT_SAVE_VERSION = 1 as const

export interface SaveChecksum {
  readonly algorithm: 'sha-256'
  readonly value: string
}

export interface SaveDocument {
  readonly format: typeof SAVE_FORMAT
  readonly formatVersion: number
  readonly payload: JsonObject
  readonly checksum?: SaveChecksum
}

export interface SaveEnvelope extends SaveDocument {
  readonly checksum: SaveChecksum
}

export interface SaveCodecOptions {
  readonly checksumAdapter?: ChecksumAdapter
  readonly currentVersion?: number
}

const HEX_SHA256 = /^[0-9a-f]{64}$/

function ownData(value: object, key: string): { present: boolean; value?: unknown } | null {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined) return { present: false }
    if (!('value' in descriptor)) return null
    return { present: true, value: descriptor.value }
  } catch {
    return null
  }
}

export function validateSaveDocument(value: unknown): SaveDocument {
  const normalized = normalizeJsonValue(value)
  if (!isPlainObject(normalized)) {
    throw new SaveFormatError('INVALID_SCHEMA', 'Save envelope must be a plain object.', '$')
  }
  const format = ownData(normalized, 'format')
  const formatVersion = ownData(normalized, 'formatVersion')
  const payload = ownData(normalized, 'payload')
  const rawChecksum = ownData(normalized, 'checksum')
  if (format === null || formatVersion === null || payload === null || rawChecksum === null) {
    throw new SaveFormatError('INVALID_SCHEMA', 'Save envelope must contain own data properties.', '$')
  }
  if (!format.present || format.value !== SAVE_FORMAT) {
    throw new SaveFormatError('INVALID_ENVELOPE', `Expected format ${SAVE_FORMAT}.`, '$.format')
  }
  if (!formatVersion.present || typeof formatVersion.value !== 'number' || formatVersion.value < 0 || formatVersion.value % 1 !== 0) {
    throw new SaveFormatError('INVALID_SCHEMA', 'formatVersion must be a non-negative integer.', '$.formatVersion')
  }
  if (!payload.present || !isPlainObject(payload.value)) {
    throw new SaveFormatError('INVALID_PAYLOAD', 'Save payload must be a plain JSON object.', '$.payload')
  }
  let keys: string[]
  try { keys = Reflect.ownKeys(normalized).filter((key): key is string => typeof key === 'string') } catch {
    throw new SaveFormatError('INVALID_SCHEMA', 'Unable to inspect save envelope.', '$')
  }
  for (const key of keys) {
    if (key !== 'format' && key !== 'formatVersion' && key !== 'payload' && key !== 'checksum') {
      throw new SaveFormatError('INVALID_SCHEMA', `Unknown envelope field ${key}.`, `$.${key}`)
    }
  }

  const checksumValue: unknown = rawChecksum.present ? rawChecksum.value : undefined
  let checksumText: string | undefined
  if (checksumValue !== undefined) {
    if (!isPlainObject(checksumValue)) {
      throw new SaveFormatError('INVALID_CHECKSUM', 'checksum must be an object.', '$.checksum')
    }
    const algorithm = ownData(checksumValue, 'algorithm')
    const digest = ownData(checksumValue, 'value')
    if (algorithm === null || digest === null || !algorithm.present || algorithm.value !== 'sha-256' || !digest.present || typeof digest.value !== 'string' || !HEX_SHA256.test(digest.value)) {
      throw new SaveFormatError('INVALID_CHECKSUM', 'checksum must contain a lowercase SHA-256 hex digest.', '$.checksum')
    }
    checksumText = digest.value
  }

  const document: SaveDocument = {
    format: SAVE_FORMAT,
    formatVersion: formatVersion.value as number,
    payload: payload.value as JsonObject,
  }
  const checksum = !rawChecksum.present || checksumValue === undefined
    ? undefined
    : { algorithm: 'sha-256' as const, value: checksumText! }
  return checksum === undefined ? document : { ...document, checksum }
}

export function validateSaveVersion(version: number, currentVersion: number = CURRENT_SAVE_VERSION): void {
  if (version > currentVersion) {
    throw new SaveFormatError('UNSUPPORTED_VERSION', `Save format version ${version} is newer than supported version ${currentVersion}.`, '$.formatVersion')
  }
}

export function checksumInput(document: SaveDocument): string {
  return canonicalJson({
    format: document.format,
    formatVersion: document.formatVersion,
    payload: document.payload,
  })
}

export function encodeSave(document: SaveDocument, options: SaveCodecOptions = {}): Uint8Array {
  const validated = validateSaveDocument(document)
  const currentVersion = options.currentVersion ?? CURRENT_SAVE_VERSION
  validateSaveVersion(validated.formatVersion, currentVersion)
  const checksumAdapter = options.checksumAdapter ?? createSha256ChecksumAdapter()
  const checksum: SaveChecksum = {
    algorithm: 'sha-256',
    value: checksumAdapter.digest(utf8Bytes(checksumInput(validated))),
  }
  if (validated.checksum !== undefined && validated.checksum.value !== checksum.value) {
    throw new SaveFormatError('CHECKSUM_MISMATCH', 'Provided checksum does not match the save payload.', '$.checksum.value')
  }

  const envelope: SaveEnvelope = {
    format: SAVE_FORMAT,
    formatVersion: validated.formatVersion,
    payload: validated.payload,
    checksum,
  }
  const bytes = utf8Bytes(canonicalJson(envelope))
  if (bytes.byteLength > SAVE_RESOURCE_LIMITS.encodedBytes) {
    throw new SaveFormatError('RESOURCE_LIMIT_EXCEEDED', 'Importovaný save překročil bezpečnostní limit zdrojů.')
  }
  return bytes
}

export function decodeSave(bytes: Uint8Array, options: SaveCodecOptions = {}): SaveEnvelope {
  if (!(bytes instanceof Uint8Array)) {
    throw new SaveFormatError('INVALID_BYTES', 'Save input must be a Uint8Array.')
  }
  const parsed = parseJsonBytes(bytes)
  const document = validateSaveDocument(parsed)
  validateSaveVersion(document.formatVersion, options.currentVersion ?? CURRENT_SAVE_VERSION)
  if (document.checksum === undefined) {
    throw new SaveFormatError('INVALID_CHECKSUM', 'Save envelope is missing its checksum.', '$.checksum')
  }
  const checksumAdapter = options.checksumAdapter ?? createSha256ChecksumAdapter()
  const expected = checksumAdapter.digest(utf8Bytes(checksumInput(document)))
  if (document.checksum.value !== expected) {
    throw new SaveFormatError('CHECKSUM_MISMATCH', 'Save checksum does not match the payload.', '$.checksum.value')
  }
  return {
    format: SAVE_FORMAT,
    formatVersion: document.formatVersion,
    payload: document.payload,
    checksum: document.checksum,
  }
}

export function isSaveEnvelope(value: unknown): value is SaveEnvelope {
  try {
    const document = validateSaveDocument(value)
    return document.checksum !== undefined
  } catch {
    return false
  }
}

export type { JsonObject, JsonValue }
