export const HISTORICAL_DATA_SCHEMA_VERSION = 1 as const

export type SchemaVersion = typeof HISTORICAL_DATA_SCHEMA_VERSION
export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue }

export type DateOnly = string & { readonly __brand: 'HistoricalDataDateOnly' }
export type Instant = string & { readonly __brand: 'HistoricalDataInstant' }
export type ConfidenceLevel = 'high' | 'medium' | 'low' | 'test'

export type SourceKind = 'official' | 'primary' | 'archive' | 'secondary' | 'generated-test'
export type SourceTrust = 'verified' | 'corroborated' | 'test-only'

export interface ChecksumMetadata {
  readonly algorithm: 'sha-256'
  readonly scope: 'scenario-pack' | 'rule-pack' | 'source'
  readonly value: string
}

export interface SignatureMetadata {
  readonly algorithm: 'ed25519'
  readonly keyId: string
  readonly value: string
}

export interface TemporalInterval {
  readonly start: DateOnly
  readonly end?: DateOnly
}

export interface SourceProvenance {
  readonly schemaVersion: SchemaVersion
  readonly kind: 'source-provenance'
  readonly sourceId: string
  readonly label: string
  readonly sourceKind: SourceKind
  readonly locator: string
  readonly retrievedAt: Instant
  readonly trust: SourceTrust
  readonly checksum?: ChecksumMetadata
  readonly signature?: SignatureMetadata
}

export interface PersonRecord {
  readonly personId: string
  readonly displayName: string
  readonly confidence: ConfidenceLevel
  readonly sourceIds: readonly string[]
}

export interface OfficeTenure {
  readonly tenureId: string
  readonly personId: string
  readonly office: string
  readonly interval: TemporalInterval
  readonly confidence: ConfidenceLevel
  readonly sourceIds: readonly string[]
}

export interface TemporalFact {
  readonly factId: string
  readonly subjectId: string
  readonly predicate: string
  readonly value: JsonValue
  readonly observedAt: DateOnly
  readonly confidence: ConfidenceLevel
  readonly sourceIds: readonly string[]
  readonly validDuring?: TemporalInterval
}

export interface RuleDefinition {
  readonly ruleId: string
  readonly description: string
  readonly expression: string
  readonly confidence: ConfidenceLevel
  readonly sourceIds: readonly string[]
}

export interface RulePack {
  readonly schemaVersion: SchemaVersion
  readonly kind: 'rule-pack'
  readonly rulePackId: string
  readonly title: string
  readonly dataCutoff: DateOnly
  readonly sourceIds: readonly string[]
  readonly rules: readonly RuleDefinition[]
  readonly checksum: ChecksumMetadata
  readonly signature?: SignatureMetadata
}

export interface ScenarioPackManifest {
  readonly schemaVersion: SchemaVersion
  readonly kind: 'scenario-pack-manifest'
  readonly packId: string
  readonly title: string
  readonly rulePackId: string
  readonly dataCutoff: DateOnly
  readonly generated: boolean
  readonly sourceIds: readonly string[]
  readonly checksum: ChecksumMetadata
  readonly signature?: SignatureMetadata
}

export interface ScenarioPack {
  readonly schemaVersion: SchemaVersion
  readonly kind: 'scenario-pack'
  readonly manifest: ScenarioPackManifest
  readonly provenance: readonly SourceProvenance[]
  readonly people: readonly PersonRecord[]
  readonly offices: readonly OfficeTenure[]
  readonly facts: readonly TemporalFact[]
  readonly rulePack: RulePack
}
