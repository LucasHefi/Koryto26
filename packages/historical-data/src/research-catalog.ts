/**
 * Runtime boundary for the research JSONL dataset.
 *
 * The research files are deliberately kept as JSONL so they can be reviewed,
 * diffed and validated by the data pipeline. This loader is the one place
 * where those files cross into the application: it parses every line,
 * validates the common provenance contract, rejects duplicate ids and keeps
 * the original records immutable. It never repairs or invents missing data.
 */

export const RESEARCH_CATALOG_SCHEMA_VERSION = 1 as const

export type ResearchTruth = 'historical_fact' | 'derived' | 'reported_claim' | 'open'

export interface ResearchRecord {
  readonly id: string
  readonly kind: string
  readonly sourceIds: readonly string[]
  readonly truth: ResearchTruth
  readonly [key: string]: unknown
}

export interface ResearchCatalogInput {
  readonly manifestJson: string
  readonly sourcesJsonl: string
  readonly peopleJsonl: string
  readonly rolesJsonl: string
  readonly governmentsJsonl: string
  readonly governmentProgramsJsonl: string
  readonly electionsJsonl: string
  readonly electionResultsJsonl: string
  readonly partiesJsonl: string
  readonly partyLeadershipJsonl: string
  readonly partyProgramsJsonl: string
  readonly positionsJsonl: string
  readonly businessInterestsJsonl: string
  readonly publicEventsJsonl: string
}

export interface ResearchCatalog {
  readonly schemaVersion: typeof RESEARCH_CATALOG_SCHEMA_VERSION
  readonly packId: string
  readonly dataCutoff: string
  readonly sources: readonly ResearchRecord[]
  readonly people: readonly ResearchRecord[]
  readonly roles: readonly ResearchRecord[]
  readonly governments: readonly ResearchRecord[]
  readonly governmentPrograms: readonly ResearchRecord[]
  readonly elections: readonly ResearchRecord[]
  readonly electionResults: readonly ResearchRecord[]
  readonly parties: readonly ResearchRecord[]
  readonly partyLeadership: readonly ResearchRecord[]
  readonly partyPrograms: readonly ResearchRecord[]
  readonly positions: readonly ResearchRecord[]
  readonly businessInterests: readonly ResearchRecord[]
  readonly publicEvents: readonly ResearchRecord[]
  readonly summary: ResearchCatalogSummary
}

export interface ResearchCatalogSummary {
  readonly totalRecords: number
  readonly collectionCounts: Readonly<Record<ResearchCollection, number>>
  readonly openCollections: readonly ResearchCollection[]
  readonly loadedCollections: readonly ResearchCollection[]
}

export type ResearchCollection =
  | 'sources'
  | 'people'
  | 'roles'
  | 'governments'
  | 'governmentPrograms'
  | 'elections'
  | 'electionResults'
  | 'parties'
  | 'partyLeadership'
  | 'partyPrograms'
  | 'positions'
  | 'businessInterests'
  | 'publicEvents'

export class ResearchCatalogValidationError extends Error {
  readonly code: 'INVALID_JSON' | 'INVALID_RECORD' | 'DUPLICATE_ID' | 'INVALID_DATE' | 'AFTER_CUTOFF' | 'INVALID_MANIFEST'
  readonly path: string

  constructor(code: ResearchCatalogValidationError['code'], message: string, path: string) {
    super(`${message} (${path})`)
    this.name = 'ResearchCatalogValidationError'
    this.code = code
    this.path = path
  }
}

const COLLECTION_INPUTS: readonly [ResearchCollection, keyof ResearchCatalogInput][] = [
  ['sources', 'sourcesJsonl'],
  ['people', 'peopleJsonl'],
  ['roles', 'rolesJsonl'],
  ['governments', 'governmentsJsonl'],
  ['governmentPrograms', 'governmentProgramsJsonl'],
  ['elections', 'electionsJsonl'],
  ['electionResults', 'electionResultsJsonl'],
  ['parties', 'partiesJsonl'],
  ['partyLeadership', 'partyLeadershipJsonl'],
  ['partyPrograms', 'partyProgramsJsonl'],
  ['positions', 'positionsJsonl'],
  ['businessInterests', 'businessInterestsJsonl'],
  ['publicEvents', 'publicEventsJsonl'],
]

const DATE_FIELDS = ['date', 'dateStart', 'dateEnd', 'documentDate', 'observedAt', 'validFrom', 'validTo'] as const
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function createEmptyResearchCatalog(): ResearchCatalog {
  return loadResearchCatalog({
    manifestJson: JSON.stringify({ schemaVersion: 1, kind: 'czech-politics-research-dataset', packId: 'empty-runtime-fixture', dataCutoff: '2099-12-31' }),
    sourcesJsonl: '',
    peopleJsonl: '',
    rolesJsonl: '',
    governmentsJsonl: '',
    governmentProgramsJsonl: '',
    electionsJsonl: '',
    electionResultsJsonl: '',
    partiesJsonl: '',
    partyLeadershipJsonl: '',
    partyProgramsJsonl: '',
    positionsJsonl: '',
    businessInterestsJsonl: '',
    publicEventsJsonl: '',
  })
}

export function loadResearchCatalog(input: ResearchCatalogInput): ResearchCatalog {
  const manifest = parseJsonObject(input.manifestJson, 'manifest.json')
  if (manifest.schemaVersion !== RESEARCH_CATALOG_SCHEMA_VERSION || manifest.kind !== 'czech-politics-research-dataset') {
    throw new ResearchCatalogValidationError('INVALID_MANIFEST', 'Unsupported research dataset manifest.', '$')
  }
  const packId = requiredText(manifest.packId, '$.packId')
  const dataCutoff = requiredDate(manifest.dataCutoff, '$.dataCutoff')

  const collections = {} as Record<ResearchCollection, readonly ResearchRecord[]>
  for (const [collection, field] of COLLECTION_INPUTS) {
    collections[collection] = parseJsonl(input[field], field, dataCutoff, collection)
  }

  const collectionCounts = Object.fromEntries(COLLECTION_INPUTS.map(([collection]) => [collection, collections[collection].length])) as Record<ResearchCollection, number>
  const loadedCollections = COLLECTION_INPUTS.filter(([collection]) => collections[collection].length > 0).map(([collection]) => collection)
  const openCollections = COLLECTION_INPUTS.filter(([collection]) => collections[collection].length === 0).map(([collection]) => collection)
  const totalRecords = Object.values(collectionCounts).reduce((sum, count) => sum + count, 0)

  return Object.freeze({
    schemaVersion: RESEARCH_CATALOG_SCHEMA_VERSION,
    packId,
    dataCutoff,
    ...collections,
    summary: Object.freeze({
      totalRecords,
      collectionCounts: Object.freeze(collectionCounts),
      openCollections: Object.freeze(openCollections),
      loadedCollections: Object.freeze(loadedCollections),
    }),
  }) as ResearchCatalog
}

function parseJsonl(jsonl: string, label: string, cutoff: string, collection: ResearchCollection): readonly ResearchRecord[] {
  if (typeof jsonl !== 'string') throw new ResearchCatalogValidationError('INVALID_RECORD', 'JSONL input must be a string.', label)
  const records: ResearchRecord[] = []
  const ids = new Set<string>()
  for (const [lineIndex, rawLine] of jsonl.split(/\r?\n/).entries()) {
    const line = rawLine.trim()
    if (line === '') continue
    const path = `${label}:${lineIndex + 1}`
    let parsed: unknown
    try {
      parsed = JSON.parse(line) as unknown
    } catch (error) {
      throw new ResearchCatalogValidationError('INVALID_JSON', error instanceof Error ? error.message : 'Invalid JSON.', path)
    }
    if (!isRecord(parsed)) throw new ResearchCatalogValidationError('INVALID_RECORD', 'Every JSONL line must be an object.', path)
    const id = requiredText(collection === 'sources' && parsed.id === undefined ? parsed.sourceId : parsed.id, `${path}.${collection === 'sources' && parsed.id === undefined ? 'sourceId' : 'id'}`)
    if (ids.has(id)) throw new ResearchCatalogValidationError('DUPLICATE_ID', `Duplicate id ${id}.`, `${path}.id`)
    ids.add(id)
    const kind = requiredText(collection === 'sources' && parsed.kind === undefined ? 'source' : parsed.kind, `${path}.kind`)
    const sourceIds = collection === 'sources' && parsed.sourceIds === undefined ? [id] : parsed.sourceIds
    if (!Array.isArray(sourceIds) || sourceIds.length === 0 || sourceIds.some((sourceId) => typeof sourceId !== 'string' || sourceId.trim() === '')) {
      throw new ResearchCatalogValidationError('INVALID_RECORD', 'sourceIds must be a non-empty string array.', `${path}.sourceIds`)
    }
    const truth = collection === 'sources' && parsed.truth === undefined ? 'historical_fact' : parsed.truth
    if (!['historical_fact', 'derived', 'reported_claim', 'open'].includes(truth as string)) {
      throw new ResearchCatalogValidationError('INVALID_RECORD', 'truth has an unsupported value.', `${path}.truth`)
    }
    for (const field of DATE_FIELDS) {
      const value = parsed[field]
      if (value === undefined || value === null) continue
      const date = requiredDate(value, `${path}.${field}`)
      if (date > cutoff) throw new ResearchCatalogValidationError('AFTER_CUTOFF', `${field} exceeds dataset cutoff ${cutoff}.`, `${path}.${field}`)
    }
    records.push(Object.freeze({ ...parsed, id, kind, sourceIds: Object.freeze([...sourceIds]), truth: truth as ResearchTruth }))
  }
  return Object.freeze(records)
}

function parseJsonObject(json: string, label: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json) as unknown
    if (!isRecord(parsed)) throw new Error('Expected an object.')
    return parsed
  } catch (error) {
    throw new ResearchCatalogValidationError('INVALID_JSON', error instanceof Error ? error.message : 'Invalid JSON.', label)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function requiredText(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new ResearchCatalogValidationError('INVALID_RECORD', 'Expected a non-empty string.', path)
  return value
}

function requiredDate(value: unknown, path: string): string {
  const text = requiredText(value, path)
  const parsed = DATE_PATTERN.test(text) ? new Date(`${text}T00:00:00.000Z`) : new Date(Number.NaN)
  const [year, month, day] = text.split('-').map(Number)
  if (Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() !== year || parsed.getUTCMonth() + 1 !== month || parsed.getUTCDate() !== day) {
    throw new ResearchCatalogValidationError('INVALID_DATE', `Invalid ISO date ${text}.`, path)
  }
  return text
}
