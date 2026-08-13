export const NORMALIZED_FACTS_SCHEMA_VERSION = 1 as const

export type ValidationStatus = 'PASS' | 'PARTIAL' | 'OPEN'
export type FindingSeverity = 'error' | 'warning' | 'open'
export type DateOnly = string
export type ConfidenceLevel = 'high' | 'medium' | 'low' | 'test'
export type SourceKind = 'official' | 'primary' | 'archive' | 'secondary' | 'generated-test'
export type SourceTrust = 'verified' | 'corroborated' | 'test-only'
export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }

export interface NormalizedSource {
  sourceId: string
  label: string
  sourceKind: SourceKind
  locator: string
  trust: SourceTrust
}

export interface TemporalInterval {
  start: DateOnly
  end?: DateOnly
}

export interface NormalizedIdentity {
  identityId: string
  canonicalName: string
  confidence: ConfidenceLevel
  sourceIds: string[]
}

export interface NormalizedMandate {
  mandateId: string
  identityId: string
  office: string
  interval: TemporalInterval
  observedAt: DateOnly
  confidence: ConfidenceLevel
  sourceIds: string[]
}

export interface NormalizedFact {
  factId: string
  identityId: string
  predicate: string
  value: JsonValue
  observedAt: DateOnly
  confidence: ConfidenceLevel
  sourceIds: string[]
  interval?: TemporalInterval
}

export interface MandateTotal {
  identityId: string
  total: number
}

export interface CrossPackReference {
  referenceId: string
  targetPackId: string
  targetIdentityId: string
  relation: string
}

export interface NormalizedFactsPack {
  schemaVersion: typeof NORMALIZED_FACTS_SCHEMA_VERSION
  kind: 'normalized-facts-pack'
  packId: string
  dataCutoff: DateOnly
  sources: NormalizedSource[]
  identities: NormalizedIdentity[]
  facts: NormalizedFact[]
  mandates: NormalizedMandate[]
  mandateTotals: MandateTotal[]
  declaredMandateTotal: number
  crossPackReferences: CrossPackReference[]
}

export interface ValidationOptions {
  knownPacks?: readonly NormalizedFactsPack[]
}

export type ValidationCheckName =
  | 'json-safety'
  | 'input-shape'
  | 'temporal-intervals'
  | 'mandate-totals'
  | 'source-references'
  | 'confidence-trust-policy'
  | 'duplicate-identities'
  | 'cross-pack-references'

export interface ValidationFinding {
  severity: FindingSeverity
  code: string
  path: string
  message: string
  check: ValidationCheckName
}

export interface ValidationCheck {
  name: ValidationCheckName
  status: ValidationStatus
  findingCount: number
}

export interface ValidationReport {
  schemaVersion: typeof NORMALIZED_FACTS_SCHEMA_VERSION
  status: ValidationStatus
  packId: string | null
  checks: ValidationCheck[]
  findings: ValidationFinding[]
  summary: {
    errors: number
    warnings: number
    open: number
  }
}

type RecordLike = { [key: string]: unknown }
type ParsedMandate = { identityId: string; intervalValid: boolean }
type FindingInput = Omit<ValidationFinding, 'check'>

const CHECK_NAMES: readonly ValidationCheckName[] = [
  'json-safety',
  'input-shape',
  'temporal-intervals',
  'mandate-totals',
  'source-references',
  'confidence-trust-policy',
  'duplicate-identities',
  'cross-pack-references',
]

export function validateNormalizedFacts(input: unknown, options: ValidationOptions = {}): ValidationReport {
  const findings: ValidationFinding[] = []
  const add = (check: ValidationCheckName, finding: FindingInput): void => {
    findings.push({ ...finding, check })
  }

  const safetyIssue = findJsonSafetyIssue(input)
  if (safetyIssue !== undefined) {
    add('json-safety', {
      severity: 'error',
      code: 'NON_JSON_SAFE_INPUT',
      path: safetyIssue.path,
      message: safetyIssue.message,
    })
  }

  const pack = asRecord(input)
  if (pack === undefined) {
    add('input-shape', {
      severity: 'error',
      code: 'INVALID_INPUT_SHAPE',
      path: '$',
      message: 'Normalized facts pack must be a plain object.',
    })
    return makeReport(null, findings)
  }

  rejectUnknownFields(pack, [
    'schemaVersion', 'kind', 'packId', 'dataCutoff', 'sources', 'identities', 'facts',
    'mandates', 'mandateTotals', 'declaredMandateTotal', 'crossPackReferences',
  ], '$', add)

  if (pack.schemaVersion !== NORMALIZED_FACTS_SCHEMA_VERSION || pack.kind !== 'normalized-facts-pack') {
    add('input-shape', {
      severity: 'error',
      code: 'INVALID_SCHEMA',
      path: '$',
      message: 'Expected schemaVersion 1 and kind normalized-facts-pack.',
    })
  }

  const packId = readId(pack.packId, '$.packId', 'input-shape', add)
  const cutoff = readDate(pack.dataCutoff, '$.dataCutoff', 'temporal-intervals', add)
  const sourceRecords = readArray(pack.sources, '$.sources', 'input-shape', add)
  const identityRecords = readArray(pack.identities, '$.identities', 'input-shape', add)
  const factRecords = readArray(pack.facts, '$.facts', 'input-shape', add)
  const mandateRecords = readArray(pack.mandates, '$.mandates', 'input-shape', add)
  const totalRecords = readArray(pack.mandateTotals, '$.mandateTotals', 'mandate-totals', add)
  const crossPackRecords = readArray(pack.crossPackReferences, '$.crossPackReferences', 'cross-pack-references', add)

  const sources = parseSources(sourceRecords, add)
  const identities = parseIdentities(identityRecords, sources, add)
  parseFacts(factRecords, cutoff, sources, identities, add)
  const mandates = parseMandates(mandateRecords, cutoff, sources, identities, add)
  const totals = parseMandateTotals(totalRecords, identities, add)

  const declaredTotal = readNonNegativeInteger(pack.declaredMandateTotal, '$.declaredMandateTotal', 'mandate-totals', add)
  compareMandateTotals(mandates, identities, totals, declaredTotal, add)
  parseCrossPackReferences(crossPackRecords, packId, identities, options.knownPacks, add)

  return makeReport(packId, findings)
}

function parseSources(
  records: readonly unknown[] | undefined,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): Map<string, NormalizedSource> {
  const sources = new Map<string, NormalizedSource>()
  if (records === undefined) return sources
  for (let index = 0; index < records.length; index += 1) {
    const path = `$.sources[${index}]`
    const record = asRecord(records[index])
    if (record === undefined) {
      add('input-shape', finding('INVALID_RECORD', path, 'Source must be a plain object.'))
      continue
    }
    rejectUnknownFields(record, ['sourceId', 'label', 'sourceKind', 'locator', 'trust'], path, add)
    const sourceId = readId(record.sourceId, `${path}.sourceId`, 'source-references', add)
    const label = readText(record.label, `${path}.label`, 'source-references', add)
    const locator = readText(record.locator, `${path}.locator`, 'source-references', add)
    const sourceKind = readEnum(record.sourceKind, ['official', 'primary', 'archive', 'secondary', 'generated-test'], `${path}.sourceKind`, 'confidence-trust-policy', add)
    const trust = readEnum(record.trust, ['verified', 'corroborated', 'test-only'], `${path}.trust`, 'confidence-trust-policy', add)
    if (sourceId === undefined || label === undefined || locator === undefined || sourceKind === undefined || trust === undefined) continue
    if (sources.has(sourceId)) {
      add('source-references', finding('DUPLICATE_SOURCE_ID', `${path}.sourceId`, `Source ID ${sourceId} occurs more than once.`))
      continue
    }
    if (sourceKind === 'generated-test' && trust !== 'test-only') {
      add('confidence-trust-policy', finding('TRUST_SOURCE_KIND_MISMATCH', `${path}.trust`, 'generated-test sources must use test-only trust.'))
    }
    if (sourceKind === 'generated-test' && !locator.startsWith('fixture://')) {
      add('confidence-trust-policy', finding('TEST_SOURCE_LOCATOR_REQUIRED', `${path}.locator`, 'generated-test sources must use a fixture:// locator.'))
    }
    if (trust === 'test-only' && sourceKind !== 'generated-test') {
      add('confidence-trust-policy', finding('TRUST_SOURCE_KIND_MISMATCH', `${path}.sourceKind`, 'test-only trust is reserved for generated-test sources.'))
    }
    sources.set(sourceId, { sourceId, label, locator, sourceKind, trust })
  }
  return sources
}

function parseIdentities(
  records: readonly unknown[] | undefined,
  sources: ReadonlyMap<string, NormalizedSource>,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): Map<string, NormalizedIdentity> {
  const identities = new Map<string, NormalizedIdentity>()
  const names = new Map<string, string>()
  if (records === undefined) return identities
  for (let index = 0; index < records.length; index += 1) {
    const path = `$.identities[${index}]`
    const record = asRecord(records[index])
    if (record === undefined) {
      add('input-shape', finding('INVALID_RECORD', path, 'Identity must be a plain object.'))
      continue
    }
    rejectUnknownFields(record, ['identityId', 'canonicalName', 'confidence', 'sourceIds'], path, add)
    const identityId = readId(record.identityId, `${path}.identityId`, 'duplicate-identities', add)
    const canonicalName = readText(record.canonicalName, `${path}.canonicalName`, 'duplicate-identities', add)
    const confidence = readEnum(record.confidence, ['high', 'medium', 'low', 'test'], `${path}.confidence`, 'confidence-trust-policy', add)
    const sourceIds = readIdList(record.sourceIds, `${path}.sourceIds`, add)
    if (identityId === undefined || canonicalName === undefined || confidence === undefined || sourceIds === undefined) continue
    if (identities.has(identityId)) {
      add('duplicate-identities', finding('DUPLICATE_IDENTITY', `${path}.identityId`, `Identity ID ${identityId} occurs more than once.`))
    }
    const normalizedName = normalizeIdentityName(canonicalName)
    const previousId = names.get(normalizedName)
    if (previousId !== undefined && previousId !== identityId) {
      add('duplicate-identities', finding('DUPLICATE_IDENTITY', `${path}.canonicalName`, `Canonical name duplicates identity ${previousId} after normalization.`))
    }
    names.set(normalizedName, identityId)
    checkSourceReferences(sourceIds, `${path}.sourceIds`, sources, add)
    checkConfidenceTrust(confidence, sourceIds, `${path}.confidence`, sources, add)
    identities.set(identityId, { identityId, canonicalName, confidence, sourceIds })
  }
  return identities
}

function parseFacts(
  records: readonly unknown[] | undefined,
  cutoff: string | undefined,
  sources: ReadonlyMap<string, NormalizedSource>,
  identities: ReadonlyMap<string, NormalizedIdentity>,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): void {
  if (records === undefined) return
  const factIds = new Set<string>()
  for (let index = 0; index < records.length; index += 1) {
    const path = `$.facts[${index}]`
    const record = asRecord(records[index])
    if (record === undefined) {
      add('input-shape', finding('INVALID_RECORD', path, 'Fact must be a plain object.'))
      continue
    }
    rejectUnknownFields(record, ['factId', 'identityId', 'predicate', 'value', 'observedAt', 'confidence', 'sourceIds', 'interval'], path, add)
    const factId = readId(record.factId, `${path}.factId`, 'input-shape', add)
    const identityId = readId(record.identityId, `${path}.identityId`, 'input-shape', add)
    const predicate = readText(record.predicate, `${path}.predicate`, 'input-shape', add)
    const observedAt = readDate(record.observedAt, `${path}.observedAt`, 'temporal-intervals', add)
    const confidence = readEnum(record.confidence, ['high', 'medium', 'low', 'test'], `${path}.confidence`, 'confidence-trust-policy', add)
    const sourceIds = readIdList(record.sourceIds, `${path}.sourceIds`, add)
    if (factId !== undefined && factIds.has(factId)) add('input-shape', finding('DUPLICATE_FACT_ID', `${path}.factId`, `Fact ID ${factId} occurs more than once.`))
    if (factId !== undefined) factIds.add(factId)
    if (identityId !== undefined && !identities.has(identityId)) add('input-shape', finding('MISSING_IDENTITY_REFERENCE', `${path}.identityId`, `Identity ${identityId} is not defined in this pack.`))
    if (sourceIds !== undefined) {
      checkSourceReferences(sourceIds, `${path}.sourceIds`, sources, add)
      if (confidence !== undefined) checkConfidenceTrust(confidence, sourceIds, `${path}.confidence`, sources, add)
    }
    if (observedAt !== undefined && cutoff !== undefined && observedAt > cutoff) {
      add('temporal-intervals', finding('OBSERVED_AFTER_CUTOFF', `${path}.observedAt`, 'observedAt must not be after dataCutoff.'))
    }
    if (record.interval !== undefined) checkInterval(record.interval, `${path}.interval`, add, observedAt)
  }
}

function parseMandates(
  records: readonly unknown[] | undefined,
  cutoff: string | undefined,
  sources: ReadonlyMap<string, NormalizedSource>,
  identities: ReadonlyMap<string, NormalizedIdentity>,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): ParsedMandate[] {
  const mandates: ParsedMandate[] = []
  if (records === undefined) return mandates
  const mandateIds = new Set<string>()
  for (let index = 0; index < records.length; index += 1) {
    const path = `$.mandates[${index}]`
    const record = asRecord(records[index])
    if (record === undefined) {
      add('input-shape', finding('INVALID_RECORD', path, 'Mandate must be a plain object.'))
      continue
    }
    rejectUnknownFields(record, ['mandateId', 'identityId', 'office', 'interval', 'observedAt', 'confidence', 'sourceIds'], path, add)
    const mandateId = readId(record.mandateId, `${path}.mandateId`, 'input-shape', add)
    const identityId = readId(record.identityId, `${path}.identityId`, 'input-shape', add)
    readText(record.office, `${path}.office`, 'input-shape', add)
    const observedAt = readDate(record.observedAt, `${path}.observedAt`, 'temporal-intervals', add)
    const confidence = readEnum(record.confidence, ['high', 'medium', 'low', 'test'], `${path}.confidence`, 'confidence-trust-policy', add)
    const sourceIds = readIdList(record.sourceIds, `${path}.sourceIds`, add)
    if (mandateId !== undefined && mandateIds.has(mandateId)) add('input-shape', finding('DUPLICATE_MANDATE_ID', `${path}.mandateId`, `Mandate ID ${mandateId} occurs more than once.`))
    if (mandateId !== undefined) mandateIds.add(mandateId)
    if (identityId !== undefined && !identities.has(identityId)) add('input-shape', finding('MISSING_IDENTITY_REFERENCE', `${path}.identityId`, `Identity ${identityId} is not defined in this pack.`))
    if (sourceIds !== undefined) {
      checkSourceReferences(sourceIds, `${path}.sourceIds`, sources, add)
      if (confidence !== undefined) checkConfidenceTrust(confidence, sourceIds, `${path}.confidence`, sources, add)
    }
    if (observedAt !== undefined && cutoff !== undefined && observedAt > cutoff) {
      add('temporal-intervals', finding('OBSERVED_AFTER_CUTOFF', `${path}.observedAt`, 'observedAt must not be after dataCutoff.'))
    }
    const intervalValid = checkInterval(record.interval, `${path}.interval`, add, observedAt)
    if (identityId !== undefined) mandates.push({ identityId, intervalValid })
  }
  return mandates
}

function parseMandateTotals(
  records: readonly unknown[] | undefined,
  identities: ReadonlyMap<string, NormalizedIdentity>,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): Map<string, number> {
  const totals = new Map<string, number>()
  if (records === undefined) return totals
  for (let index = 0; index < records.length; index += 1) {
    const path = `$.mandateTotals[${index}]`
    const record = asRecord(records[index])
    if (record === undefined) {
      add('mandate-totals', finding('INVALID_RECORD', path, 'Mandate total must be a plain object.'))
      continue
    }
    rejectUnknownFields(record, ['identityId', 'total'], path, add)
    const identityId = readId(record.identityId, `${path}.identityId`, 'mandate-totals', add)
    const total = readNonNegativeInteger(record.total, `${path}.total`, 'mandate-totals', add)
    if (identityId === undefined || total === undefined) continue
    if (totals.has(identityId)) add('mandate-totals', finding('DUPLICATE_MANDATE_TOTAL', `${path}.identityId`, `Mandate total for ${identityId} occurs more than once.`))
    if (!identities.has(identityId)) add('mandate-totals', finding('MANDATE_TOTAL_UNKNOWN_IDENTITY', `${path}.identityId`, `Mandate total references unknown identity ${identityId}.`))
    totals.set(identityId, total)
  }
  return totals
}

function compareMandateTotals(
  mandates: readonly ParsedMandate[],
  identities: ReadonlyMap<string, NormalizedIdentity>,
  totals: ReadonlyMap<string, number>,
  declaredTotal: number | undefined,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): void {
  const expected = new Map<string, number>()
  for (const identityId of identities.keys()) expected.set(identityId, 0)
  for (const mandate of mandates) {
    if (!mandate.intervalValid || !identities.has(mandate.identityId)) continue
    expected.set(mandate.identityId, (expected.get(mandate.identityId) ?? 0) + 1)
  }
  for (const [identityId, expectedTotal] of expected) {
    const actualTotal = totals.get(identityId)
    if (actualTotal === undefined || actualTotal !== expectedTotal) {
      add('mandate-totals', finding('MANDATE_TOTAL_MISMATCH', `$.mandateTotals[${identityId}]`, `Expected ${expectedTotal} mandates for ${identityId}, received ${actualTotal === undefined ? 'no total' : actualTotal}.`))
    }
  }
  const expectedDeclared = [...expected.values()].reduce((sum, total) => sum + total, 0)
  if (declaredTotal === undefined || declaredTotal !== expectedDeclared) {
    add('mandate-totals', finding('MANDATE_TOTAL_MISMATCH', '$.declaredMandateTotal', `Expected declared mandate total ${expectedDeclared}, received ${declaredTotal === undefined ? 'no total' : declaredTotal}.`))
  }
}

function parseCrossPackReferences(
  records: readonly unknown[] | undefined,
  currentPackId: string | undefined,
  identities: ReadonlyMap<string, NormalizedIdentity>,
  knownPacks: readonly NormalizedFactsPack[] | undefined,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): void {
  if (records === undefined) return
  const referenceIds = new Set<string>()
  for (let index = 0; index < records.length; index += 1) {
    const path = `$.crossPackReferences[${index}]`
    const record = asRecord(records[index])
    if (record === undefined) {
      add('cross-pack-references', finding('INVALID_RECORD', path, 'Cross-pack reference must be a plain object.'))
      continue
    }
    rejectUnknownFields(record, ['referenceId', 'targetPackId', 'targetIdentityId', 'relation'], path, add)
    const referenceId = readId(record.referenceId, `${path}.referenceId`, 'cross-pack-references', add)
    const targetPackId = readId(record.targetPackId, `${path}.targetPackId`, 'cross-pack-references', add)
    const targetIdentityId = readId(record.targetIdentityId, `${path}.targetIdentityId`, 'cross-pack-references', add)
    readText(record.relation, `${path}.relation`, 'cross-pack-references', add)
    if (referenceId !== undefined && referenceIds.has(referenceId)) add('cross-pack-references', finding('DUPLICATE_CROSS_PACK_REFERENCE', `${path}.referenceId`, `Reference ID ${referenceId} occurs more than once.`))
    if (referenceId !== undefined) referenceIds.add(referenceId)
    if (targetPackId === undefined || targetIdentityId === undefined) continue

    if (targetPackId === currentPackId) {
      if (!identities.has(targetIdentityId)) add('cross-pack-references', finding('CROSS_PACK_REFERENCE_MISSING_IDENTITY', `${path}.targetIdentityId`, `Identity ${targetIdentityId} is not defined in pack ${targetPackId}.`))
      continue
    }
    if (knownPacks === undefined) {
      add('cross-pack-references', {
        severity: 'open',
        code: 'CROSS_PACK_REFERENCE_OPEN',
        path: `${path}.targetPackId`,
        message: `Resolution context for pack ${targetPackId} was not supplied.`,
      })
      continue
    }
    const targetPack = knownPacks.find((candidate) => candidate.packId === targetPackId)
    if (targetPack === undefined) {
      add('cross-pack-references', finding('CROSS_PACK_REFERENCE_MISSING_PACK', `${path}.targetPackId`, `Pack ${targetPackId} was not found in the supplied context.`))
    } else if (!targetPack.identities.some((identity) => identity.identityId === targetIdentityId)) {
      add('cross-pack-references', finding('CROSS_PACK_REFERENCE_MISSING_IDENTITY', `${path}.targetIdentityId`, `Identity ${targetIdentityId} was not found in pack ${targetPackId}.`))
    }
  }
}

function checkInterval(
  value: unknown,
  path: string,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
  observedAt: string | undefined,
): boolean {
  const record = asRecord(value)
  if (record === undefined) {
    add('temporal-intervals', finding('INVALID_INTERVAL', path, 'Temporal interval must be a plain object.'))
    return false
  }
  rejectUnknownFields(record, ['start', 'end'], path, add)
  const start = readDate(record.start, `${path}.start`, 'temporal-intervals', add)
  const end = record.end === undefined ? undefined : readDate(record.end, `${path}.end`, 'temporal-intervals', add)
  if (start === undefined || (record.end !== undefined && end === undefined)) return false
  if (end !== undefined && end < start) {
    add('temporal-intervals', finding('INVALID_INTERVAL', path, 'Interval end must not precede start.'))
    return false
  }
  if (observedAt !== undefined && (observedAt < start || (end !== undefined && observedAt > end))) {
    add('temporal-intervals', finding('OBSERVED_OUTSIDE_INTERVAL', `${path}`, 'observedAt must fall within the mandate/fact interval.'))
  }
  return true
}

function checkSourceReferences(
  sourceIds: readonly string[],
  path: string,
  sources: ReadonlyMap<string, NormalizedSource>,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): void {
  const seen = new Set<string>()
  for (let index = 0; index < sourceIds.length; index += 1) {
    const sourceId = sourceIds[index]!
    if (seen.has(sourceId)) add('source-references', finding('DUPLICATE_SOURCE_REFERENCE', `${path}[${index}]`, `Source ${sourceId} is referenced more than once.`))
    seen.add(sourceId)
    if (!sources.has(sourceId)) add('source-references', finding('MISSING_SOURCE_REFERENCE', `${path}[${index}]`, `Source ${sourceId} is not defined in this pack.`))
  }
}

function checkConfidenceTrust(
  confidence: ConfidenceLevel,
  sourceIds: readonly string[],
  path: string,
  sources: ReadonlyMap<string, NormalizedSource>,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): void {
  for (const sourceId of sourceIds) {
    const source = sources.get(sourceId)
    if (source === undefined) continue
    if ((confidence === 'test' && source.trust !== 'test-only') || (confidence !== 'test' && source.trust === 'test-only')) {
      add('confidence-trust-policy', finding('CONFIDENCE_TRUST_MISMATCH', path, `Confidence ${confidence} is incompatible with source ${sourceId} trust ${source.trust}.`))
    }
  }
}

function readArray(
  value: unknown,
  path: string,
  check: ValidationCheckName,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): readonly unknown[] | undefined {
  if (!Array.isArray(value)) {
    add(check, finding('INVALID_FIELD', path, 'Expected an array.'))
    return undefined
  }
  return value
}

function readIdList(
  value: unknown,
  path: string,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    add('source-references', finding('INVALID_SOURCE_REFERENCE_LIST', path, 'Expected a non-empty array of source IDs.'))
    return undefined
  }
  const result: string[] = []
  for (let index = 0; index < value.length; index += 1) {
    const id = readId(value[index], `${path}[${index}]`, 'source-references', add)
    if (id !== undefined) result.push(id)
  }
  return result.length === value.length ? result : undefined
}

function readId(
  value: unknown,
  path: string,
  check: ValidationCheckName,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): string | undefined {
  const text = readText(value, path, check, add)
  if (text === undefined) return undefined
  if (!/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(text)) {
    add(check, finding('INVALID_ID', path, 'Identifier contains unsupported characters.'))
    return undefined
  }
  return text
}

function readText(
  value: unknown,
  path: string,
  check: ValidationCheckName,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): string | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) {
    add(check, finding('INVALID_FIELD', path, 'Expected a non-empty string.'))
    return undefined
  }
  return value
}

function readEnum<T extends string>(
  value: unknown,
  values: readonly T[],
  path: string,
  check: ValidationCheckName,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): T | undefined {
  if (typeof value !== 'string' || !values.includes(value as T)) {
    add(check, finding('INVALID_FIELD', path, `Expected one of: ${values.join(', ')}.`))
    return undefined
  }
  return value as T
}

function readDate(
  value: unknown,
  path: string,
  check: ValidationCheckName,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    add(check, finding('INVALID_DATE', path, 'Expected a valid calendar date in YYYY-MM-DD form.'))
    return undefined
  }
  const [yearText, monthText, dayText] = value.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  if (daysInMonth === undefined || day < 1 || day > daysInMonth) {
    add(check, finding('INVALID_DATE', path, 'Date is not a valid calendar date.'))
    return undefined
  }
  return value
}

function readNonNegativeInteger(
  value: unknown,
  path: string,
  check: ValidationCheckName,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): number | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    add(check, finding('INVALID_TOTAL', path, 'Expected a non-negative safe integer.'))
    return undefined
  }
  return value
}

function rejectUnknownFields(
  record: RecordLike,
  allowed: readonly string[],
  path: string,
  add: (check: ValidationCheckName, finding: FindingInput) => void,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) add('input-shape', finding('UNKNOWN_FIELD', `${path}.${key}`, `Unknown field ${key}.`))
  }
}

function asRecord(value: unknown): RecordLike | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null ? value as RecordLike : undefined
}

function normalizeIdentityName(name: string): string {
  return name.trim().toLocaleLowerCase().replace(/\s+/g, ' ')
}

function finding(code: string, path: string, message: string): FindingInput {
  return { severity: 'error', code, path, message }
}

function makeReport(packId: string | null | undefined, findings: readonly ValidationFinding[]): ValidationReport {
  const errors = findings.filter((item) => item.severity === 'error').length
  const warnings = findings.filter((item) => item.severity === 'warning').length
  const open = findings.filter((item) => item.severity === 'open').length
  const status: ValidationStatus = errors > 0 || warnings > 0 ? 'PARTIAL' : open > 0 ? 'OPEN' : 'PASS'
  const checks: ValidationCheck[] = CHECK_NAMES.map((name): ValidationCheck => {
    const count = findings.filter((item) => item.check === name).length
    const hasError = findings.some((item) => item.check === name && (item.severity === 'error' || item.severity === 'warning'))
    const hasOpen = findings.some((item) => item.check === name && item.severity === 'open')
    return {
      name,
      status: hasError ? 'PARTIAL' : hasOpen ? 'OPEN' : 'PASS',
      findingCount: count,
    }
  })
  return {
    schemaVersion: NORMALIZED_FACTS_SCHEMA_VERSION,
    status,
    packId: packId ?? null,
    checks,
    findings: [...findings],
    summary: { errors, warnings, open },
  }
}

type JsonSafetyIssue = { path: string; message: string }

function findJsonSafetyIssue(value: unknown, path = '$', ancestors: object[] = []): JsonSafetyIssue | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return undefined
  if (typeof value === 'number') return Number.isFinite(value) ? undefined : { path, message: 'JSON numbers must be finite.' }
  if (typeof value !== 'object') return { path, message: 'Value is not JSON-safe.' }
  if (ancestors.includes(value)) return { path, message: 'Cyclic structures are not JSON-safe.' }
  if (asRecord(value) === undefined && !Array.isArray(value)) return { path, message: 'Only plain objects and arrays are JSON-safe.' }
  ancestors.push(value)
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const issue = findJsonSafetyIssue(value[index], `${path}[${index}]`, ancestors)
      if (issue !== undefined) return issue
    }
  } else {
    const record = value as RecordLike
    for (const key of Object.keys(record)) {
      const issue = findJsonSafetyIssue(record[key], `${path}.${key}`, ancestors)
      if (issue !== undefined) return issue
    }
  }
  ancestors.pop()
  return undefined
}
