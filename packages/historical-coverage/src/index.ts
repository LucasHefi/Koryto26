export const HISTORICAL_COVERAGE_SCHEMA_VERSION = 1 as const

export type CoverageSchemaVersion = typeof HISTORICAL_COVERAGE_SCHEMA_VERSION
export type DateOnly = string & { readonly __brand: 'HistoricalCoverageDateOnly' }
export type PackStatus = 'available' | 'partial' | 'missing'
export type Completeness = 'complete' | 'partial' | 'missing'
export type CoverageStatus = 'PASS' | 'PARTIAL' | 'OPEN'
export type CoverageGapCode =
  | 'UNSUPPORTED_DATE'
  | 'UNMAPPED_DATE'
  | 'MISSING_PACK'
  | 'PARTIAL_PACK'
  | 'INCOMPLETE_SOURCES'
  | 'INCOMPLETE_PROVENANCE'

export interface CoverageDateRange {
  readonly start: DateOnly
  readonly end: DateOnly
}

export interface CoverageEntry {
  readonly entryId: string
  readonly range: CoverageDateRange
  readonly packId: string | null
  readonly packStatus: PackStatus
  readonly sourceCompleteness: Completeness
  readonly provenanceCompleteness: Completeness
}

export interface CoverageEntryInput {
  readonly entryId: string
  readonly range: { readonly start: string; readonly end: string }
  readonly packId: string | null
  readonly packStatus: PackStatus
  readonly sourceCompleteness: Completeness
  readonly provenanceCompleteness: Completeness
}

export interface CoverageRegistryInput {
  readonly schemaVersion: CoverageSchemaVersion
  readonly startDate: string
  readonly dataCutoff: string
  readonly entries: readonly CoverageEntryInput[]
}

export interface CoverageRegistry {
  readonly schemaVersion: CoverageSchemaVersion
  readonly startDate: DateOnly
  readonly dataCutoff: DateOnly
  readonly entries: readonly CoverageEntry[]
}

export type CoverageMatrix = CoverageRegistry

export interface CoverageGap {
  readonly code: CoverageGapCode
  readonly range: CoverageDateRange
  readonly entryId: string | null
  readonly message: string
}

export interface CoverageQueryResult {
  readonly date: DateOnly
  readonly status: CoverageStatus
  readonly entries: readonly CoverageEntry[]
  readonly entryIds: readonly string[]
  readonly gaps: readonly CoverageGap[]
}

export interface CoverageReport {
  readonly schemaVersion: CoverageSchemaVersion
  readonly startDate: DateOnly
  readonly dataCutoff: DateOnly
  readonly status: CoverageStatus
  readonly entries: readonly CoverageEntry[]
  readonly gaps: readonly CoverageGap[]
  readonly summary: {
    readonly entries: number
    readonly available: number
    readonly partial: number
    readonly missing: number
    readonly gaps: number
  }
}

export class CoverageRegistryValidationError extends Error {
  readonly code: 'INVALID_DATE' | 'INVALID_RANGE' | 'INVALID_ENTRY' | 'OVERLAPPING_RANGES' | 'INVALID_SCHEMA'
  readonly path: string

  constructor(
    code: CoverageRegistryValidationError['code'],
    message: string,
    path: string,
  ) {
    super(message)
    this.name = 'CoverageRegistryValidationError'
    this.code = code
    this.path = path
  }
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

export function parseDateOnly(value: string): DateOnly {
  const match = DATE_PATTERN.exec(value)
  if (match === null) throw new CoverageRegistryValidationError('INVALID_DATE', `Invalid calendar date: ${value}.`, '$')

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = month === 2
    ? (leapYear ? 29 : 28)
    : ([4, 6, 9, 11].includes(month) ? 30 : 31)

  if (month < 1 || month > 12 || day < 1 || day > daysInMonth) {
    throw new CoverageRegistryValidationError('INVALID_DATE', `Invalid calendar date: ${value}.`, '$')
  }
  return value as DateOnly
}

export function createCoverageRegistry(input: CoverageRegistryInput): CoverageRegistry {
  if (input.schemaVersion !== HISTORICAL_COVERAGE_SCHEMA_VERSION) {
    throw new CoverageRegistryValidationError('INVALID_SCHEMA', 'Expected historical coverage schema version 1.', '$.schemaVersion')
  }

  const startDate = parseDateAt(input.startDate, '$.startDate')
  const dataCutoff = parseDateAt(input.dataCutoff, '$.dataCutoff')
  if (dataCutoff < startDate) {
    throw new CoverageRegistryValidationError('INVALID_RANGE', 'dataCutoff must not precede startDate.', '$.dataCutoff')
  }

  const entries = input.entries.map((entry, index) => parseEntry(entry, index, startDate, dataCutoff))
  const sortedEntries = [...entries].sort(compareEntries)
  for (let index = 1; index < sortedEntries.length; index += 1) {
    const previous = sortedEntries[index - 1]!
    const current = sortedEntries[index]!
    if (current.range.start <= previous.range.end) {
      throw new CoverageRegistryValidationError(
        'OVERLAPPING_RANGES',
        `Coverage ranges ${previous.entryId} and ${current.entryId} overlap.`,
        `$.entries[${index}]`,
      )
    }
  }

  return Object.freeze({
    schemaVersion: HISTORICAL_COVERAGE_SCHEMA_VERSION,
    startDate,
    dataCutoff,
    entries: Object.freeze(sortedEntries),
  })
}

export function queryCoverage(registry: CoverageRegistry, date: DateOnly | string): CoverageQueryResult {
  const normalizedDate = parseDateAt(date, '$.date')
  if (normalizedDate < registry.startDate || normalizedDate > registry.dataCutoff) {
    return {
      date: normalizedDate,
      status: 'OPEN',
      entries: [],
      entryIds: [],
      gaps: [makeGap(
        'UNSUPPORTED_DATE',
        normalizedDate,
        null,
        `Date ${normalizedDate} is outside the supported range ${registry.startDate}..${registry.dataCutoff}.`,
      )],
    }
  }

  const entries = registry.entries.filter((entry) => isInRange(entry.range, normalizedDate))
  if (entries.length === 0) {
    return {
      date: normalizedDate,
      status: 'OPEN',
      entries: [],
      entryIds: [],
      gaps: [makeGap('UNMAPPED_DATE', normalizedDate, null, `No coverage entry maps date ${normalizedDate}.`)],
    }
  }

  const gaps = entries.flatMap((entry) => gapsForEntry(entry, normalizedDate))
  return {
    date: normalizedDate,
    status: statusForGaps(gaps),
    entries,
    entryIds: entries.map((entry) => entry.entryId),
    gaps,
  }
}

export function buildCoverageReport(registry: CoverageRegistry): CoverageReport {
  const entries = [...registry.entries].sort(compareEntries)
  const gaps: CoverageGap[] = []
  let cursor = registry.startDate

  for (const entry of entries) {
    if (cursor < entry.range.start) {
      gaps.push(makeGap(
        'UNMAPPED_DATE',
        { start: cursor, end: previousDate(entry.range.start) },
        null,
        `No coverage entry maps ${cursor}..${previousDate(entry.range.start)}.`,
      ))
    }
    gaps.push(...gapsForEntry(entry, entry.range))
    cursor = nextDate(entry.range.end)
  }

  if (cursor <= registry.dataCutoff) {
    gaps.push(makeGap(
      'UNMAPPED_DATE',
      { start: cursor, end: registry.dataCutoff },
      null,
      `No coverage entry maps ${cursor}..${registry.dataCutoff}.`,
    ))
  }

  const orderedGaps = [...gaps].sort(compareGaps)
  const status = statusForGaps(orderedGaps)
  return {
    schemaVersion: HISTORICAL_COVERAGE_SCHEMA_VERSION,
    startDate: registry.startDate,
    dataCutoff: registry.dataCutoff,
    status,
    entries,
    gaps: orderedGaps,
    summary: {
      entries: entries.length,
      available: entries.filter((entry) => entry.packStatus === 'available').length,
      partial: entries.filter((entry) => entry.packStatus === 'partial').length,
      missing: entries.filter((entry) => entry.packStatus === 'missing').length,
      gaps: orderedGaps.length,
    },
  }
}

export const createCoverageMatrix = createCoverageRegistry
export const queryCoverageMatrix = queryCoverage
export const buildCoverageMatrixReport = buildCoverageReport

function parseDateAt(value: string, path: string): DateOnly {
  try {
    return parseDateOnly(value)
  } catch (error: unknown) {
    if (error instanceof CoverageRegistryValidationError) {
      throw new CoverageRegistryValidationError(error.code, error.message, path)
    }
    throw error
  }
}

function parseEntry(
  input: CoverageEntryInput,
  index: number,
  registryStart: DateOnly,
  dataCutoff: DateOnly,
): CoverageEntry {
  const path = `$.entries[${index}]`
  if (input.entryId.trim() === '') throw new CoverageRegistryValidationError('INVALID_ENTRY', 'entryId must not be empty.', `${path}.entryId`)
  if (input.packStatus === 'missing' && input.packId !== null) {
    throw new CoverageRegistryValidationError('INVALID_ENTRY', 'Missing packs must have packId null.', `${path}.packId`)
  }
  if (input.packStatus !== 'missing' && input.packId === null) {
    throw new CoverageRegistryValidationError('INVALID_ENTRY', 'Available or partial packs require a packId.', `${path}.packId`)
  }

  const start = parseDateAt(input.range.start, `${path}.range.start`)
  const end = parseDateAt(input.range.end, `${path}.range.end`)
  if (end < start) throw new CoverageRegistryValidationError('INVALID_RANGE', 'Coverage range end must not precede start.', `${path}.range`)
  if (start < registryStart || end > dataCutoff) {
    throw new CoverageRegistryValidationError('INVALID_RANGE', 'Coverage range must stay within startDate..dataCutoff.', `${path}.range`)
  }

  return {
    entryId: input.entryId,
    range: Object.freeze({ start, end }),
    packId: input.packId,
    packStatus: input.packStatus,
    sourceCompleteness: input.sourceCompleteness,
    provenanceCompleteness: input.provenanceCompleteness,
  }
}

function isInRange(range: CoverageDateRange, date: DateOnly): boolean {
  return range.start <= date && date <= range.end
}

function gapsForEntry(entry: CoverageEntry, date: DateOnly | CoverageDateRange): CoverageGap[] {
  const range = typeof date === 'string' ? { start: date, end: date } : date
  const gaps: CoverageGap[] = []
  if (entry.packStatus === 'missing') {
    gaps.push(makeGap('MISSING_PACK', range, entry.entryId, `Coverage entry ${entry.entryId} has no acquired pack.`))
    return gaps
  }
  if (entry.packStatus === 'partial') {
    gaps.push(makeGap('PARTIAL_PACK', range, entry.entryId, `Coverage entry ${entry.entryId} has a partial pack.`))
  }
  if (entry.sourceCompleteness !== 'complete') {
    gaps.push(makeGap('INCOMPLETE_SOURCES', range, entry.entryId, `Coverage entry ${entry.entryId} has ${entry.sourceCompleteness} source completeness.`))
  }
  if (entry.provenanceCompleteness !== 'complete') {
    gaps.push(makeGap('INCOMPLETE_PROVENANCE', range, entry.entryId, `Coverage entry ${entry.entryId} has ${entry.provenanceCompleteness} provenance completeness.`))
  }
  return gaps
}

function makeGap(
  code: CoverageGapCode,
  range: DateOnly | CoverageDateRange,
  entryId: string | null,
  message: string,
): CoverageGap {
  const normalizedRange = typeof range === 'string' ? { start: range, end: range } : range
  return {
    code,
    range: Object.freeze(normalizedRange),
    entryId,
    message,
  }
}

function statusForGaps(gaps: readonly CoverageGap[]): CoverageStatus {
  if (gaps.some((gap) => gap.code === 'UNSUPPORTED_DATE' || gap.code === 'UNMAPPED_DATE' || gap.code === 'MISSING_PACK')) return 'OPEN'
  if (gaps.length > 0) return 'PARTIAL'
  return 'PASS'
}

function compareEntries(left: CoverageEntry, right: CoverageEntry): number {
  return left.range.start.localeCompare(right.range.start)
    || left.range.end.localeCompare(right.range.end)
    || left.entryId.localeCompare(right.entryId)
}

function compareGaps(left: CoverageGap, right: CoverageGap): number {
  return left.range.start.localeCompare(right.range.start)
    || left.range.end.localeCompare(right.range.end)
    || left.code.localeCompare(right.code)
    || (left.entryId ?? '').localeCompare(right.entryId ?? '')
}

function nextDate(date: DateOnly): DateOnly {
  return dateFromOrdinal(toOrdinal(date) + 1)
}

function previousDate(date: DateOnly): DateOnly {
  return dateFromOrdinal(toOrdinal(date) - 1)
}

function toOrdinal(date: DateOnly): number {
  const [year, month, day] = date.split('-').map(Number)
  return Math.floor(Date.UTC(year!, month! - 1, day!) / 86_400_000)
}

function dateFromOrdinal(ordinal: number): DateOnly {
  const value = new Date(ordinal * 86_400_000).toISOString().slice(0, 10)
  return value as DateOnly
}
