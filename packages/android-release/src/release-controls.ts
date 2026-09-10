import { sign, verify } from 'node:crypto'

export const RELEASE_CONTROL_SCHEMA_VERSION = 1 as const

export interface UpdatePayload {
  readonly schemaVersion: typeof RELEASE_CONTROL_SCHEMA_VERSION
  readonly packageId: string
  readonly channel: string
  readonly previousVersion: string
  readonly nextVersion: string
  readonly artifactSha256: string
  readonly artifactUrl: string
}

export interface SignedUpdateManifest {
  readonly payload: UpdatePayload
  readonly signatureBase64: string
}

export interface RollbackPlan {
  readonly schemaVersion: typeof RELEASE_CONTROL_SCHEMA_VERSION
  readonly packageId: string
  readonly channel: string
  readonly activeVersion: string
  readonly targetVersion: string
  readonly targetArtifactSha256: string
  readonly reason: string
  readonly requiresOperatorConfirmation: true
}

const SHA256 = /^[a-f0-9]{64}$/

function canonicalize(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalize(item)).join(',')}]`
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`).join(',')}}`
  }
  throw new Error('Release control payload contains an unsupported value.')
}

function assertPayload(payload: UpdatePayload): void {
  if (payload.schemaVersion !== RELEASE_CONTROL_SCHEMA_VERSION) throw new Error('Unsupported update manifest schema.')
  if (!payload.packageId || !payload.channel || !payload.previousVersion || !payload.nextVersion || !payload.artifactUrl) throw new Error('Update manifest has missing required fields.')
  if (!SHA256.test(payload.artifactSha256)) throw new Error('Update manifest artifactSha256 must be a lowercase SHA-256 digest.')
  if (payload.previousVersion === payload.nextVersion) throw new Error('Update manifest must move to a different version.')
}

export function canonicalUpdatePayload(payload: UpdatePayload): string {
  assertPayload(payload)
  return canonicalize(payload)
}

export function signUpdatePayload(payload: UpdatePayload, privateKeyPem: string): string {
  return sign(null, new TextEncoder().encode(canonicalUpdatePayload(payload)), privateKeyPem).toString('base64')
}

export function verifyUpdateManifest(manifest: SignedUpdateManifest, publicKeyPem: string): boolean {
  try {
    assertPayload(manifest.payload)
    if (!manifest.signatureBase64) return false
    return verify(null, new TextEncoder().encode(canonicalUpdatePayload(manifest.payload)), publicKeyPem, Buffer.from(manifest.signatureBase64, 'base64'))
  } catch {
    return false
  }
}

export function createRollbackPlan(input: Omit<RollbackPlan, 'schemaVersion' | 'requiresOperatorConfirmation'>): RollbackPlan {
  if (!input.packageId || !input.channel || !input.activeVersion || !input.targetVersion || !input.reason) throw new Error('Rollback plan has missing required fields.')
  if (input.activeVersion === input.targetVersion) throw new Error('Rollback target must differ from the active version.')
  if (!SHA256.test(input.targetArtifactSha256)) throw new Error('Rollback target must carry a lowercase SHA-256 digest.')
  return Object.freeze({ ...input, schemaVersion: RELEASE_CONTROL_SCHEMA_VERSION, requiresOperatorConfirmation: true as const })
}
