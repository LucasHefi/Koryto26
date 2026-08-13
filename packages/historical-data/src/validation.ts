import type {
  ChecksumMetadata,
  ConfidenceLevel,
  DateOnly,
  Instant,
  JsonValue,
  RulePack,
  ScenarioPack,
  ScenarioPackManifest,
  SignatureMetadata,
  SourceProvenance,
  TemporalInterval,
  TemporalFact,
  OfficeTenure,
  PersonRecord,
  RuleDefinition,
} from './types.ts'

export type HistoricalDataValidationCode =
  | 'INVALID_PACK'
  | 'INVALID_FIELD'
  | 'INVALID_DATE'
  | 'INVALID_INTERVAL'
  | 'MISSING_SOURCE'
  | 'OBSERVED_AFTER_CUTOFF'
  | 'INVALID_CHECKSUM'
  | 'INVALID_SIGNATURE'
  | 'DUPLICATE_ID'

export class HistoricalDataValidationError extends Error {
  override readonly name = 'HistoricalDataValidationError'
  readonly code: HistoricalDataValidationCode
  readonly path: string

  constructor(code: HistoricalDataValidationCode, message: string, path: string) {
    super(`${message} (${path})`)
    this.code = code
    this.path = path
  }
}

type RecordLike = Record<string, unknown>

type ConfidenceValue = ConfidenceLevel

export function isRecord(value: unknown): value is RecordLike {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function assertHistoricalDataPack(value: unknown): asserts value is ScenarioPack {
  const pack = requiredRecord(value, '$', 'ScenarioPack must be a plain object.')
  rejectUnknownFields(pack, ['schemaVersion', 'kind', 'manifest', 'provenance', 'people', 'offices', 'facts', 'rulePack'], '$')
  if (pack.schemaVersion !== 1 || pack.kind !== 'scenario-pack') {
    fail('INVALID_PACK', 'Expected schemaVersion 1 and kind scenario-pack.', '$')
  }

  const manifest = parseManifest(pack.manifest, '$.manifest')
  const provenance = parseProvenanceList(pack.provenance, '$.provenance')
  const sourceIds = new Set(provenance.map((source) => source.sourceId))
  const people = parsePeople(pack.people, sourceIds)
  const offices = parseOffices(pack.offices, sourceIds)
  const facts = parseFacts(pack.facts, sourceIds, manifest.dataCutoff)
  const rulePack = parseRulePack(pack.rulePack, sourceIds)

  requireKnownSources(manifest.sourceIds, sourceIds, '$.manifest.sourceIds')
  requireKnownSources(rulePack.sourceIds, sourceIds, '$.rulePack.sourceIds')
  if (manifest.rulePackId !== rulePack.rulePackId) {
    fail('INVALID_FIELD', 'Manifest rulePackId must match the embedded RulePack.', '$.manifest.rulePackId')
  }
  if (rulePack.dataCutoff > manifest.dataCutoff) {
    fail('INVALID_FIELD', 'RulePack dataCutoff must not exceed manifest dataCutoff.', '$.rulePack.dataCutoff')
  }

  // Keep the assertion exhaustive: every nested record is validated before the boundary returns.
  void people
  void offices
  void facts
}

export function validateHistoricalDataPack(value: unknown): ScenarioPack {
  assertHistoricalDataPack(value)
  return value
}

function parseManifest(value: unknown, path: string): ScenarioPackManifest {
  const record = requiredRecord(value, path, 'Manifest must be a plain object.')
  rejectUnknownFields(record, ['schemaVersion', 'kind', 'packId', 'title', 'rulePackId', 'dataCutoff', 'generated', 'sourceIds', 'checksum', 'signature'], path)
  if (record.schemaVersion !== 1 || record.kind !== 'scenario-pack-manifest') {
    fail('INVALID_PACK', 'Invalid ScenarioPackManifest discriminator.', path)
  }
  const base: ScenarioPackManifest = {
    schemaVersion: 1,
    kind: 'scenario-pack-manifest',
    packId: requiredId(record.packId, `${path}.packId`),
    title: requiredText(record.title, `${path}.title`),
    rulePackId: requiredId(record.rulePackId, `${path}.rulePackId`),
    dataCutoff: dateOnly(record.dataCutoff, `${path}.dataCutoff`),
    generated: requiredBoolean(record.generated, `${path}.generated`),
    sourceIds: stringList(record.sourceIds, `${path}.sourceIds`),
    checksum: checksum(record.checksum, `${path}.checksum`, 'scenario-pack'),
  }
  return record.signature === undefined
    ? base
    : { ...base, signature: signature(record.signature, `${path}.signature`) }
}

function parseRulePack(value: unknown, knownSources: ReadonlySet<string>): RulePack {
  const path = '$.rulePack'
  const record = requiredRecord(value, path, 'RulePack must be a plain object.')
  rejectUnknownFields(record, ['schemaVersion', 'kind', 'rulePackId', 'title', 'dataCutoff', 'sourceIds', 'rules', 'checksum', 'signature'], path)
  if (record.schemaVersion !== 1 || record.kind !== 'rule-pack') fail('INVALID_PACK', 'Invalid RulePack discriminator.', path)
  const base: RulePack = {
    schemaVersion: 1,
    kind: 'rule-pack',
    rulePackId: requiredId(record.rulePackId, `${path}.rulePackId`),
    title: requiredText(record.title, `${path}.title`),
    dataCutoff: dateOnly(record.dataCutoff, `${path}.dataCutoff`),
    sourceIds: stringList(record.sourceIds, `${path}.sourceIds`),
    rules: parseRules(record.rules, knownSources),
    checksum: checksum(record.checksum, `${path}.checksum`, 'rule-pack'),
  }
  requireKnownSources(base.sourceIds, knownSources, `${path}.sourceIds`)
  return record.signature === undefined
    ? base
    : { ...base, signature: signature(record.signature, `${path}.signature`) }
}

function parseProvenanceList(value: unknown, path: string): SourceProvenance[] {
  if (!Array.isArray(value) || value.length === 0) fail('INVALID_FIELD', 'At least one source provenance record is required.', path)
  const ids = new Set<string>()
  return value.map((item, index) => {
    const itemPath = `${path}[${index}]`
    const record = requiredRecord(item, itemPath, 'Source provenance must be a plain object.')
    rejectUnknownFields(record, ['schemaVersion', 'kind', 'sourceId', 'label', 'sourceKind', 'locator', 'retrievedAt', 'trust', 'checksum', 'signature'], itemPath)
    if (record.schemaVersion !== 1 || record.kind !== 'source-provenance') fail('INVALID_PACK', 'Invalid SourceProvenance discriminator.', itemPath)
    const sourceId = requiredId(record.sourceId, `${itemPath}.sourceId`)
    if (ids.has(sourceId)) fail('DUPLICATE_ID', `Duplicate sourceId ${sourceId}.`, `${itemPath}.sourceId`)
    ids.add(sourceId)
    const base: SourceProvenance = {
      schemaVersion: 1,
      kind: 'source-provenance',
      sourceId,
      label: requiredText(record.label, `${itemPath}.label`),
      sourceKind: enumValue(record.sourceKind, ['official', 'primary', 'archive', 'secondary', 'generated-test'], `${itemPath}.sourceKind`),
      locator: requiredText(record.locator, `${itemPath}.locator`),
      retrievedAt: instant(record.retrievedAt, `${itemPath}.retrievedAt`),
      trust: enumValue(record.trust, ['verified', 'corroborated', 'test-only'], `${itemPath}.trust`),
    }
    if (base.sourceKind === 'generated-test' && base.trust !== 'test-only') {
      fail('INVALID_FIELD', 'generated-test sources must use test-only trust.', `${itemPath}.trust`)
    }
    return record.signature === undefined && record.checksum === undefined
      ? base
      : {
          ...base,
          ...(record.checksum === undefined ? {} : { checksum: checksum(record.checksum, `${itemPath}.checksum`, 'source') }),
          ...(record.signature === undefined ? {} : { signature: signature(record.signature, `${itemPath}.signature`) }),
        }
  })
}

function parsePeople(value: unknown, knownSources: ReadonlySet<string>): PersonRecord[] {
  if (!Array.isArray(value)) fail('INVALID_FIELD', 'people must be an array.', '$.people')
  const ids = new Set<string>()
  return value.map((item, index) => {
    const path = `$.people[${index}]`
    const record = requiredRecord(item, path, 'PersonRecord must be a plain object.')
    rejectUnknownFields(record, ['personId', 'displayName', 'confidence', 'sourceIds'], path)
    const personId = requiredId(record.personId, `${path}.personId`)
    if (ids.has(personId)) fail('DUPLICATE_ID', `Duplicate personId ${personId}.`, `${path}.personId`)
    ids.add(personId)
    const sourceIds = stringList(record.sourceIds, `${path}.sourceIds`)
    requireKnownSources(sourceIds, knownSources, `${path}.sourceIds`)
    return {
      personId,
      displayName: requiredText(record.displayName, `${path}.displayName`),
      confidence: confidence(record.confidence, `${path}.confidence`),
      sourceIds,
    }
  })
}

function parseOffices(value: unknown, knownSources: ReadonlySet<string>): OfficeTenure[] {
  if (!Array.isArray(value)) fail('INVALID_FIELD', 'offices must be an array.', '$.offices')
  const ids = new Set<string>()
  return value.map((item, index) => {
    const path = `$.offices[${index}]`
    const record = requiredRecord(item, path, 'OfficeTenure must be a plain object.')
    rejectUnknownFields(record, ['tenureId', 'personId', 'office', 'interval', 'confidence', 'sourceIds'], path)
    const tenureId = requiredId(record.tenureId, `${path}.tenureId`)
    if (ids.has(tenureId)) fail('DUPLICATE_ID', `Duplicate tenureId ${tenureId}.`, `${path}.tenureId`)
    ids.add(tenureId)
    const sourceIds = stringList(record.sourceIds, `${path}.sourceIds`)
    requireKnownSources(sourceIds, knownSources, `${path}.sourceIds`)
    return {
      tenureId,
      personId: requiredId(record.personId, `${path}.personId`),
      office: requiredText(record.office, `${path}.office`),
      interval: parseInterval(record.interval, `${path}.interval`),
      confidence: confidence(record.confidence, `${path}.confidence`),
      sourceIds,
    }
  })
}

function parseFacts(value: unknown, knownSources: ReadonlySet<string>, cutoff: DateOnly): TemporalFact[] {
  if (!Array.isArray(value)) fail('INVALID_FIELD', 'facts must be an array.', '$.facts')
  const ids = new Set<string>()
  return value.map((item, index) => {
    const path = `$.facts[${index}]`
    const record = requiredRecord(item, path, 'TemporalFact must be a plain object.')
    rejectUnknownFields(record, ['factId', 'subjectId', 'predicate', 'value', 'observedAt', 'confidence', 'sourceIds', 'validDuring'], path)
    const factId = requiredId(record.factId, `${path}.factId`)
    if (ids.has(factId)) fail('DUPLICATE_ID', `Duplicate factId ${factId}.`, `${path}.factId`)
    ids.add(factId)
    const observedAt = dateOnly(record.observedAt, `${path}.observedAt`)
    if (observedAt > cutoff) fail('OBSERVED_AFTER_CUTOFF', 'observedAt must not be after manifest dataCutoff.', `${path}.observedAt`)
    const sourceIds = stringList(record.sourceIds, `${path}.sourceIds`)
    requireKnownSources(sourceIds, knownSources, `${path}.sourceIds`)
    const base: TemporalFact = {
      factId,
      subjectId: requiredId(record.subjectId, `${path}.subjectId`),
      predicate: requiredText(record.predicate, `${path}.predicate`),
      value: jsonValue(record.value, `${path}.value`),
      observedAt,
      confidence: confidence(record.confidence, `${path}.confidence`),
      sourceIds,
    }
    return record.validDuring === undefined
      ? base
      : { ...base, validDuring: parseInterval(record.validDuring, `${path}.validDuring`) }
  })
}

function parseRules(value: unknown, knownSources: ReadonlySet<string>): RuleDefinition[] {
  if (!Array.isArray(value)) fail('INVALID_FIELD', 'rules must be an array.', '$.rulePack.rules')
  const ids = new Set<string>()
  return value.map((item, index) => {
    const path = `$.rulePack.rules[${index}]`
    const record = requiredRecord(item, path, 'RuleDefinition must be a plain object.')
    rejectUnknownFields(record, ['ruleId', 'description', 'expression', 'confidence', 'sourceIds'], path)
    const ruleId = requiredId(record.ruleId, `${path}.ruleId`)
    if (ids.has(ruleId)) fail('DUPLICATE_ID', `Duplicate ruleId ${ruleId}.`, `${path}.ruleId`)
    ids.add(ruleId)
    const sourceIds = stringList(record.sourceIds, `${path}.sourceIds`)
    requireKnownSources(sourceIds, knownSources, `${path}.sourceIds`)
    return {
      ruleId,
      description: requiredText(record.description, `${path}.description`),
      expression: requiredText(record.expression, `${path}.expression`),
      confidence: confidence(record.confidence, `${path}.confidence`),
      sourceIds,
    }
  })
}

function parseInterval(value: unknown, path: string): TemporalInterval {
  const record = requiredRecord(value, path, 'Temporal interval must be a plain object.')
  rejectUnknownFields(record, ['start', 'end'], path)
  const start = dateOnly(record.start, `${path}.start`)
  const end = record.end === undefined ? undefined : dateOnly(record.end, `${path}.end`)
  if (end !== undefined && end < start) fail('INVALID_INTERVAL', 'Interval end must not precede start.', path)
  return end === undefined ? { start } : { start, end }
}

function checksum(value: unknown, path: string, scope: ChecksumMetadata['scope']): ChecksumMetadata {
  const record = requiredRecord(value, path, 'Checksum metadata must be a plain object.')
  rejectUnknownFields(record, ['algorithm', 'scope', 'value'], path)
  if (record.algorithm !== 'sha-256' || record.scope !== scope || typeof record.value !== 'string' || !/^[a-f0-9]{64}$/.test(record.value)) {
    fail('INVALID_CHECKSUM', `Expected a sha-256 ${scope} checksum with 64 lowercase hex characters.`, path)
  }
  return { algorithm: 'sha-256', scope, value: record.value }
}

function signature(value: unknown, path: string): SignatureMetadata {
  const record = requiredRecord(value, path, 'Signature metadata must be a plain object.')
  rejectUnknownFields(record, ['algorithm', 'keyId', 'value'], path)
  if (record.algorithm !== 'ed25519' || typeof record.keyId !== 'string' || record.keyId.length === 0 || typeof record.value !== 'string' || record.value.length === 0) {
    fail('INVALID_SIGNATURE', 'Invalid ed25519 signature metadata.', path)
  }
  return { algorithm: 'ed25519', keyId: record.keyId, value: record.value }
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

function confidence(value: unknown, path: string): ConfidenceValue {
  return enumValue(value, ['high', 'medium', 'low', 'test'], path)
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

function jsonValue(value: unknown, path: string, ancestors: object[] = []): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return value
    fail('INVALID_FIELD', 'JSON numbers must be finite.', path)
  }
  if (typeof value !== 'object' || ancestors.indexOf(value) !== -1) fail('INVALID_FIELD', 'Value is not JSON-safe.', path)
  ancestors.push(value)
  let result: JsonValue
  if (Array.isArray(value)) {
    result = value.map((item: unknown, index: number) => jsonValue(item, `${path}[${index}]`, ancestors))
  } else if (isRecord(value)) {
    const output: Record<string, JsonValue> = {}
    for (const key of Object.keys(value)) output[key] = jsonValue(value[key], `${path}.${key}`, ancestors)
    result = output
  } else {
    fail('INVALID_FIELD', 'Only plain objects and arrays are JSON-safe.', path)
  }
  ancestors.pop()
  return result
}

function requireKnownSources(sourceIds: readonly string[], knownSources: ReadonlySet<string>, path: string): void {
  for (let index = 0; index < sourceIds.length; index += 1) {
    const sourceId = sourceIds[index]
    if (sourceId === undefined || !knownSources.has(sourceId)) fail('MISSING_SOURCE', `No provenance record exists for ${sourceId ?? 'unknown source'}.`, `${path}[${index}]`)
  }
}

function fail(code: HistoricalDataValidationCode, message: string, path: string): never {
  throw new HistoricalDataValidationError(code, message, path)
}
