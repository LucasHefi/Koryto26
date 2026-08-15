export const RULE_PACK_REGISTRY_SCHEMA_VERSION = 1 as const

export type DateOnly = string
export type RulePackEvidence = 'verified' | 'synthetic-test'
export type RulePackPeriodStatus = 'available' | 'synthetic-test' | 'OPEN'
export type RulePackSourceKind = 'official' | 'primary' | 'archive' | 'secondary' | 'generated-test'
export type RulePackSourceTrust = 'verified' | 'corroborated' | 'test-only'

export interface ChecksumMetadata {
  readonly algorithm: 'sha-256'
  readonly scope: 'rule-pack' | 'rule-pack-registry'
  readonly value: string
}

export interface SourceProvenance {
  readonly schemaVersion: typeof RULE_PACK_REGISTRY_SCHEMA_VERSION
  readonly kind: 'source-provenance'
  readonly sourceId: string
  readonly label: string
  readonly sourceKind: RulePackSourceKind
  readonly locator: string
  readonly retrievedAt: string
  readonly trust: RulePackSourceTrust
}

export interface ConstitutionalRuleMetadata {
  readonly schemaVersion: typeof RULE_PACK_REGISTRY_SCHEMA_VERSION
  readonly kind: 'constitutional-rule-metadata'
  readonly constitutionId: string
  readonly title: string
  readonly form: string
  readonly legislature: string
  readonly executive: string
  readonly sourceIds: readonly string[]
}

export type ProceduralRuleKind = 'ordinary-legislation' | 'budget' | 'election' | 'appointment'

export interface DecisionRule {
  readonly kind: 'simple-majority' | 'absolute-majority' | 'qualified-majority'
  readonly threshold?: number
}

export interface ProceduralRuleMetadata {
  readonly schemaVersion: typeof RULE_PACK_REGISTRY_SCHEMA_VERSION
  readonly kind: 'procedural-rule-metadata'
  readonly procedureId: string
  readonly procedureKind: ProceduralRuleKind
  readonly title: string
  readonly phases: readonly string[]
  readonly decisionRule: DecisionRule
  readonly sourceIds: readonly string[]
}

export interface RulePack {
  readonly schemaVersion: typeof RULE_PACK_REGISTRY_SCHEMA_VERSION
  readonly kind: 'rule-pack'
  readonly rulePackId: string
  readonly version: string
  readonly title: string
  readonly validFrom: DateOnly
  readonly validTo?: DateOnly
  readonly evidence: RulePackEvidence
  readonly sourceIds: readonly string[]
  readonly constitutional: ConstitutionalRuleMetadata
  readonly procedures: readonly ProceduralRuleMetadata[]
  readonly checksum: ChecksumMetadata
}

export type OpenRulePackReason = 'NO_VERIFIED_SOURCE'

export interface AvailableRulePackPeriod {
  readonly schemaVersion: typeof RULE_PACK_REGISTRY_SCHEMA_VERSION
  readonly kind: 'rule-pack-period'
  readonly periodId: string
  readonly status: 'available' | 'synthetic-test'
  readonly validFrom: DateOnly
  readonly validTo?: DateOnly
  readonly rulePackId: string
}

export interface OpenRulePackPeriod {
  readonly schemaVersion: typeof RULE_PACK_REGISTRY_SCHEMA_VERSION
  readonly kind: 'rule-pack-period'
  readonly periodId: string
  readonly status: 'OPEN'
  readonly validFrom: DateOnly
  readonly validTo?: DateOnly
  readonly reason: OpenRulePackReason
  readonly note: string
}

export type RulePackPeriod = AvailableRulePackPeriod | OpenRulePackPeriod

export interface RulePackRegistry {
  readonly schemaVersion: typeof RULE_PACK_REGISTRY_SCHEMA_VERSION
  readonly kind: 'rule-pack-registry'
  readonly registryId: string
  readonly version: string
  readonly dataCutoff: DateOnly
  readonly provenance: readonly SourceProvenance[]
  readonly packs: readonly RulePack[]
  readonly periods: readonly RulePackPeriod[]
  readonly checksum: ChecksumMetadata
}

export interface FictionalScenarioParty {
  readonly partyId: string
  readonly label: string
  readonly seats: number
  readonly evidence: 'simulated' | 'synthetic-test'
}

export interface FictionalScenarioPack {
  readonly schemaVersion: 1
  readonly kind: 'fictional-scenario-pack'
  readonly scenarioId: string
  readonly title: string
  readonly evidence: 'simulated' | 'synthetic-test'
  readonly role: { readonly roleId: string; readonly label: string; readonly evidence: 'simulated' | 'synthetic-test' }
  readonly totalSeats: number
  readonly parties: readonly FictionalScenarioParty[]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

export function validateFictionalScenarioPack(input: unknown): FictionalScenarioPack {
  if (!isPlainObject(input)) throw new TypeError('ScenarioPack must be a plain object.')
  const value = input
  const expected = ['schemaVersion', 'kind', 'scenarioId', 'title', 'evidence', 'role', 'totalSeats', 'parties']
  if (Object.keys(value).some((key) => !expected.includes(key))) throw new TypeError('ScenarioPack contains an unknown field.')
  if (expected.some((key) => !hasOwn(value, key))) throw new TypeError('ScenarioPack is missing a required field.')
  if (value.schemaVersion !== 1 || value.kind !== 'fictional-scenario-pack') throw new TypeError('ScenarioPack discriminator is invalid.')
  const text = (field: string): string => {
    const result = value[field]
    if (typeof result !== 'string' || result.trim() === '') throw new TypeError(`ScenarioPack.${field} must be non-empty.`)
    return result
  }
  const evidence = value.evidence
  if (evidence !== 'simulated' && evidence !== 'synthetic-test') throw new TypeError('ScenarioPack evidence must be simulated or synthetic-test.')
  if (!Number.isSafeInteger(value.totalSeats) || (value.totalSeats as number) <= 0) throw new TypeError('ScenarioPack totalSeats must be positive.')
  if (!Array.isArray(value.parties) || value.parties.length < 3) throw new TypeError('ScenarioPack needs at least three parties.')
  const parties = value.parties.map((item, index) => {
    if (!isPlainObject(item)) throw new TypeError(`ScenarioPack party ${index} is invalid.`)
    const party = item
    if (Object.keys(party).some((key) => !['partyId', 'label', 'seats', 'evidence'].includes(key))) throw new TypeError('ScenarioPack party contains an unknown field.')
    if (['partyId', 'label', 'seats', 'evidence'].some((key) => !hasOwn(party, key))) throw new TypeError('ScenarioPack party is missing a required field.')
    if (typeof party.partyId !== 'string' || typeof party.label !== 'string' || party.partyId.trim() === '' || party.label.trim() === '') throw new TypeError('ScenarioPack party text is invalid.')
    if (!Number.isSafeInteger(party.seats) || (party.seats as number) < 0) throw new TypeError('ScenarioPack party seats are invalid.')
    if (party.evidence !== 'simulated' && party.evidence !== 'synthetic-test') throw new TypeError('ScenarioPack party evidence is invalid.')
    return { partyId: party.partyId as string, label: party.label as string, seats: party.seats as number, evidence: party.evidence as 'simulated' | 'synthetic-test' }
  })
  if (new Set(parties.map((party) => party.partyId)).size !== parties.length) throw new TypeError('ScenarioPack party IDs must be unique.')
  if (parties.reduce((sum, party) => sum + party.seats, 0) !== value.totalSeats) throw new TypeError('ScenarioPack seats must be conserved.')
  if (!isPlainObject(value.role)) throw new TypeError('ScenarioPack role is invalid.')
  const role = value.role
  if (Object.keys(role).some((key) => !['roleId', 'label', 'evidence'].includes(key)) || ['roleId', 'label', 'evidence'].some((key) => !hasOwn(role, key)) || typeof role.roleId !== 'string' || typeof role.label !== 'string' || role.roleId.trim() === '' || role.label.trim() === '') throw new TypeError('ScenarioPack role is invalid.')
  if (role.evidence !== 'simulated' && role.evidence !== 'synthetic-test') throw new TypeError('ScenarioPack role evidence is invalid.')
  return Object.freeze({ schemaVersion: 1, kind: 'fictional-scenario-pack', scenarioId: text('scenarioId'), title: text('title'), evidence, role: Object.freeze({ roleId: role.roleId, label: role.label, evidence: role.evidence }), totalSeats: value.totalSeats, parties: Object.freeze(parties.map((party) => Object.freeze(party))) })
}

export type RulePackValidationCode =
  | 'INVALID_INPUT_SHAPE'
  | 'INVALID_FIELD'
  | 'INVALID_SCHEMA'
  | 'INVALID_DATE'
  | 'INVALID_INTERVAL'
  | 'INVALID_VERSION'
  | 'INVALID_CHECKSUM'
  | 'INVALID_SOURCE_METADATA'
  | 'DUPLICATE_SOURCE_ID'
  | 'DUPLICATE_SOURCE_REFERENCE'
  | 'DUPLICATE_PACK_VERSION'
  | 'DUPLICATE_PERIOD_ID'
  | 'DUPLICATE_PROCEDURE_ID'
  | 'MISSING_PROVENANCE'
  | 'MISSING_RULE_PACK'
  | 'OVERLAPPING_PERIODS'
  | 'INVALID_OPEN_PERIOD'
  | 'INCONSISTENT_PERIOD_EVIDENCE'

export class RulePackValidationError extends TypeError {
  readonly code: RulePackValidationCode
  readonly path: string

  constructor(code: RulePackValidationCode, path: string, message: string) {
    super(`${message} (${path})`)
    this.name = 'RulePackValidationError'
    this.code = code
    this.path = path
  }
}

export type RulePackOpenReason = 'AFTER_DATA_CUTOFF' | 'NO_COVERING_PERIOD' | OpenRulePackReason

export interface OpenRulePackSelection {
  readonly status: 'OPEN'
  readonly asOf: DateOnly
  readonly periodId: string | null
  readonly reason: RulePackOpenReason
  readonly message: string
}

export interface ResolvedRulePackSelection {
  readonly status: 'resolved'
  readonly asOf: DateOnly
  readonly periodId: string
  readonly period: AvailableRulePackPeriod
  readonly rulePack: RulePack
  readonly provenance: readonly SourceProvenance[]
  readonly evidence: RulePackEvidence
}

export type RulePackSelection = ResolvedRulePackSelection | OpenRulePackSelection

/** Validate untrusted JSON-like input without fetching or inferring historical sources. */
export function loadRulePackRegistry(input: unknown): RulePackRegistry {
  const registryRecord = asRecord(input, '$')
  rejectUnknownFields(registryRecord, [
    'schemaVersion', 'kind', 'registryId', 'version', 'dataCutoff', 'provenance', 'packs', 'periods', 'checksum',
  ], '$')
  if (registryRecord.schemaVersion !== RULE_PACK_REGISTRY_SCHEMA_VERSION || registryRecord.kind !== 'rule-pack-registry') {
    fail('INVALID_SCHEMA', '$', 'Expected schemaVersion 1 and kind rule-pack-registry.')
  }

  const registryId = readId(registryRecord.registryId, '$.registryId')
  const version = readVersion(registryRecord.version, '$.version')
  const dataCutoff = readDate(registryRecord.dataCutoff, '$.dataCutoff')
  const provenance = parseProvenance(registryRecord.provenance)
  const packs = parseRulePacks(registryRecord.packs, provenance, dataCutoff)
  const packVersions = new Set<string>()
  for (const pack of packs) {
    const key = `${pack.rulePackId}\u0000${pack.version}`
    if (packVersions.has(key)) {
      fail('DUPLICATE_PACK_VERSION', '$.packs', `RulePack version ${pack.rulePackId}/${pack.version} occurs more than once.`)
    }
    packVersions.add(key)
  }
  const periods = parsePeriods(registryRecord.periods, packs)
  assertNoOverlappingPeriods(periods)
  const checksum = readChecksum(registryRecord.checksum, '$.checksum', 'rule-pack-registry')

  return {
    schemaVersion: RULE_PACK_REGISTRY_SCHEMA_VERSION,
    kind: 'rule-pack-registry',
    registryId,
    version,
    dataCutoff,
    provenance,
    packs,
    periods,
    checksum,
  }
}

export function validateRulePackRegistry(input: unknown): RulePackRegistry {
  return loadRulePackRegistry(input)
}

export function loadRulePackRegistryJson(json: string): RulePackRegistry {
  let parsed: unknown
  try {
    parsed = JSON.parse(json) as unknown
  } catch {
    throw new TypeError('RulePack registry JSON must be valid JSON.')
  }
  return loadRulePackRegistry(parsed)
}

export function selectRulePack(registry: RulePackRegistry, asOf: DateOnly): RulePackSelection {
  const validAsOf = readDate(asOf, '$.asOf')
  if (validAsOf > registry.dataCutoff) {
    return {
      status: 'OPEN',
      asOf: validAsOf,
      periodId: null,
      reason: 'AFTER_DATA_CUTOFF',
      message: `RulePack data cutoff ${registry.dataCutoff} does not cover ${validAsOf}.`,
    }
  }

  const period = registry.periods.find((candidate) => (
    candidate.validFrom <= validAsOf
    && (candidate.validTo === undefined || validAsOf < candidate.validTo)
  ))
  if (period === undefined) {
    return {
      status: 'OPEN',
      asOf: validAsOf,
      periodId: null,
      reason: 'NO_COVERING_PERIOD',
      message: `No RulePack period covers ${validAsOf}.`,
    }
  }
  if (period.status === 'OPEN') {
    return {
      status: 'OPEN',
      asOf: validAsOf,
      periodId: period.periodId,
      reason: period.reason,
      message: `No verified RulePack source covers ${validAsOf}.`,
    }
  }

  const rulePack = registry.packs.find((candidate) => (
    candidate.rulePackId === period.rulePackId
    && candidate.validFrom <= validAsOf
    && (candidate.validTo === undefined || validAsOf < candidate.validTo)
  ))
  if (rulePack === undefined) {
    // loadRulePackRegistry guarantees this cannot happen for a validated registry.
    fail('MISSING_RULE_PACK', '$.periods.rulePackId', `RulePack ${period.rulePackId} is not registered.`)
  }
  const provenance = rulePack.sourceIds.map((sourceId) => {
    const source = registry.provenance.find((candidate) => candidate.sourceId === sourceId)
    if (source === undefined) {
      fail('MISSING_PROVENANCE', '$.packs.sourceIds', `No provenance record exists for ${sourceId}.`)
    }
    return source
  })
  return {
    status: 'resolved',
    asOf: validAsOf,
    periodId: period.periodId,
    period,
    rulePack,
    provenance,
    evidence: rulePack.evidence,
  }
}

/** Canonical JSON with lexical object keys and stable ordering for unordered record arrays. */
export function serializeRulePackRegistry(input: unknown): string {
  const registry = loadRulePackRegistry(input)
  return canonicalJson(registry)
}

function parseProvenance(value: unknown): SourceProvenance[] {
  const records = readArray(value, '$.provenance')
  if (records.length === 0) fail('MISSING_PROVENANCE', '$.provenance', 'At least one provenance record is required.')
  const ids = new Set<string>()
  return records.map((item, index) => {
    const path = `$.provenance[${index}]`
    const record = asRecord(item, path)
    rejectUnknownFields(record, ['schemaVersion', 'kind', 'sourceId', 'label', 'sourceKind', 'locator', 'retrievedAt', 'trust'], path)
    if (record.schemaVersion !== RULE_PACK_REGISTRY_SCHEMA_VERSION || record.kind !== 'source-provenance') {
      fail('INVALID_SCHEMA', path, 'Expected schemaVersion 1 and kind source-provenance.')
    }
    const sourceId = readId(record.sourceId, `${path}.sourceId`)
    if (ids.has(sourceId)) fail('DUPLICATE_SOURCE_ID', `${path}.sourceId`, `Source ID ${sourceId} occurs more than once.`)
    ids.add(sourceId)
    const sourceKind = readEnum(record.sourceKind, ['official', 'primary', 'archive', 'secondary', 'generated-test'], `${path}.sourceKind`)
    const trust = readEnum(record.trust, ['verified', 'corroborated', 'test-only'], `${path}.trust`)
    const locator = readText(record.locator, `${path}.locator`)
    if (sourceKind === 'generated-test' && (trust !== 'test-only' || !locator.startsWith('fixture://'))) {
      fail('INVALID_SOURCE_METADATA', path, 'generated-test sources require test-only trust and a fixture:// locator.')
    }
    if (trust === 'test-only' && sourceKind !== 'generated-test') {
      fail('INVALID_SOURCE_METADATA', path, 'test-only trust is reserved for generated-test sources.')
    }
    return {
      schemaVersion: RULE_PACK_REGISTRY_SCHEMA_VERSION,
      kind: 'source-provenance',
      sourceId,
      label: readText(record.label, `${path}.label`),
      sourceKind,
      locator,
      retrievedAt: readInstant(record.retrievedAt, `${path}.retrievedAt`),
      trust,
    }
  })
}

function parseRulePacks(value: unknown, provenance: readonly SourceProvenance[], dataCutoff: DateOnly): RulePack[] {
  const records = readArray(value, '$.packs')
  const knownSources = new Set(provenance.map((source) => source.sourceId))
  return records.map((item, index) => {
    const path = `$.packs[${index}]`
    const record = asRecord(item, path)
    rejectUnknownFields(record, [
      'schemaVersion', 'kind', 'rulePackId', 'version', 'title', 'validFrom', 'validTo', 'evidence', 'sourceIds',
      'constitutional', 'procedures', 'checksum',
    ], path)
    if (record.schemaVersion !== RULE_PACK_REGISTRY_SCHEMA_VERSION || record.kind !== 'rule-pack') {
      fail('INVALID_SCHEMA', path, 'Expected schemaVersion 1 and kind rule-pack.')
    }
    const rulePackId = readId(record.rulePackId, `${path}.rulePackId`)
    const version = readVersion(record.version, `${path}.version`)
    const validFrom = readDate(record.validFrom, `${path}.validFrom`)
    const validTo = record.validTo === undefined ? undefined : readDate(record.validTo, `${path}.validTo`)
    assertInterval(validFrom, validTo, path)
    if (validFrom > dataCutoff) fail('INVALID_INTERVAL', `${path}.validFrom`, 'A RulePack cannot begin after registry dataCutoff.')
    const sourceIds = readSourceIdList(record.sourceIds, `${path}.sourceIds`, knownSources)
    const evidence = readEnum(record.evidence, ['verified', 'synthetic-test'], `${path}.evidence`)
    const sources = sourceIds.map((sourceId) => provenance.find((source) => source.sourceId === sourceId)!)
    if (evidence === 'verified' && !sources.some((source) => source.trust === 'verified')) {
      fail('INVALID_SOURCE_METADATA', `${path}.evidence`, 'Verified RulePacks require at least one provenance record with verified trust.')
    }
    const constitutional = parseConstitutional(record.constitutional, knownSources, `${path}.constitutional`)
    const procedures = parseProcedures(record.procedures, knownSources, `${path}.procedures`)
    const checksum = readChecksum(record.checksum, `${path}.checksum`, 'rule-pack')
    return {
      schemaVersion: RULE_PACK_REGISTRY_SCHEMA_VERSION,
      kind: 'rule-pack',
      rulePackId,
      version,
      title: readText(record.title, `${path}.title`),
      validFrom,
      ...(validTo === undefined ? {} : { validTo }),
      evidence,
      sourceIds,
      constitutional,
      procedures,
      checksum,
    }
  })
}

function parseConstitutional(value: unknown, knownSources: ReadonlySet<string>, path: string): ConstitutionalRuleMetadata {
  const record = asRecord(value, path)
  rejectUnknownFields(record, ['schemaVersion', 'kind', 'constitutionId', 'title', 'form', 'legislature', 'executive', 'sourceIds'], path)
  if (record.schemaVersion !== RULE_PACK_REGISTRY_SCHEMA_VERSION || record.kind !== 'constitutional-rule-metadata') {
    fail('INVALID_SCHEMA', path, 'Expected constitutional-rule-metadata.')
  }
  return {
    schemaVersion: RULE_PACK_REGISTRY_SCHEMA_VERSION,
    kind: 'constitutional-rule-metadata',
    constitutionId: readId(record.constitutionId, `${path}.constitutionId`),
    title: readText(record.title, `${path}.title`),
    form: readText(record.form, `${path}.form`),
    legislature: readText(record.legislature, `${path}.legislature`),
    executive: readText(record.executive, `${path}.executive`),
    sourceIds: readSourceIdList(record.sourceIds, `${path}.sourceIds`, knownSources),
  }
}

function parseProcedures(value: unknown, knownSources: ReadonlySet<string>, path: string): ProceduralRuleMetadata[] {
  const records = readArray(value, path)
  if (records.length === 0) fail('INVALID_FIELD', path, 'At least one procedural rule is required.')
  const ids = new Set<string>()
  return records.map((item, index) => {
    const itemPath = `${path}[${index}]`
    const record = asRecord(item, itemPath)
    rejectUnknownFields(record, ['schemaVersion', 'kind', 'procedureId', 'procedureKind', 'title', 'phases', 'decisionRule', 'sourceIds'], itemPath)
    if (record.schemaVersion !== RULE_PACK_REGISTRY_SCHEMA_VERSION || record.kind !== 'procedural-rule-metadata') {
      fail('INVALID_SCHEMA', itemPath, 'Expected procedural-rule-metadata.')
    }
    const procedureId = readId(record.procedureId, `${itemPath}.procedureId`)
    if (ids.has(procedureId)) fail('DUPLICATE_PROCEDURE_ID', `${itemPath}.procedureId`, `Procedure ID ${procedureId} occurs more than once.`)
    ids.add(procedureId)
    const phases = readTextList(record.phases, `${itemPath}.phases`)
    const decisionRule = parseDecisionRule(record.decisionRule, `${itemPath}.decisionRule`)
    return {
      schemaVersion: RULE_PACK_REGISTRY_SCHEMA_VERSION,
      kind: 'procedural-rule-metadata',
      procedureId,
      procedureKind: readEnum(record.procedureKind, ['ordinary-legislation', 'budget', 'election', 'appointment'], `${itemPath}.procedureKind`),
      title: readText(record.title, `${itemPath}.title`),
      phases,
      decisionRule,
      sourceIds: readSourceIdList(record.sourceIds, `${itemPath}.sourceIds`, knownSources),
    }
  })
}

function parseDecisionRule(value: unknown, path: string): DecisionRule {
  const record = asRecord(value, path)
  rejectUnknownFields(record, ['kind', 'threshold'], path)
  const kind = readEnum(record.kind, ['simple-majority', 'absolute-majority', 'qualified-majority'], `${path}.kind`)
  const threshold = record.threshold === undefined ? undefined : readFiniteNumber(record.threshold, `${path}.threshold`)
  if (kind === 'qualified-majority' && (threshold === undefined || threshold <= 0 || threshold > 1)) {
    fail('INVALID_FIELD', path, 'qualified-majority requires a threshold in (0, 1].')
  }
  if (kind !== 'qualified-majority' && threshold !== undefined) {
    fail('INVALID_FIELD', `${path}.threshold`, 'Only qualified-majority may declare a threshold.')
  }
  return threshold === undefined ? { kind } : { kind, threshold }
}

function parsePeriods(value: unknown, packs: readonly RulePack[]): RulePackPeriod[] {
  const records = readArray(value, '$.periods')
  if (records.length === 0) fail('INVALID_FIELD', '$.periods', 'At least one supported period must be declared.')
  const packIds = new Set(packs.map((pack) => pack.rulePackId))
  const periodIds = new Set<string>()
  return records.map((item, index) => {
    const path = `$.periods[${index}]`
    const record = asRecord(item, path)
    rejectUnknownFields(record, [
      'schemaVersion', 'kind', 'periodId', 'status', 'validFrom', 'validTo', 'rulePackId', 'reason', 'note',
    ], path)
    if (record.schemaVersion !== RULE_PACK_REGISTRY_SCHEMA_VERSION || record.kind !== 'rule-pack-period') {
      fail('INVALID_SCHEMA', path, 'Expected schemaVersion 1 and kind rule-pack-period.')
    }
    const periodId = readId(record.periodId, `${path}.periodId`)
    if (periodIds.has(periodId)) fail('DUPLICATE_PERIOD_ID', `${path}.periodId`, `Period ID ${periodId} occurs more than once.`)
    periodIds.add(periodId)
    const validFrom = readDate(record.validFrom, `${path}.validFrom`)
    const validTo = record.validTo === undefined ? undefined : readDate(record.validTo, `${path}.validTo`)
    assertInterval(validFrom, validTo, path)
    const status = readEnum(record.status, ['available', 'synthetic-test', 'OPEN'], `${path}.status`)
    if (status === 'OPEN') {
      if (record.rulePackId !== undefined || record.reason !== 'NO_VERIFIED_SOURCE' || typeof record.note !== 'string' || record.note.trim() === '') {
        fail('INVALID_OPEN_PERIOD', path, 'OPEN periods require NO_VERIFIED_SOURCE, a note, and no rulePackId.')
      }
      return {
        schemaVersion: RULE_PACK_REGISTRY_SCHEMA_VERSION,
        kind: 'rule-pack-period',
        periodId,
        status: 'OPEN',
        validFrom,
        ...(validTo === undefined ? {} : { validTo }),
        reason: 'NO_VERIFIED_SOURCE',
        note: record.note,
      }
    }
    if (typeof record.rulePackId !== 'string' || !packIds.has(record.rulePackId)) {
      fail('MISSING_RULE_PACK', `${path}.rulePackId`, 'Available periods must reference a registered RulePack.')
    }
    const rulePack = packs.find((candidate) => candidate.rulePackId === record.rulePackId)
    if (rulePack === undefined || rulePack.evidence !== status) {
      fail('INCONSISTENT_PERIOD_EVIDENCE', `${path}.status`, 'Period status must match the referenced RulePack evidence.')
    }
    return {
      schemaVersion: RULE_PACK_REGISTRY_SCHEMA_VERSION,
      kind: 'rule-pack-period',
      periodId,
      status,
      validFrom,
      ...(validTo === undefined ? {} : { validTo }),
      rulePackId: record.rulePackId,
    }
  })
}

function assertNoOverlappingPeriods(periods: readonly RulePackPeriod[]): void {
  const ordered = [...periods].sort((left, right) => left.validFrom.localeCompare(right.validFrom) || left.periodId.localeCompare(right.periodId))
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]!
    const current = ordered[index]!
    if (previous.validTo === undefined || current.validFrom < previous.validTo) {
      fail('OVERLAPPING_PERIODS', '$.periods', `Periods ${previous.periodId} and ${current.periodId} overlap.`)
    }
  }
}

function readSourceIdList(value: unknown, path: string, knownSources: ReadonlySet<string>): string[] {
  const result = readTextList(value, path)
  const seen = new Set<string>()
  for (let index = 0; index < result.length; index += 1) {
    const sourceId = result[index]!
    if (seen.has(sourceId)) fail('DUPLICATE_SOURCE_REFERENCE', `${path}[${index}]`, `Source ID ${sourceId} is repeated.`)
    seen.add(sourceId)
    if (!knownSources.has(sourceId)) fail('MISSING_PROVENANCE', `${path}[${index}]`, `No provenance record exists for ${sourceId}.`)
  }
  return result
}

function readTextList(value: unknown, path: string): string[] {
  const values = readArray(value, path)
  if (values.length === 0) fail('INVALID_FIELD', path, 'Expected a non-empty string array.')
  return values.map((item, index) => readText(item, `${path}[${index}]`))
}

function readText(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') fail('INVALID_FIELD', path, 'Expected a non-empty string.')
  return value
}

function readId(value: unknown, path: string): string {
  const text = readText(value, path)
  if (!/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(text)) fail('INVALID_FIELD', path, 'Identifier contains unsupported characters.')
  return text
}

function readVersion(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') fail('INVALID_VERSION', path, 'Expected a non-empty version.')
  const text = value
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(text)) fail('INVALID_VERSION', path, 'Version contains unsupported characters.')
  return text
}

function readEnum<T extends string>(value: unknown, values: readonly T[], path: string): T {
  if (typeof value === 'string' && (values as readonly string[]).includes(value)) return value as T
  fail('INVALID_FIELD', path, `Expected one of: ${values.join(', ')}.`)
}

function readFiniteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail('INVALID_FIELD', path, 'Expected a finite number.')
  return value
}

function readDate(value: unknown, path: string): DateOnly {
  if (typeof value !== 'string' || !isDateOnly(value)) fail('INVALID_DATE', path, 'Expected a valid calendar date in YYYY-MM-DD format.')
  return value
}

function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  return daysInMonth !== undefined && day >= 1 && day <= daysInMonth
}

function readInstant(value: unknown, path: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value) || Number.isNaN(Date.parse(value))) {
    fail('INVALID_DATE', path, 'Expected an RFC 3339 UTC instant.')
  }
  return value
}

function assertInterval(validFrom: DateOnly, validTo: DateOnly | undefined, path: string): void {
  if (validTo !== undefined && validTo <= validFrom) fail('INVALID_INTERVAL', path, 'validTo must be later than validFrom.')
}

function readChecksum(value: unknown, path: string, scope: ChecksumMetadata['scope']): ChecksumMetadata {
  const record = asRecord(value, path)
  rejectUnknownFields(record, ['algorithm', 'scope', 'value'], path)
  if (record.algorithm !== 'sha-256' || record.scope !== scope || typeof record.value !== 'string' || !/^[a-f0-9]{64}$/.test(record.value)) {
    fail('INVALID_CHECKSUM', path, `Expected a sha-256 ${scope} checksum with 64 lowercase hex characters.`)
  }
  return { algorithm: 'sha-256', scope, value: record.value }
}

function readArray(value: unknown, path: string): readonly unknown[] {
  if (Array.isArray(value)) return value
  fail('INVALID_FIELD', path, 'Expected an array.')
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (value !== null && typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value)
    if (prototype === Object.prototype || prototype === null) return value as Record<string, unknown>
  }
  fail('INVALID_INPUT_SHAPE', path, 'Expected a plain object.')
}

function rejectUnknownFields(record: Record<string, unknown>, allowed: readonly string[], path: string): void {
  const allowedSet = new Set(allowed)
  for (const key of Object.keys(record)) {
    if (!allowedSet.has(key)) fail('INVALID_FIELD', `${path}.${key}`, `Unknown field ${key}.`)
  }
}

function fail(code: RulePackValidationCode, path: string, message: string): never {
  throw new RulePackValidationError(code, path, message)
}

type CanonicalValue = null | boolean | number | string | readonly CanonicalValue[] | { readonly [key: string]: CanonicalValue }

function canonicalJson(value: unknown, parentKey?: string): string {
  return JSON.stringify(canonicalize(value, parentKey))
}

function canonicalize(value: unknown, parentKey?: string): CanonicalValue {
  if (value === null) return null
  if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') return value as string | boolean | number
  if (Array.isArray(value)) {
    const items = value.map((item) => canonicalize(item))
    if (parentKey === 'phases') return items
    return [...items].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const output: Record<string, CanonicalValue> = {}
    for (const key of Object.keys(record).sort()) output[key] = canonicalize(record[key], key)
    return output
  }
  fail('INVALID_INPUT_SHAPE', '$', 'Cannot serialize a non-JSON value.')
}
