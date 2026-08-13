export const ELECTIONS_FIXTURE_SCHEMA_VERSION = 1 as const

export type SchemaVersion = typeof ELECTIONS_FIXTURE_SCHEMA_VERSION
export type DateOnly = string & { readonly __brand: 'ElectionFixtureDateOnly' }
export type Instant = string & { readonly __brand: 'ElectionFixtureInstant' }

export type SourceKind = 'official' | 'primary' | 'archive' | 'secondary' | 'generated-test'
export type SourceTrust = 'verified' | 'corroborated' | 'test-only'

export interface SourceProvenance {
  readonly schemaVersion: SchemaVersion
  readonly kind: 'source-provenance'
  readonly sourceId: string
  readonly label: string
  readonly sourceKind: SourceKind
  readonly locator: string
  readonly retrievedAt: Instant
  readonly trust: SourceTrust
}

export interface ScenarioPackManifest {
  readonly schemaVersion: SchemaVersion
  readonly kind: 'scenario-pack-manifest'
  readonly packId: string
  readonly title: string
  readonly dataCutoff: DateOnly
  readonly generated: boolean
  readonly sourceIds: readonly string[]
}

export interface CandidateResult {
  readonly candidateId: string
  readonly label: string
  readonly votes: number
}

export interface ElectionContest {
  readonly contestId: string
  readonly office: string
  readonly candidates: readonly CandidateResult[]
  readonly sourceIds: readonly string[]
}

export interface ElectionResult {
  readonly resultId: string
  readonly electionDate: DateOnly
  readonly jurisdiction: string
  readonly totalVotesCast: number
  readonly totalValidVotes: number
  readonly totalInvalidVotes: number
  readonly contest: ElectionContest
  readonly sourceIds: readonly string[]
}

export interface ScenarioPack {
  readonly schemaVersion: SchemaVersion
  readonly kind: 'scenario-pack'
  readonly manifest: ScenarioPackManifest
  readonly provenance: readonly SourceProvenance[]
  readonly results: readonly ElectionResult[]
}
