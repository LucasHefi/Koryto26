import {
  assertJsonValue,
  canonicalJson,
  isPlainObject,
  parseJsonBytes,
  SaveFormatError,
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

export function validateSaveDocument(value: unknown): SaveDocument {
  if (!isPlainObject(value)) {
    throw new SaveFormatError('INVALID_SCHEMA', 'Save envelope must be a plain object.', '$')
  }
  if (value.format !== SAVE_FORMAT) {
    throw new SaveFormatError('INVALID_ENVELOPE', `Expected format ${SAVE_FORMAT}.`, '$.format')
  }
  if (typeof value.formatVersion !== 'number' || value.formatVersion < 0 || value.formatVersion % 1 !== 0) {
    throw new SaveFormatError('INVALID_SCHEMA', 'formatVersion must be a non-negative integer.', '$.formatVersion')
  }
  if (!isPlainObject(value.payload)) {
    throw new SaveFormatError('INVALID_PAYLOAD', 'Save payload must be a plain JSON object.', '$.payload')
  }
  assertJsonValue(value.payload, '$.payload')

  const keys = Object.keys(value)
  for (const key of keys) {
    if (key !== 'format' && key !== 'formatVersion' && key !== 'payload' && key !== 'checksum') {
      throw new SaveFormatError('INVALID_SCHEMA', `Unknown envelope field ${key}.`, `$.${key}`)
    }
  }

  const rawChecksum: unknown = value.checksum
  if (rawChecksum !== undefined) {
    if (!isPlainObject(rawChecksum)) {
      throw new SaveFormatError('INVALID_CHECKSUM', 'checksum must be an object.', '$.checksum')
    }
    if (rawChecksum.algorithm !== 'sha-256' || typeof rawChecksum.value !== 'string' || !HEX_SHA256.test(rawChecksum.value)) {
      throw new SaveFormatError('INVALID_CHECKSUM', 'checksum must contain a lowercase SHA-256 hex digest.', '$.checksum')
    }
  }

  const document: SaveDocument = {
    format: SAVE_FORMAT,
    formatVersion: value.formatVersion,
    payload: value.payload as JsonObject,
  }
  const checksum = rawChecksum === undefined
    ? undefined
    : { algorithm: 'sha-256' as const, value: (rawChecksum as Record<string, unknown>).value as string }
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
  return utf8Bytes(canonicalJson(envelope))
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
