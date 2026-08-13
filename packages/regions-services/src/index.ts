export const REGIONS_SERVICES_SCHEMA_VERSION = 1 as const

export type DateOnly = string
export type RegionId = string
export type ServiceId = string
export type ServiceType = string
export type NullableMetric = number | null
export type RegionLevel = 'country' | 'region' | 'district' | 'municipality' | 'settlement'

export interface Region {
  readonly regionId: RegionId
  readonly name: string
  readonly level: RegionLevel
  readonly parentId: RegionId | null
  readonly validFrom: DateOnly
  /** Exclusive upper boundary. Omitted means the record remains valid. */
  readonly validTo?: DateOnly
}

export interface SyntheticCohortDefinition {
  readonly cohortId: string
  readonly label: string
  readonly ageFrom: number
  readonly ageToExclusive: number
  readonly weight: number
}

export interface GenerateSyntheticCohortsOptions {
  readonly regionId: RegionId
  readonly asOf: DateOnly
  readonly totalPopulation: number
  readonly seed: string | number | bigint
  readonly definitions: readonly SyntheticCohortDefinition[]
}

export interface SyntheticCohort {
  readonly cohortId: string
  readonly cohortLabel: string
  /** Explicit marker: this record is generated, not observed or historical. */
  readonly label: 'generated'
  readonly generated: true
  readonly regionId: RegionId
  readonly asOf: DateOnly
  readonly ageFrom: number
  readonly ageToExclusive: number
  readonly population: number
}

export interface PublicServiceRecord {
  readonly serviceId: ServiceId
  readonly regionId: RegionId
  readonly serviceType: ServiceType
  /** Null means unavailable, while zero is an observed zero. */
  readonly capacity: NullableMetric
  /** Null means unavailable, while zero is an observed zero. */
  readonly quality: NullableMetric
  readonly validFrom: DateOnly
  /** Exclusive upper boundary. Omitted means the record remains valid. */
  readonly validTo?: DateOnly
}

export interface PublicServiceAggregate {
  readonly regionId: RegionId
  readonly serviceType: ServiceType
  readonly asOf: DateOnly
  readonly facilityCount: number
  readonly capacity: NullableMetric
  readonly quality: NullableMetric
  readonly capacityAvailableCount: number
  readonly qualityAvailableCount: number
  readonly capacityUnavailableCount: number
  readonly qualityUnavailableCount: number
}

export type RegionsServicesValidationCode =
  | 'INVALID_INPUT'
  | 'INVALID_ID'
  | 'INVALID_DATE'
  | 'INVALID_INTERVAL'
  | 'INVALID_METRIC'
  | 'INVALID_COHORT'
  | 'DUPLICATE_ID'
  | 'UNKNOWN_REGION_ID'
  | 'INVALID_HIERARCHY'
  | 'OVERLAPPING_VALIDITY'

export class RegionsServicesValidationError extends TypeError {
  public readonly code: RegionsServicesValidationCode
  public readonly path: string

  public constructor(
    code: RegionsServicesValidationCode,
    message: string,
    path = '$',
  ) {
    super(`${message} (${path})`)
    this.name = 'RegionsServicesValidationError'
    this.code = code
    this.path = path
  }
}

type RegionRecord = Region

interface ValidatedRegionIndex {
  readonly byId: ReadonlyMap<RegionId, readonly RegionRecord[]>
  readonly children: ReadonlyMap<RegionId, readonly RegionId[]>
}

const REGION_LEVEL_ORDER: Readonly<Record<RegionLevel, number>> = {
  country: 0,
  region: 1,
  district: 2,
  municipality: 3,
  settlement: 4,
}
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const UINT32_RANGE = 0x1_0000_0000
const FNV_OFFSET_BASIS = 0x811c9dc5
const FNV_PRIME = 0x01000193
const NON_ZERO_STATE = 0x6d2b79f5

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function requiredId(value: unknown, path: string, kind: string): string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new RegionsServicesValidationError('INVALID_ID', `${kind} must be a non-empty safe identifier.`, path)
  }
  return value
}

function requiredText(value: unknown, path: string, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RegionsServicesValidationError('INVALID_INPUT', `${field} must be a non-empty string.`, path)
  }
  return value
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function validDate(value: unknown, path: string): DateOnly {
  if (typeof value !== 'string') {
    throw new RegionsServicesValidationError('INVALID_DATE', 'Expected a YYYY-MM-DD date.', path)
  }
  const match = DATE_PATTERN.exec(value)
  if (match === null) {
    throw new RegionsServicesValidationError('INVALID_DATE', 'Expected a YYYY-MM-DD date.', path)
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = month === 2 ? (leap ? 29 : 28) : ([4, 6, 9, 11].includes(month) ? 30 : 31)
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth) {
    throw new RegionsServicesValidationError('INVALID_DATE', 'Expected a real calendar date.', path)
  }
  return value
}

function validateInterval(validFrom: unknown, validTo: unknown, path: string): { validFrom: DateOnly; validTo?: DateOnly } {
  const start = validDate(validFrom, `${path}.validFrom`)
  if (validTo === undefined) return { validFrom: start }
  const end = validDate(validTo, `${path}.validTo`)
  if (end <= start) {
    throw new RegionsServicesValidationError('INVALID_INTERVAL', 'validTo is exclusive and must be after validFrom.', path)
  }
  return { validFrom: start, validTo: end }
}

function isActive(record: { readonly validFrom: DateOnly; readonly validTo?: DateOnly }, asOf: DateOnly): boolean {
  return record.validFrom <= asOf && (record.validTo === undefined || asOf < record.validTo)
}

function intervalsOverlap(left: Region | PublicServiceRecord, right: Region | PublicServiceRecord): boolean {
  const leftEnd = left.validTo ?? '\uffff'
  const rightEnd = right.validTo ?? '\uffff'
  return left.validFrom < rightEnd && right.validFrom < leftEnd
}

function validateRegion(value: Region, index: number): Region {
  if (!isRecord(value)) {
    throw new RegionsServicesValidationError('INVALID_INPUT', 'Region must be a plain object.', `$.regions[${index}]`)
  }
  const path = `$.regions[${index}]`
  const regionId = requiredId(value.regionId, `${path}.regionId`, 'regionId')
  const name = requiredText(value.name, `${path}.name`, 'name')
  const level = value.level
  if (level !== 'country' && level !== 'region' && level !== 'district' && level !== 'municipality' && level !== 'settlement') {
    throw new RegionsServicesValidationError('INVALID_INPUT', 'Unknown region level.', `${path}.level`)
  }
  const parentId = value.parentId === null ? null : requiredId(value.parentId, `${path}.parentId`, 'parentId')
  const interval = validateInterval(value.validFrom, value.validTo, path)
  if (level === 'country' && parentId !== null) {
    throw new RegionsServicesValidationError('INVALID_HIERARCHY', 'A country cannot have a parent.', `${path}.parentId`)
  }
  if (level !== 'country' && parentId === null) {
    throw new RegionsServicesValidationError('INVALID_HIERARCHY', 'Only a country may have no parent.', `${path}.parentId`)
  }
  return interval.validTo === undefined
    ? { regionId, name, level, parentId, validFrom: interval.validFrom }
    : { regionId, name, level, parentId, validFrom: interval.validFrom, validTo: interval.validTo }
}

function freezeRegion(region: Region): Region {
  return Object.freeze({ ...region })
}

function buildRegionIndex(regions: readonly Region[]): ValidatedRegionIndex {
  if (!Array.isArray(regions)) {
    throw new RegionsServicesValidationError('INVALID_INPUT', 'regions must be an array.', '$.regions')
  }
  const byIdMutable = new Map<RegionId, RegionRecord[]>()
  for (const [index, input] of regions.entries()) {
    const region = validateRegion(input, index)
    const records = byIdMutable.get(region.regionId)
    if (records === undefined) byIdMutable.set(region.regionId, [region])
    else {
      if (records.some((candidate) => intervalsOverlap(candidate, region))) {
        throw new RegionsServicesValidationError('OVERLAPPING_VALIDITY', `Region ${region.regionId} has overlapping validity records.`, `$.regions[${index}]`)
      }
      records.push(region)
    }
  }

  const childrenMutable = new Map<RegionId, RegionId[]>()
  for (const records of byIdMutable.values()) {
    for (const region of records) {
      if (region.parentId === null) continue
      const parentRecords = byIdMutable.get(region.parentId)
      if (parentRecords === undefined) {
        throw new RegionsServicesValidationError('UNKNOWN_REGION_ID', `Parent region ${region.parentId} is not defined.`, '$.regions')
      }
      if (!parentRecords.some((parent) => intervalsOverlap(parent, region))) {
        throw new RegionsServicesValidationError('INVALID_HIERARCHY', `Parent region ${region.parentId} is never valid with child ${region.regionId}.`, '$.regions')
      }
      const parent = parentRecords.find((candidate) => intervalsOverlap(candidate, region))!
      if (REGION_LEVEL_ORDER[parent.level] >= REGION_LEVEL_ORDER[region.level]) {
        throw new RegionsServicesValidationError('INVALID_HIERARCHY', 'A child region must be administratively below its parent.', '$.regions')
      }
      const children = childrenMutable.get(region.parentId)
      if (children === undefined) childrenMutable.set(region.parentId, [region.regionId])
      else if (!children.includes(region.regionId)) children.push(region.regionId)
    }
  }

  // Check the ID-level graph once so a malformed temporal pack cannot create an infinite traversal.
  for (const regionId of byIdMutable.keys()) {
    const seen = new Set<RegionId>()
    let current: RegionId | null = regionId
    while (current !== null) {
      if (seen.has(current)) {
        throw new RegionsServicesValidationError('INVALID_HIERARCHY', `Administrative cycle detected at ${current}.`, '$.regions')
      }
      seen.add(current)
      const records = byIdMutable.get(current)
      if (records === undefined) break
      current = records[0]!.parentId
    }
  }

  const byId = new Map<RegionId, readonly RegionRecord[]>()
  for (const [regionId, records] of byIdMutable) {
    byId.set(regionId, Object.freeze(records.map(freezeRegion).sort((left, right) => left.validFrom.localeCompare(right.validFrom))))
  }
  const children = new Map<RegionId, readonly RegionId[]>()
  for (const [regionId, childIds] of childrenMutable) children.set(regionId, Object.freeze([...childIds].sort()))
  return { byId, children }
}

export interface RegionHierarchy {
  readonly regions: readonly Region[]
  readonly regionAt: (regionId: RegionId, asOf: DateOnly) => Region | null
  readonly hasRegion: (regionId: RegionId) => boolean
  readonly childrenOf: (regionId: RegionId, asOf?: DateOnly) => readonly RegionId[]
  readonly ancestorsOf: (regionId: RegionId, asOf: DateOnly) => readonly RegionId[]
  readonly descendantsOf: (regionId: RegionId, asOf: DateOnly) => readonly RegionId[]
}

/** Build and validate a deterministic, temporal administrative hierarchy. */
export function createRegionHierarchy(regions: readonly Region[]): RegionHierarchy {
  const index = buildRegionIndex(regions)
  const allRegions = Object.freeze([...index.byId.values()].flat().sort((left, right) => left.regionId.localeCompare(right.regionId) || left.validFrom.localeCompare(right.validFrom)))

  const requireKnown = (regionId: string, path = '$.regionId'): void => {
    requiredId(regionId, path, 'regionId')
    if (!index.byId.has(regionId)) {
      throw new RegionsServicesValidationError('UNKNOWN_REGION_ID', `Region ${regionId} is not defined.`, path)
    }
  }

  const regionAt = (regionId: RegionId, asOf: DateOnly): Region | null => {
    requireKnown(regionId)
    const date = validDate(asOf, '$.asOf')
    const records = index.byId.get(regionId)!
    return records.find((record) => isActive(record, date)) ?? null
  }

  const hasRegion = (regionId: RegionId): boolean => {
    requiredId(regionId, '$.regionId', 'regionId')
    return index.byId.has(regionId)
  }

  const childrenOf = (regionId: RegionId, asOf?: DateOnly): readonly RegionId[] => {
    requireKnown(regionId)
    const children = index.children.get(regionId) ?? []
    if (asOf === undefined) return children
    const date = validDate(asOf, '$.asOf')
    return children.filter((childId) => index.byId.get(childId)!.some((record) => isActive(record, date)))
  }

  const ancestorsOf = (regionId: RegionId, asOf: DateOnly): readonly RegionId[] => {
    requireKnown(regionId)
    const date = validDate(asOf, '$.asOf')
    const result: RegionId[] = []
    const seen = new Set<RegionId>()
    let current = regionAt(regionId, date)
    while (current !== null && current.parentId !== null) {
      if (seen.has(current.parentId)) {
        throw new RegionsServicesValidationError('INVALID_HIERARCHY', 'Administrative cycle detected while traversing.', '$.regionId')
      }
      seen.add(current.parentId)
      const parent = regionAt(current.parentId, date)
      if (parent === null) {
        throw new RegionsServicesValidationError('INVALID_HIERARCHY', `Parent ${current.parentId} is not valid at ${date}.`, '$.asOf')
      }
      result.push(parent.regionId)
      current = parent
    }
    return Object.freeze(result)
  }

  const descendantsOf = (regionId: RegionId, asOf: DateOnly): readonly RegionId[] => {
    requireKnown(regionId)
    const date = validDate(asOf, '$.asOf')
    const result: RegionId[] = []
    const queue = [...childrenOf(regionId, date)]
    const seen = new Set<RegionId>()
    while (queue.length > 0) {
      const childId = queue.shift()!
      if (seen.has(childId)) continue
      seen.add(childId)
      if (regionAt(childId, date) === null) continue
      result.push(childId)
      queue.push(...childrenOf(childId, date))
    }
    return Object.freeze(result.sort())
  }

  return Object.freeze({
    regions: allRegions,
    regionAt,
    hasRegion,
    childrenOf,
    ancestorsOf,
    descendantsOf,
  })
}

function canonicalSeed(seed: string | number | bigint): string {
  if (typeof seed === 'string') return seed
  if (typeof seed === 'number') {
    if (!Number.isSafeInteger(seed)) throw new RegionsServicesValidationError('INVALID_COHORT', 'Numeric seed must be a safe integer.', '$.seed')
    return seed.toString(10)
  }
  return seed.toString(10)
}

function fnv1aUtf16(value: string): number {
  let hash = FNV_OFFSET_BASIS
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), FNV_PRIME) >>> 0
  return hash >>> 0
}

function nextState(state: number): number {
  let next = state >>> 0
  next ^= next << 13
  next >>>= 0
  next ^= next >>> 17
  next >>>= 0
  next ^= next << 5
  return next >>> 0
}

function generatePopulationCounts(totalPopulation: number, definitions: readonly SyntheticCohortDefinition[], seed: string | number | bigint): readonly number[] {
  let state = fnv1aUtf16(canonicalSeed(seed))
  if (state === 0) state = NON_ZERO_STATE
  const counts = definitions.map(() => 0)
  for (let person = 0; person < totalPopulation; person += 1) {
    state = nextState(state)
    const draw = state / UINT32_RANGE
    let cumulative = 0
    let selected = definitions.length - 1
    for (let index = 0; index < definitions.length; index += 1) {
      cumulative += definitions[index]!.weight
      if (draw < cumulative) {
        selected = index
        break
      }
    }
    counts[selected]! += 1
  }
  return counts
}

/**
 * Create an explicitly generated cohort allocation. The injected seed is the
 * only source of variation; no ambient clock or Math.random is consulted.
 */
export function generateSyntheticCohorts(options: GenerateSyntheticCohortsOptions): readonly SyntheticCohort[] {
  if (!isRecord(options)) throw new RegionsServicesValidationError('INVALID_INPUT', 'Options must be a plain object.', '$')
  const regionId = requiredId(options.regionId, '$.regionId', 'regionId')
  const asOf = validDate(options.asOf, '$.asOf')
  if (!Number.isSafeInteger(options.totalPopulation) || options.totalPopulation < 0) {
    throw new RegionsServicesValidationError('INVALID_COHORT', 'totalPopulation must be a non-negative safe integer.', '$.totalPopulation')
  }
  if (!Array.isArray(options.definitions) || options.definitions.length === 0) {
    throw new RegionsServicesValidationError('INVALID_COHORT', 'At least one cohort definition is required.', '$.definitions')
  }
  const ids = new Set<string>()
  let totalWeight = 0
  const definitions = options.definitions.map((definition, index) => {
    const path = `$.definitions[${index}]`
    if (!isRecord(definition)) throw new RegionsServicesValidationError('INVALID_COHORT', 'Cohort definition must be a plain object.', path)
    const cohortId = requiredId(definition.cohortId, `${path}.cohortId`, 'cohortId')
    if (ids.has(cohortId)) throw new RegionsServicesValidationError('DUPLICATE_ID', `Duplicate cohortId ${cohortId}.`, `${path}.cohortId`)
    ids.add(cohortId)
    const label = requiredText(definition.label, `${path}.label`, 'label')
    const ageFrom = definition.ageFrom
    const ageToExclusive = definition.ageToExclusive
    const weight = definition.weight
    if (typeof ageFrom !== 'number' || !Number.isSafeInteger(ageFrom)
      || typeof ageToExclusive !== 'number' || !Number.isSafeInteger(ageToExclusive)
      || ageFrom < 0 || ageToExclusive <= ageFrom) {
      throw new RegionsServicesValidationError('INVALID_COHORT', 'Age bounds must be non-negative integers with ageToExclusive after ageFrom.', `${path}.ageFrom`)
    }
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) {
      throw new RegionsServicesValidationError('INVALID_COHORT', 'weight must be a finite non-negative number.', `${path}.weight`)
    }
    totalWeight += weight
    return { cohortId, label, ageFrom, ageToExclusive, weight }
  })
  if (!(totalWeight > 0) || !Number.isFinite(totalWeight)) {
    throw new RegionsServicesValidationError('INVALID_COHORT', 'At least one cohort weight must be positive.', '$.definitions')
  }
  const normalizedDefinitions = definitions.map((definition) => ({ ...definition, weight: definition.weight / totalWeight }))
  const counts = generatePopulationCounts(options.totalPopulation, normalizedDefinitions, options.seed)
  return Object.freeze(normalizedDefinitions.map((definition, index) => Object.freeze({
    cohortId: definition.cohortId,
    cohortLabel: definition.label,
    label: 'generated' as const,
    generated: true as const,
    regionId,
    asOf,
    ageFrom: definition.ageFrom,
    ageToExclusive: definition.ageToExclusive,
    population: counts[index]!,
  })))
}

function validateMetric(value: unknown, path: string): NullableMetric {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RegionsServicesValidationError('INVALID_METRIC', 'Metric must be null or a finite non-negative number.', path)
  }
  return value
}

function validateService(value: PublicServiceRecord, index: number): PublicServiceRecord {
  if (!isRecord(value)) throw new RegionsServicesValidationError('INVALID_INPUT', 'Public service must be a plain object.', `$.services[${index}]`)
  const path = `$.services[${index}]`
  const serviceId = requiredId(value.serviceId, `${path}.serviceId`, 'serviceId')
  const regionId = requiredId(value.regionId, `${path}.regionId`, 'regionId')
  const serviceType = requiredText(value.serviceType, `${path}.serviceType`, 'serviceType')
  const interval = validateInterval(value.validFrom, value.validTo, path)
  const capacity = validateMetric(value.capacity, `${path}.capacity`)
  const quality = validateMetric(value.quality, `${path}.quality`)
  return interval.validTo === undefined
    ? { serviceId, regionId, serviceType, capacity, quality, validFrom: interval.validFrom }
    : { serviceId, regionId, serviceType, capacity, quality, validFrom: interval.validFrom, validTo: interval.validTo }
}

/**
 * Aggregate active facilities in a region's subtree. Sums known capacity and
 * averages known quality; an aggregate remains null when every input is null.
 */
export function aggregatePublicServices(
  services: readonly PublicServiceRecord[],
  hierarchy: RegionHierarchy,
  regionId: RegionId,
  asOf: DateOnly,
): readonly PublicServiceAggregate[] {
  if (!Array.isArray(services)) throw new RegionsServicesValidationError('INVALID_INPUT', 'services must be an array.', '$.services')
  const date = validDate(asOf, '$.asOf')
  const root = hierarchy.regionAt(regionId, date)
  if (root === null) return Object.freeze([])
  const regionIds = new Set<RegionId>([root.regionId, ...hierarchy.descendantsOf(root.regionId, date)])
  const serviceIds = new Set<ServiceId>()
  const active: PublicServiceRecord[] = []
  services.forEach((input, index) => {
    const service = validateService(input, index)
    if (serviceIds.has(service.serviceId)) throw new RegionsServicesValidationError('DUPLICATE_ID', `Duplicate serviceId ${service.serviceId}.`, `$.services[${index}].serviceId`)
    serviceIds.add(service.serviceId)
    if (!hierarchy.hasRegion(service.regionId)) {
      throw new RegionsServicesValidationError('UNKNOWN_REGION_ID', `Region ${service.regionId} is not defined.`, `$.services[${index}].regionId`)
    }
    if (regionIds.has(service.regionId) && isActive(service, date)) active.push(service)
  })

  const byType = new Map<ServiceType, PublicServiceRecord[]>()
  for (const service of active) {
    const group = byType.get(service.serviceType)
    if (group === undefined) byType.set(service.serviceType, [service])
    else group.push(service)
  }
  const aggregates = [...byType.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([serviceType, records]) => {
    const knownCapacity = records.flatMap((record) => record.capacity === null ? [] : [record.capacity])
    const knownQuality = records.flatMap((record) => record.quality === null ? [] : [record.quality])
    return Object.freeze({
      regionId: root.regionId,
      serviceType,
      asOf: date,
      facilityCount: records.length,
      capacity: knownCapacity.length === 0 ? null : knownCapacity.reduce((sum, value) => sum + value, 0),
      quality: knownQuality.length === 0 ? null : knownQuality.reduce((sum, value) => sum + value, 0) / knownQuality.length,
      capacityAvailableCount: knownCapacity.length,
      qualityAvailableCount: knownQuality.length,
      capacityUnavailableCount: records.length - knownCapacity.length,
      qualityUnavailableCount: records.length - knownQuality.length,
    })
  })
  return Object.freeze(aggregates)
}

/** Short alias for callers that prefer an explicit hierarchy name. */
export const buildRegionHierarchy = createRegionHierarchy
/** Short alias for callers that use the domain noun rather than the generator verb. */
export const createSyntheticCohorts = generateSyntheticCohorts
