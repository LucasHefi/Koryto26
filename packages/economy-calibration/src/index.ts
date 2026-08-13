export const CALIBRATION_SCHEMA_VERSION = 1 as const

export type DateOnly = string
export type CalibrationSourceKind = 'official' | 'primary' | 'archive' | 'secondary' | 'generated-test'
export type CalibrationSourceTrust = 'verified' | 'corroborated' | 'test-only'
export type CalibrationStatus = 'resolved' | 'OPEN'

export interface CalibrationSource {
  sourceId: string
  label: string
  sourceKind: CalibrationSourceKind
  locator: string
  trust: CalibrationSourceTrust
}

export interface CalibrationProfile {
  schemaVersion: typeof CALIBRATION_SCHEMA_VERSION
  kind: 'economy-calibration-profile'
  profileId: string
  version: string
  parameterVersion: string
  validFrom: DateOnly
  validTo?: DateOnly
  parameters: Readonly<Record<string, number>>
  sourceIds: readonly string[]
}

export interface CalibrationPack {
  schemaVersion: typeof CALIBRATION_SCHEMA_VERSION
  kind: 'economy-calibration-pack'
  packId: string
  dataCutoff: DateOnly
  sources: readonly CalibrationSource[]
  profiles: readonly CalibrationProfile[]
}

export type CalibrationValidationCode =
  | 'INVALID_INPUT_SHAPE'
  | 'INVALID_FIELD'
  | 'INVALID_DATE'
  | 'INVALID_SCHEMA'
  | 'DUPLICATE_SOURCE_ID'
  | 'DUPLICATE_PROFILE_VERSION'
  | 'DUPLICATE_PARAMETER'
  | 'INVALID_INTERVAL'
  | 'PROFILE_AFTER_CUTOFF'
  | 'OVERLAPPING_PROFILES'
  | 'MISSING_SOURCE'
  | 'MISSING_CALIBRATION_PROFILE'
  | 'INVALID_SOURCE_METADATA'
  | 'INVALID_PARAMETER'

export class CalibrationValidationError extends TypeError {
  readonly code: CalibrationValidationCode
  readonly path: string

  constructor(code: CalibrationValidationCode, path: string, message: string) {
    super(message)
    this.name = 'CalibrationValidationError'
    this.code = code
    this.path = path
  }
}

export type CalibrationOpenReason =
  | 'AFTER_DATA_CUTOFF'
  | 'MISSING_CALIBRATION_PROFILE'
  | 'PROFILE_ID_REQUIRED'

export interface OpenCalibrationSelection {
  status: 'OPEN'
  asOf: DateOnly
  profileId: string | null
  reason: CalibrationOpenReason
  message: string
}

export interface ResolvedCalibrationSelection {
  status: 'resolved'
  asOf: DateOnly
  profileId: string
  profile: CalibrationProfile
  provenance: readonly CalibrationSource[]
}

export type CalibrationSelection = ResolvedCalibrationSelection | OpenCalibrationSelection

export interface CalibrationSelectionOptions {
  profileId?: string
}

export interface CalibrationContribution {
  parameterId: string
  baseline: number
  multiplier: number
  calibrated: number
  delta: number
}

export interface ResolvedCalibrationExplanation {
  status: 'resolved'
  asOf: DateOnly
  profileId: string
  version: string
  parameterVersion: string
  provenance: readonly CalibrationSource[]
  baseTotal: number
  calibratedTotal: number
  delta: number
  contributions: readonly CalibrationContribution[]
}

export interface OpenCalibrationExplanation {
  status: 'OPEN'
  asOf: DateOnly
  profileId: string | null
  reason: CalibrationOpenReason | 'MISSING_PARAMETER'
  message: string
  contributions: readonly []
}

export type CalibrationExplanation = ResolvedCalibrationExplanation | OpenCalibrationExplanation

export function loadCalibrationPack(input: unknown): CalibrationPack {
  const pack = asRecord(input, '$')
  rejectUnknownFields(pack, ['schemaVersion', 'kind', 'packId', 'dataCutoff', 'sources', 'profiles'], '$')

  if (pack.schemaVersion !== CALIBRATION_SCHEMA_VERSION || pack.kind !== 'economy-calibration-pack') {
    throw validationError('INVALID_SCHEMA', '$', 'Expected schemaVersion 1 and kind economy-calibration-pack.')
  }

  const packId = readText(pack.packId, '$.packId')
  const dataCutoff = readDate(pack.dataCutoff, '$.dataCutoff')
  const sourceRecords = readArray(pack.sources, '$.sources')
  const profileRecords = readArray(pack.profiles, '$.profiles')
  const sources = parseSources(sourceRecords)
  const profiles = parseProfiles(profileRecords, sources, dataCutoff)
  assertNoOverlappingProfiles(profiles)

  return {
    schemaVersion: CALIBRATION_SCHEMA_VERSION,
    kind: 'economy-calibration-pack',
    packId,
    dataCutoff,
    sources,
    profiles,
  }
}

export function loadCalibrationProfile(
  input: unknown,
  asOf: DateOnly,
  options: CalibrationSelectionOptions = {},
): CalibrationSelection {
  return selectCalibrationProfile(loadCalibrationPack(input), asOf, options)
}

export function selectCalibrationProfile(
  pack: CalibrationPack,
  asOf: DateOnly,
  options: CalibrationSelectionOptions = {},
): CalibrationSelection {
  const validAsOf = readDate(asOf, '$.asOf')
  const profileIds = [...new Set(pack.profiles.map((profile) => profile.profileId))].sort()
  const requestedProfileId = options.profileId
  if (requestedProfileId !== undefined && requestedProfileId.trim() === '') {
    throw validationError('INVALID_FIELD', '$.profileId', 'profileId must not be empty.')
  }

  const profileId = requestedProfileId ?? (profileIds.length === 1 ? profileIds[0]! : null)
  if (validAsOf > pack.dataCutoff) {
    return {
      status: 'OPEN',
      asOf: validAsOf,
      profileId,
      reason: 'AFTER_DATA_CUTOFF',
      message: `Calibration data cutoff ${pack.dataCutoff} does not cover ${validAsOf}.`,
    }
  }
  if (profileId === null) {
    return {
      status: 'OPEN',
      asOf: validAsOf,
      profileId: null,
      reason: 'PROFILE_ID_REQUIRED',
      message: 'Multiple calibration profile families exist; profileId is required.',
    }
  }

  const profile = pack.profiles.find((candidate) => (
    candidate.profileId === profileId
    && candidate.validFrom <= validAsOf
    && (candidate.validTo === undefined || validAsOf < candidate.validTo)
  ))
  if (profile === undefined) {
    return {
      status: 'OPEN',
      asOf: validAsOf,
      profileId,
      reason: 'MISSING_CALIBRATION_PROFILE',
      message: `No calibration profile covers ${validAsOf}.`,
    }
  }

  const provenance = profile.sourceIds.map((sourceId) => {
    const source = pack.sources.find((candidate) => candidate.sourceId === sourceId)
    if (source === undefined) {
      throw validationError('MISSING_SOURCE', '$.profiles.sourceIds', `Source ${sourceId} is not defined in the calibration pack.`)
    }
    return source
  })

  return { status: 'resolved', asOf: validAsOf, profileId, profile, provenance }
}

export function explainCalibrationImpact(
  selection: CalibrationSelection,
  baselineComponents: Readonly<Record<string, number>>,
): CalibrationExplanation {
  if (selection.status === 'OPEN') {
    return { ...selection, contributions: [] }
  }

  const componentIds = Object.keys(baselineComponents).sort()
  const contributions: CalibrationContribution[] = []
  for (const parameterId of componentIds) {
    const baseline = baselineComponents[parameterId]
    if (baseline === undefined || !Number.isFinite(baseline)) {
      throw new TypeError(`Baseline component ${parameterId} must be a finite number.`)
    }
    const multiplier = selection.profile.parameters[parameterId]
    if (multiplier === undefined) {
      return {
        status: 'OPEN',
        asOf: selection.asOf,
        profileId: selection.profileId,
        reason: 'MISSING_PARAMETER',
        message: `Calibration profile ${selection.profile.version} has no parameter ${parameterId}.`,
        contributions: [],
      }
    }
    const calibrated = baseline * multiplier
    contributions.push({
      parameterId,
      baseline,
      multiplier,
      calibrated,
      delta: calibrated - baseline,
    })
  }

  const baseTotal = contributions.reduce((total, item) => total + item.baseline, 0)
  const calibratedTotal = contributions.reduce((total, item) => total + item.calibrated, 0)
  return {
    status: 'resolved',
    asOf: selection.asOf,
    profileId: selection.profileId,
    version: selection.profile.version,
    parameterVersion: selection.profile.parameterVersion,
    provenance: selection.provenance,
    baseTotal,
    calibratedTotal,
    delta: calibratedTotal - baseTotal,
    contributions,
  }
}

function parseSources(records: readonly unknown[]): CalibrationSource[] {
  const sources: CalibrationSource[] = []
  const sourceIds = new Set<string>()
  for (let index = 0; index < records.length; index += 1) {
    const path = `$.sources[${index}]`
    const record = asRecord(records[index], path)
    rejectUnknownFields(record, ['sourceId', 'label', 'sourceKind', 'locator', 'trust'], path)
    const sourceId = readText(record.sourceId, `${path}.sourceId`)
    const label = readText(record.label, `${path}.label`)
    const locator = readText(record.locator, `${path}.locator`)
    const sourceKind = readEnum(record.sourceKind, ['official', 'primary', 'archive', 'secondary', 'generated-test'], `${path}.sourceKind`)
    const trust = readEnum(record.trust, ['verified', 'corroborated', 'test-only'], `${path}.trust`)
    if (sourceIds.has(sourceId)) {
      throw validationError('DUPLICATE_SOURCE_ID', `${path}.sourceId`, `Source ID ${sourceId} occurs more than once.`)
    }
    if (sourceKind === 'generated-test' && (trust !== 'test-only' || !locator.startsWith('fixture://'))) {
      throw validationError('INVALID_SOURCE_METADATA', path, 'generated-test sources require test-only trust and a fixture:// locator.')
    }
    if (trust === 'test-only' && sourceKind !== 'generated-test') {
      throw validationError('INVALID_SOURCE_METADATA', path, 'test-only trust is reserved for generated-test sources.')
    }
    sourceIds.add(sourceId)
    sources.push({ sourceId, label, sourceKind, locator, trust })
  }
  return sources
}

function parseProfiles(
  records: readonly unknown[],
  sources: readonly CalibrationSource[],
  dataCutoff: DateOnly,
): CalibrationProfile[] {
  const profiles: CalibrationProfile[] = []
  const profileVersions = new Set<string>()
  const sourceIds = new Set(sources.map((source) => source.sourceId))
  for (let index = 0; index < records.length; index += 1) {
    const path = `$.profiles[${index}]`
    const record = asRecord(records[index], path)
    rejectUnknownFields(record, [
      'schemaVersion', 'kind', 'profileId', 'version', 'parameterVersion',
      'validFrom', 'validTo', 'parameters', 'sourceIds',
    ], path)
    if (record.schemaVersion !== CALIBRATION_SCHEMA_VERSION || record.kind !== 'economy-calibration-profile') {
      throw validationError('INVALID_SCHEMA', path, 'Expected schemaVersion 1 and kind economy-calibration-profile.')
    }
    const profileId = readText(record.profileId, `${path}.profileId`)
    const version = readText(record.version, `${path}.version`)
    const parameterVersion = readText(record.parameterVersion, `${path}.parameterVersion`)
    const validFrom = readDate(record.validFrom, `${path}.validFrom`)
    const validTo = record.validTo === undefined ? undefined : readDate(record.validTo, `${path}.validTo`)
    if (validTo !== undefined && validTo <= validFrom) {
      throw validationError('INVALID_INTERVAL', path, 'validTo must be later than validFrom.')
    }
    if (validFrom > dataCutoff) {
      throw validationError('PROFILE_AFTER_CUTOFF', `${path}.validFrom`, 'A profile cannot begin after the pack dataCutoff.')
    }
    const parameters = readParameters(record.parameters, `${path}.parameters`)
    const profileSourceIds = readTextList(record.sourceIds, `${path}.sourceIds`)
    if (profileSourceIds.length === 0) {
      throw validationError('MISSING_SOURCE', `${path}.sourceIds`, 'Every calibration profile requires at least one source.')
    }
    for (let sourceIndex = 0; sourceIndex < profileSourceIds.length; sourceIndex += 1) {
      const sourceId = profileSourceIds[sourceIndex]!
      if (!sourceIds.has(sourceId)) {
        throw validationError('MISSING_SOURCE', `${path}.sourceIds[${sourceIndex}]`, `Source ${sourceId} is not defined in the calibration pack.`)
      }
    }
    const profileVersionKey = `${profileId}\u0000${version}`
    if (profileVersions.has(profileVersionKey)) {
      throw validationError('DUPLICATE_PROFILE_VERSION', path, `Profile version ${profileId}/${version} occurs more than once.`)
    }
    profileVersions.add(profileVersionKey)
    const profile: CalibrationProfile = {
      schemaVersion: CALIBRATION_SCHEMA_VERSION,
      kind: 'economy-calibration-profile',
      profileId,
      version,
      parameterVersion,
      validFrom,
      ...(validTo === undefined ? {} : { validTo }),
      parameters,
      sourceIds: profileSourceIds,
    }
    profiles.push(profile)
  }
  if (profiles.length === 0) {
    throw validationError('MISSING_CALIBRATION_PROFILE', '$.profiles', 'At least one calibration profile is required.')
  }
  return profiles
}

function assertNoOverlappingProfiles(profiles: readonly CalibrationProfile[]): void {
  const byProfileId = new Map<string, CalibrationProfile[]>()
  for (const profile of profiles) {
    const group = byProfileId.get(profile.profileId) ?? []
    group.push(profile)
    byProfileId.set(profile.profileId, group)
  }
  for (const [profileId, group] of byProfileId) {
    const ordered = [...group].sort((left, right) => left.validFrom.localeCompare(right.validFrom) || left.version.localeCompare(right.version))
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1]!
      const current = ordered[index]!
      if (previous.validTo === undefined || current.validFrom < previous.validTo) {
        throw validationError('OVERLAPPING_PROFILES', `$.profiles[${index}]`, `Profiles in family ${profileId} have overlapping validity periods.`)
      }
    }
  }
}

function readParameters(value: unknown, path: string): Readonly<Record<string, number>> {
  const record = asRecord(value, path)
  const parameterIds = Object.keys(record).sort()
  if (parameterIds.length === 0) {
    throw validationError('INVALID_PARAMETER', path, 'A calibration profile must declare at least one parameter.')
  }
  const parameters: Record<string, number> = {}
  for (const parameterId of parameterIds) {
    if (parameterId.trim() === '') {
      throw validationError('INVALID_PARAMETER', path, 'Parameter IDs must not be empty.')
    }
    const parameter = record[parameterId]
    if (typeof parameter !== 'number' || !Number.isFinite(parameter)) {
      throw validationError('INVALID_PARAMETER', `${path}.${parameterId}`, 'Calibration parameters must be finite numbers.')
    }
    parameters[parameterId] = parameter
  }
  return parameters
}

function readTextList(value: unknown, path: string): string[] {
  const values = readArray(value, path)
  const result: string[] = []
  const seen = new Set<string>()
  for (let index = 0; index < values.length; index += 1) {
    const item = readText(values[index], `${path}[${index}]`)
    if (seen.has(item)) {
      throw validationError('INVALID_FIELD', `${path}[${index}]`, `Duplicate value ${item}.`)
    }
    seen.add(item)
    result.push(item)
  }
  return result
}

function readEnum<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T
  throw validationError('INVALID_FIELD', path, `Expected one of: ${allowed.join(', ')}.`)
}

function readText(value: unknown, path: string): string {
  if (typeof value === 'string' && value.trim() !== '') return value
  throw validationError('INVALID_FIELD', path, 'Expected a non-empty string.')
}

function readDate(value: unknown, path: string): DateOnly {
  if (typeof value !== 'string' || !isDateOnly(value)) {
    throw validationError('INVALID_DATE', path, 'Expected a valid calendar date in YYYY-MM-DD format.')
  }
  return value
}

function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function readArray(value: unknown, path: string): readonly unknown[] {
  if (Array.isArray(value)) return value
  throw validationError('INVALID_FIELD', path, 'Expected an array.')
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (value !== null && typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value)
    if (prototype === Object.prototype || prototype === null) return value as Record<string, unknown>
  }
  throw validationError('INVALID_INPUT_SHAPE', path, 'Expected a plain object.')
}

function rejectUnknownFields(record: Record<string, unknown>, allowed: readonly string[], path: string): void {
  const allowedSet = new Set(allowed)
  for (const key of Object.keys(record)) {
    if (!allowedSet.has(key)) {
      throw validationError('INVALID_FIELD', `${path}.${key}`, `Unknown field ${key}.`)
    }
  }
}

function validationError(code: CalibrationValidationCode, path: string, message: string): CalibrationValidationError {
  return new CalibrationValidationError(code, path, message)
}
