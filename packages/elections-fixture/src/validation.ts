import type {
  CandidateResult,
  DateOnly,
  ElectionContest,
  ElectionResult,
  Instant,
  ScenarioPack,
  ScenarioPackManifest,
  SchemaVersion,
  SourceKind,
  SourceProvenance,
  SourceTrust,
} from './types.ts'

export type ElectionFixtureValidationCode =
  | 'INVALID_PACK'
  | 'INVALID_FIELD'
  | 'INVALID_DATE'
  | 'INVALID_TOTALS'
  | 'INCONSISTENT_TOTALS'
  | 'MISSING_PROVENANCE'
  | 'MISSING_SOURCE'
  | 'DUPLICATE_ID'

export class ElectionFixtureValidationError extends Error {
  override readonly name = 'ElectionFixtureValidationError'
  readonly code: ElectionFixtureValidationCode
  readonly path: string

  constructor(code: ElectionFixtureValidationCode, message: string, path: string) {
    super(`${message} (${path})`)
    this.code = code
    this.path = path
  }
}

type RecordLike = Record<string, unknown>

export function loadScenarioPackValue(value: unknown): ScenarioPack {
  const pack = requiredRecord(value, '$', 'ScenarioPack must be a plain object.')
  rejectUnknownFields(pack, ['schemaVersion', 'kind', 'manifest', 'provenance', 'results'], '$')
  if (pack.schemaVersion !== 1 || pack.kind !== 'scenario-pack') {
    fail('INVALID_PACK', 'Expected schemaVersion 1 and kind scenario-pack.', '$')
  }

  const manifest = parseManifest(pack.manifest, '$.manifest')
  const provenance = parseProvenance(pack.provenance, '$.provenance')
  const knownSources = new Set(provenance.map((source) => source.sourceId))
  requireKnownSources(manifest.sourceIds, knownSources, '$.manifest.sourceIds')
  const results = parseResults(pack.results, knownSources)

  return {
    schemaVersion: 1,
    kind: 'scenario-pack',
    manifest,
    provenance,
    results,
  }
}

function parseManifest(value: unknown, path: string): ScenarioPackManifest {
  const record = requiredRecord(value, path, 'ScenarioPackManifest must be a plain object.')
  rejectUnknownFields(record, ['schemaVersion', 'kind', 'packId', 'title', 'dataCutoff', 'generated', 'sourceIds'], path)
  if (record.schemaVersion !== 1 || record.kind !== 'scenario-pack-manifest') {
    fail('INVALID_PACK', 'Invalid ScenarioPackManifest discriminator.', path)
  }
  return {
    schemaVersion: 1,
    kind: 'scenario-pack-manifest',
    packId: requiredId(record.packId, `${path}.packId`),
    title: requiredText(record.title, `${path}.title`),
    dataCutoff: dateOnly(record.dataCutoff, `${path}.dataCutoff`),
    generated: requiredBoolean(record.generated, `${path}.generated`),
    sourceIds: stringList(record.sourceIds, `${path}.sourceIds`),
  }
}

function parseProvenance(value: unknown, path: string): SourceProvenance[] {
  if (!Array.isArray(value) || value.length === 0) {
    fail('MISSING_PROVENANCE', 'At least one source provenance record is required.', path)
  }
  const ids = new Set<string>()
  return value.map((item, index) => {
    const itemPath = `${path}[${index}]`
    const record = requiredRecord(item, itemPath, 'Source provenance must be a plain object.')
    rejectUnknownFields(record, ['schemaVersion', 'kind', 'sourceId', 'label', 'sourceKind', 'locator', 'retrievedAt', 'trust'], itemPath)
    if (record.schemaVersion !== 1 || record.kind !== 'source-provenance') {
      fail('INVALID_PACK', 'Invalid SourceProvenance discriminator.', itemPath)
    }
    const sourceId = requiredId(record.sourceId, `${itemPath}.sourceId`)
    if (ids.has(sourceId)) fail('DUPLICATE_ID', `Duplicate sourceId ${sourceId}.`, `${itemPath}.sourceId`)
    ids.add(sourceId)

    const sourceKind = enumValue(record.sourceKind, ['official', 'primary', 'archive', 'secondary', 'generated-test'], `${itemPath}.sourceKind`)
    const trust = enumValue(record.trust, ['verified', 'corroborated', 'test-only'], `${itemPath}.trust`)
    const locator = requiredText(record.locator, `${itemPath}.locator`)
    if (sourceKind === 'generated-test' && (trust !== 'test-only' || !locator.startsWith('fixture://'))) {
      fail('INVALID_FIELD', 'generated-test provenance must use test-only trust and a fixture:// locator.', itemPath)
    }

    return {
      schemaVersion: 1,
      kind: 'source-provenance',
      sourceId,
      label: requiredText(record.label, `${itemPath}.label`),
      sourceKind,
      locator,
      retrievedAt: instant(record.retrievedAt, `${itemPath}.retrievedAt`),
      trust,
    }
  })
}

function parseResults(value: unknown, knownSources: ReadonlySet<string>): ElectionResult[] {
  if (!Array.isArray(value) || value.length === 0) {
    fail('INVALID_FIELD', 'ScenarioPack must contain at least one election result.', '$.results')
  }
  const ids = new Set<string>()
  return value.map((item, index) => {
    const path = `$.results[${index}]`
    const record = requiredRecord(item, path, 'ElectionResult must be a plain object.')
    rejectUnknownFields(record, ['resultId', 'electionDate', 'jurisdiction', 'totalVotesCast', 'totalValidVotes', 'totalInvalidVotes', 'contest', 'sourceIds'], path)
    const resultId = requiredId(record.resultId, `${path}.resultId`)
    if (ids.has(resultId)) fail('DUPLICATE_ID', `Duplicate resultId ${resultId}.`, `${path}.resultId`)
    ids.add(resultId)
    const sourceIds = stringList(record.sourceIds, `${path}.sourceIds`)
    requireKnownSources(sourceIds, knownSources, `${path}.sourceIds`)
    const totalVotesCast = nonNegativeInteger(record.totalVotesCast, `${path}.totalVotesCast`)
    const totalValidVotes = nonNegativeInteger(record.totalValidVotes, `${path}.totalValidVotes`)
    const totalInvalidVotes = nonNegativeInteger(record.totalInvalidVotes, `${path}.totalInvalidVotes`)
    const contest = parseContest(record.contest, knownSources, `${path}.contest`)

    const candidateVotes = contest.candidates.reduce((sum, candidate) => sum + candidate.votes, 0)
    if (candidateVotes !== totalValidVotes) {
      fail('INCONSISTENT_TOTALS', 'Candidate votes must equal totalValidVotes.', `${path}.contest.candidates`)
    }
    if (totalValidVotes + totalInvalidVotes !== totalVotesCast) {
      fail('INCONSISTENT_TOTALS', 'totalValidVotes plus totalInvalidVotes must equal totalVotesCast.', `${path}.totalVotesCast`)
    }

    return {
      resultId,
      electionDate: dateOnly(record.electionDate, `${path}.electionDate`),
      jurisdiction: requiredText(record.jurisdiction, `${path}.jurisdiction`),
      totalVotesCast,
      totalValidVotes,
      totalInvalidVotes,
      contest,
      sourceIds,
    }
  })
}

function parseContest(value: unknown, knownSources: ReadonlySet<string>, path: string): ElectionContest {
  const record = requiredRecord(value, path, 'ElectionContest must be a plain object.')
  rejectUnknownFields(record, ['contestId', 'office', 'candidates', 'sourceIds'], path)
  const sourceIds = stringList(record.sourceIds, `${path}.sourceIds`)
  requireKnownSources(sourceIds, knownSources, `${path}.sourceIds`)
  if (!Array.isArray(record.candidates) || record.candidates.length === 0) {
    fail('INVALID_FIELD', 'Contest must contain at least one candidate.', `${path}.candidates`)
  }
  const candidateIds = new Set<string>()
  const candidates = record.candidates.map((item, index) => {
    const candidatePath = `${path}.candidates[${index}]`
    const candidate = requiredRecord(item, candidatePath, 'CandidateResult must be a plain object.')
    rejectUnknownFields(candidate, ['candidateId', 'label', 'votes'], candidatePath)
    const candidateId = requiredId(candidate.candidateId, `${candidatePath}.candidateId`)
    if (candidateIds.has(candidateId)) fail('DUPLICATE_ID', `Duplicate candidateId ${candidateId}.`, `${candidatePath}.candidateId`)
    candidateIds.add(candidateId)
    return {
      candidateId,
      label: requiredText(candidate.label, `${candidatePath}.label`),
      votes: nonNegativeInteger(candidate.votes, `${candidatePath}.votes`),
    }
  })
  return {
    contestId: requiredId(record.contestId, `${path}.contestId`),
    office: requiredText(record.office, `${path}.office`),
    candidates,
    sourceIds,
  }
}

function requireKnownSources(sourceIds: readonly string[], knownSources: ReadonlySet<string>, path: string): void {
  for (let index = 0; index < sourceIds.length; index += 1) {
    const sourceId = sourceIds[index]
    if (sourceId === undefined || !knownSources.has(sourceId)) {
      fail('MISSING_SOURCE', `No provenance record exists for ${sourceId ?? 'unknown source'}.`, `${path}[${index}]`)
    }
  }
}

function isRecord(value: unknown): value is RecordLike {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function requiredRecord(value: unknown, path: string, message: string): RecordLike {
  if (!isRecord(value)) fail('INVALID_FIELD', message, path)
  return value
}

function rejectUnknownFields(record: RecordLike, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(record)) {
    if (allowed.indexOf(key) === -1) fail('INVALID_FIELD', `Unknown field ${key}.`, `${path}.${key}`)
  }
}

function requiredText(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) fail('INVALID_FIELD', 'Expected a non-empty string.', path)
  return value
}

function requiredId(value: unknown, path: string): string {
  const text = requiredText(value, path)
  if (!/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(text)) fail('INVALID_FIELD', 'Identifier contains unsupported characters.', path)
  return text
}

function requiredBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail('INVALID_FIELD', 'Expected a boolean.', path)
  return value
}

function stringList(value: unknown, path: string): string[] {
  if (!Array.isArray(value) || value.length === 0) fail('INVALID_FIELD', 'Expected a non-empty string array.', path)
  return value.map((item, index) => requiredId(item, `${path}[${index}]`))
}

function nonNegativeInteger(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail('INVALID_TOTALS', 'Vote totals must be finite, non-negative safe integers.', path)
  }
  return value
}

function enumValue<T extends string>(value: unknown, values: readonly T[], path: string): T {
  if (typeof value !== 'string' || values.indexOf(value as T) === -1) fail('INVALID_FIELD', `Expected one of: ${values.join(', ')}.`, path)
  return value as T
}

function dateOnly(value: unknown, path: string): DateOnly {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('INVALID_DATE', 'Expected an ISO calendar date (YYYY-MM-DD).', path)
  const [yearText, monthText, dayText] = value.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  if (daysInMonth === undefined || day < 1 || day > daysInMonth) fail('INVALID_DATE', 'Invalid calendar date.', path)
  return value as DateOnly
}

function instant(value: unknown, path: string): Instant {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value) || Number.isNaN(Date.parse(value))) {
    fail('INVALID_DATE', 'Expected an RFC 3339 UTC instant.', path)
  }
  return value as Instant
}

function fail(code: ElectionFixtureValidationCode, message: string, path: string): never {
  throw new ElectionFixtureValidationError(code, message, path)
}
