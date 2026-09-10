export const MEDIA_REGISTRY_SCHEMA_VERSION = 1 as const

export type MediaSchemaVersion = typeof MEDIA_REGISTRY_SCHEMA_VERSION
export type MediaDate = string
export type MediaMedium = 'newspaper' | 'radio' | 'telegraph' | 'television' | 'cinema' | 'poster' | 'public-meeting'
export type MediaGeography = 'local' | 'regional' | 'national' | 'international'
export type MediaUncertainty = 'low' | 'medium' | 'high' | 'unknown'
export type SourceKind = 'official' | 'primary' | 'archive' | 'secondary' | 'generated-test'
export type SourceTrust = 'verified' | 'corroborated' | 'test-only'

export interface MediaSource {
  readonly sourceId: string
  readonly label: string
  readonly sourceKind: SourceKind
  readonly locator: string
  readonly trust: SourceTrust
}

/** Verified historical metadata about a channel's existence and availability. */
export interface HistoricalChannel {
  readonly schemaVersion: MediaSchemaVersion
  readonly kind: 'historical-channel'
  readonly channelId: string
  readonly medium: MediaMedium
  readonly name: string
  readonly validFrom: MediaDate
  readonly validTo?: MediaDate
  readonly geography: MediaGeography
  readonly accessPrerequisites: readonly string[]
  readonly sourceIds: readonly string[]
}

/** Simulated model output. It is intentionally not historical source metadata. */
export interface SimulatedReachProfile {
  readonly schemaVersion: MediaSchemaVersion
  readonly kind: 'simulated-reach'
  readonly reachId: string
  readonly channelId: string
  readonly validFrom: MediaDate
  readonly validTo?: MediaDate
  /** Estimated share of the population that the channel could reach. */
  readonly populationShare: number
  /** Estimated share of the reachable population with practical access. */
  readonly accessRate: number
  readonly modelId: string
  readonly uncertainty: MediaUncertainty
}

export type AgendaEffectDirection = 'amplify' | 'suppress' | 'neutral'

/** A sourced, period-bounded rule describing a channel's agenda influence. */
export interface AgendaEffect {
  readonly schemaVersion: MediaSchemaVersion
  readonly kind: 'agenda-effect'
  readonly effectId: string
  readonly channelId: string
  readonly agendaId: string
  readonly validFrom: MediaDate
  readonly validTo?: MediaDate
  readonly direction: AgendaEffectDirection
  /** Effect magnitude in [0, 1]; direction supplies the sign. */
  readonly strength: number
  readonly uncertainty: MediaUncertainty
  readonly sourceIds: readonly string[]
}

export interface MediaRegistry {
  readonly schemaVersion: MediaSchemaVersion
  readonly kind: 'media-registry'
  readonly registryId: string
  readonly dataCutoff: MediaDate
  readonly sources: readonly MediaSource[]
  readonly channels: readonly HistoricalChannel[]
  readonly reachProfiles: readonly SimulatedReachProfile[]
  readonly agendaEffects: readonly AgendaEffect[]
}

export type MediaRegistryValidationCode =
  | 'INVALID_INPUT_SHAPE'
  | 'INVALID_FIELD'
  | 'INVALID_SCHEMA'
  | 'INVALID_DATE'
  | 'INVALID_INTERVAL'
  | 'INVALID_NUMBER'
  | 'INVALID_SOURCE_METADATA'
  | 'DUPLICATE_ID'
  | 'DUPLICATE_PERIOD'
  | 'MISSING_SOURCE'
  | 'MISSING_CHANNEL'
  | 'OVERLAPPING_PERIODS'

export class MediaRegistryValidationError extends TypeError {
  readonly code: MediaRegistryValidationCode
  readonly path: string

  constructor(code: MediaRegistryValidationCode, path: string, message: string) {
    super(`${message} (${path})`)
    this.name = 'MediaRegistryValidationError'
    this.code = code
    this.path = path
  }
}

export type MediaSelectionUnavailableReason =
  | 'AFTER_DATA_CUTOFF'
  | 'NO_HISTORICAL_CHANNELS'

export interface UnavailableMediaPeriod {
  readonly status: 'unavailable'
  readonly asOf: MediaDate
  readonly reason: MediaSelectionUnavailableReason
  readonly message: string
}

export interface ResolvedMediaPeriod {
  readonly status: 'resolved'
  readonly asOf: MediaDate
  readonly dataCutoff: MediaDate
  readonly channels: readonly HistoricalChannel[]
  readonly reach: readonly SimulatedReachProfile[]
  readonly agendaEffects: readonly AgendaEffect[]
  readonly provenance: readonly MediaSource[]
}

export type MediaPeriodSelection = ResolvedMediaPeriod | UnavailableMediaPeriod

export type ChannelAccessUnavailableReason =
  | 'HISTORICAL_CHANNEL_UNAVAILABLE'
  | 'SIMULATED_REACH_UNAVAILABLE'

export interface UnavailableChannelAccess {
  readonly status: 'unavailable'
  readonly channelId: string
  readonly reason: ChannelAccessUnavailableReason
}

export interface AvailableChannelAccess {
  readonly status: 'available'
  readonly channelId: string
  /** Verified historical metadata; no reach estimate is mixed into this object. */
  readonly metadata: HistoricalChannel
  /** Simulated reach; explicitly carried as a separate object. */
  readonly reach: SimulatedReachProfile
  readonly effectiveReach: number
}

export type ChannelAccess = AvailableChannelAccess | UnavailableChannelAccess

export type AgendaEffectsUnavailableReason =
  | 'NO_AGENDA_EFFECTS'
  | 'CHANNEL_ACCESS_UNAVAILABLE'

export interface AgendaEffectContribution {
  readonly effectId: string
  readonly channelId: string
  readonly agendaId: string
  readonly direction: AgendaEffectDirection
  readonly strength: number
  readonly weightedStrength: number
  readonly uncertainty: MediaUncertainty
}

export interface UnavailableAgendaEffects {
  readonly status: 'unavailable'
  readonly agendaId: string
  readonly reason: AgendaEffectsUnavailableReason
  readonly contributions: readonly []
}

export interface ResolvedAgendaEffects {
  readonly status: 'resolved'
  readonly agendaId: string
  readonly totalStrength: number
  readonly uncertainty: MediaUncertainty
  readonly contributions: readonly AgendaEffectContribution[]
}

export type AgendaEffectsProjection = ResolvedAgendaEffects | UnavailableAgendaEffects

export function loadMediaRegistry(input: unknown): MediaRegistry {
  const record = asRecord(input, '$')
  rejectUnknownFields(record, [
    'schemaVersion', 'kind', 'registryId', 'dataCutoff', 'sources', 'channels', 'reachProfiles', 'agendaEffects',
  ], '$')
  if (record.schemaVersion !== MEDIA_REGISTRY_SCHEMA_VERSION || record.kind !== 'media-registry') {
    fail('INVALID_SCHEMA', '$', 'Expected schemaVersion 1 and kind media-registry.')
  }

  const sources = parseSources(record.sources)
  const sourceIds = new Set(sources.map((source) => source.sourceId))
  const channels = parseChannels(record.channels, sourceIds)
  const channelIds = new Set(channels.map((channel) => channel.channelId))
  const reachProfiles = parseReachProfiles(record.reachProfiles, channelIds, channels)
  const agendaEffects = parseAgendaEffects(record.agendaEffects, sourceIds, channelIds, channels)
  const dataCutoff = readDate(record.dataCutoff, '$.dataCutoff')

  assertPeriodsDoNotOverlap(channels, (channel) => channel.channelId, '$.channels')
  assertPeriodsDoNotOverlap(reachProfiles, (profile) => profile.channelId, '$.reachProfiles')
  assertPeriodsDoNotOverlap(agendaEffects, (effect) => `${effect.channelId}\u0000${effect.agendaId}`, '$.agendaEffects')

  return {
    schemaVersion: MEDIA_REGISTRY_SCHEMA_VERSION,
    kind: 'media-registry',
    registryId: readId(record.registryId, '$.registryId'),
    dataCutoff,
    sources,
    channels,
    reachProfiles,
    agendaEffects,
  }
}

/**
 * Selects only records whose declared historical/simulated interval covers asOf.
 * No record from another period, including a modern default, is substituted.
 */
export function selectMediaPeriod(registry: MediaRegistry, asOf: MediaDate): MediaPeriodSelection {
  const date = readDate(asOf, '$.asOf')
  if (date > registry.dataCutoff) {
    return {
      status: 'unavailable',
      asOf: date,
      reason: 'AFTER_DATA_CUTOFF',
      message: `Media registry data cutoff ${registry.dataCutoff} does not cover ${date}.`,
    }
  }

  const channels = registry.channels.filter((channel) => covers(channel, date)).sort(compareChannels)
  if (channels.length === 0) {
    return {
      status: 'unavailable',
      asOf: date,
      reason: 'NO_HISTORICAL_CHANNELS',
      message: `No historical media channel covers ${date}.`,
    }
  }
  const channelIds = new Set(channels.map((channel) => channel.channelId))
  const reach = registry.reachProfiles
    .filter((profile) => channelIds.has(profile.channelId) && covers(profile, date))
    .sort(compareReachProfiles)
  const agendaEffects = registry.agendaEffects
    .filter((effect) => channelIds.has(effect.channelId) && covers(effect, date))
    .sort(compareAgendaEffects)
  const referencedSourceIds = new Set<string>()
  for (const channel of channels) for (const sourceId of channel.sourceIds) referencedSourceIds.add(sourceId)
  for (const effect of agendaEffects) for (const sourceId of effect.sourceIds) referencedSourceIds.add(sourceId)
  const provenance = registry.sources
    .filter((source) => referencedSourceIds.has(source.sourceId))
    .sort((left, right) => compareText(left.sourceId, right.sourceId))

  return {
    status: 'resolved',
    asOf: date,
    dataCutoff: registry.dataCutoff,
    channels,
    reach,
    agendaEffects,
    provenance,
  }
}

export function getChannelAccess(selection: ResolvedMediaPeriod, channelId: string): ChannelAccess {
  const metadata = selection.channels.find((channel) => channel.channelId === channelId)
  if (metadata === undefined) {
    return { status: 'unavailable', channelId, reason: 'HISTORICAL_CHANNEL_UNAVAILABLE' }
  }
  const reach = selection.reach.find((profile) => profile.channelId === channelId)
  if (reach === undefined) {
    return { status: 'unavailable', channelId, reason: 'SIMULATED_REACH_UNAVAILABLE' }
  }
  return {
    status: 'available',
    channelId,
    metadata,
    reach,
    effectiveReach: reach.populationShare * reach.accessRate,
  }
}

/** Alias for callers that use “resolve” for channel access lookups. */
export const resolveChannelAccess = getChannelAccess

export function projectAgendaEffects(selection: ResolvedMediaPeriod, agendaId: string): AgendaEffectsProjection {
  const effects = selection.agendaEffects
    .filter((effect) => effect.agendaId === agendaId)
    .sort(compareAgendaEffects)
  if (effects.length === 0) {
    return { status: 'unavailable', agendaId, reason: 'NO_AGENDA_EFFECTS', contributions: [] }
  }

  const contributions: AgendaEffectContribution[] = []
  for (const effect of effects) {
    const access = getChannelAccess(selection, effect.channelId)
    if (access.status === 'unavailable') {
      return { status: 'unavailable', agendaId, reason: 'CHANNEL_ACCESS_UNAVAILABLE', contributions: [] }
    }
    const signedStrength = effect.direction === 'suppress' ? -effect.strength : effect.strength
    contributions.push({
      effectId: effect.effectId,
      channelId: effect.channelId,
      agendaId: effect.agendaId,
      direction: effect.direction,
      strength: effect.strength,
      weightedStrength: signedStrength * access.effectiveReach,
      uncertainty: effect.uncertainty,
    })
  }
  return {
    status: 'resolved',
    agendaId,
    totalStrength: contributions.reduce((total, contribution) => total + contribution.weightedStrength, 0),
    uncertainty: combineUncertainty(contributions.map((contribution) => contribution.uncertainty)),
    contributions,
  }
}

/** Alias retained to make the agenda part of the public API explicit. */
export const calculateAgendaEffects = projectAgendaEffects

function parseSources(value: unknown): MediaSource[] {
  const records = readArray(value, '$.sources')
  if (records.length === 0) fail('INVALID_FIELD', '$.sources', 'At least one source provenance record is required.')
  const ids = new Set<string>()
  return records.map((item, index) => {
    const path = `$.sources[${index}]`
    const record = asRecord(item, path)
    rejectUnknownFields(record, ['sourceId', 'label', 'sourceKind', 'locator', 'trust'], path)
    const sourceId = readId(record.sourceId, `${path}.sourceId`)
    if (ids.has(sourceId)) fail('DUPLICATE_ID', `${path}.sourceId`, `Duplicate source ID ${sourceId}.`)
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
    return { sourceId, label: readText(record.label, `${path}.label`), sourceKind, locator, trust }
  })
}

function parseChannels(value: unknown, knownSources: ReadonlySet<string>): HistoricalChannel[] {
  const records = readArray(value, '$.channels')
  if (records.length === 0) fail('INVALID_FIELD', '$.channels', 'At least one historical channel is required.')
  const ids = new Set<string>()
  return records.map((item, index) => {
    const path = `$.channels[${index}]`
    const record = asRecord(item, path)
    rejectUnknownFields(record, [
      'schemaVersion', 'kind', 'channelId', 'medium', 'name', 'validFrom', 'validTo', 'geography', 'accessPrerequisites', 'sourceIds',
    ], path)
    assertDiscriminator(record, 'historical-channel', path)
    const channelId = readId(record.channelId, `${path}.channelId`)
    if (ids.has(channelId)) fail('DUPLICATE_ID', `${path}.channelId`, `Duplicate channel ID ${channelId}.`)
    ids.add(channelId)
    const sourceIds = readSourceIds(record.sourceIds, knownSources, `${path}.sourceIds`)
    return {
      schemaVersion: MEDIA_REGISTRY_SCHEMA_VERSION,
      kind: 'historical-channel',
      channelId,
      medium: readEnum(record.medium, ['newspaper', 'radio', 'telegraph', 'television', 'cinema', 'poster', 'public-meeting'], `${path}.medium`),
      name: readText(record.name, `${path}.name`),
      ...readInterval(record.validFrom, record.validTo, path),
      geography: readEnum(record.geography, ['local', 'regional', 'national', 'international'], `${path}.geography`),
      accessPrerequisites: readTextList(record.accessPrerequisites, `${path}.accessPrerequisites`, true),
      sourceIds,
    }
  })
}

function parseReachProfiles(
  value: unknown,
  knownChannels: ReadonlySet<string>,
  channels: readonly HistoricalChannel[],
): SimulatedReachProfile[] {
  const records = readArray(value, '$.reachProfiles')
  const ids = new Set<string>()
  return records.map((item, index) => {
    const path = `$.reachProfiles[${index}]`
    const record = asRecord(item, path)
    rejectUnknownFields(record, [
      'schemaVersion', 'kind', 'reachId', 'channelId', 'validFrom', 'validTo', 'populationShare', 'accessRate', 'modelId', 'uncertainty',
    ], path)
    assertDiscriminator(record, 'simulated-reach', path)
    const reachId = readId(record.reachId, `${path}.reachId`)
    if (ids.has(reachId)) fail('DUPLICATE_ID', `${path}.reachId`, `Duplicate reach ID ${reachId}.`)
    ids.add(reachId)
    const channelId = readId(record.channelId, `${path}.channelId`)
    const channel = channels.find((candidate) => candidate.channelId === channelId)
    if (!knownChannels.has(channelId) || channel === undefined) fail('MISSING_CHANNEL', `${path}.channelId`, `No historical channel exists for ${channelId}.`)
    const interval = readInterval(record.validFrom, record.validTo, path)
    if (!isContainedBy(interval, channel)) {
      fail('INVALID_INTERVAL', path, 'Simulated reach must be contained by its channel period.')
    }
    return {
      schemaVersion: MEDIA_REGISTRY_SCHEMA_VERSION,
      kind: 'simulated-reach',
      reachId,
      channelId,
      ...interval,
      populationShare: readUnitInterval(record.populationShare, `${path}.populationShare`),
      accessRate: readUnitInterval(record.accessRate, `${path}.accessRate`),
      modelId: readText(record.modelId, `${path}.modelId`),
      uncertainty: readEnum(record.uncertainty, ['low', 'medium', 'high', 'unknown'], `${path}.uncertainty`),
    }
  })
}

function parseAgendaEffects(
  value: unknown,
  knownSources: ReadonlySet<string>,
  knownChannels: ReadonlySet<string>,
  channels: readonly HistoricalChannel[],
): AgendaEffect[] {
  const records = readArray(value, '$.agendaEffects')
  const ids = new Set<string>()
  return records.map((item, index) => {
    const path = `$.agendaEffects[${index}]`
    const record = asRecord(item, path)
    rejectUnknownFields(record, [
      'schemaVersion', 'kind', 'effectId', 'channelId', 'agendaId', 'validFrom', 'validTo', 'direction', 'strength', 'uncertainty', 'sourceIds',
    ], path)
    assertDiscriminator(record, 'agenda-effect', path)
    const effectId = readId(record.effectId, `${path}.effectId`)
    if (ids.has(effectId)) fail('DUPLICATE_ID', `${path}.effectId`, `Duplicate effect ID ${effectId}.`)
    ids.add(effectId)
    const channelId = readId(record.channelId, `${path}.channelId`)
    const channel = channels.find((candidate) => candidate.channelId === channelId)
    if (!knownChannels.has(channelId) || channel === undefined) fail('MISSING_CHANNEL', `${path}.channelId`, `No historical channel exists for ${channelId}.`)
    const interval = readInterval(record.validFrom, record.validTo, path)
    if (!isContainedBy(interval, channel)) {
      fail('INVALID_INTERVAL', path, 'Agenda effect must be contained by its channel period.')
    }
    return {
      schemaVersion: MEDIA_REGISTRY_SCHEMA_VERSION,
      kind: 'agenda-effect',
      effectId,
      channelId,
      agendaId: readId(record.agendaId, `${path}.agendaId`),
      ...interval,
      direction: readEnum(record.direction, ['amplify', 'suppress', 'neutral'], `${path}.direction`),
      strength: readUnitInterval(record.strength, `${path}.strength`),
      uncertainty: readEnum(record.uncertainty, ['low', 'medium', 'high', 'unknown'], `${path}.uncertainty`),
      sourceIds: readSourceIds(record.sourceIds, knownSources, `${path}.sourceIds`),
    }
  })
}

function readInterval(validFrom: unknown, validTo: unknown, path: string): { validFrom: MediaDate; validTo?: MediaDate } {
  const start = readDate(validFrom, `${path}.validFrom`)
  const end = validTo === undefined ? undefined : readDate(validTo, `${path}.validTo`)
  if (end !== undefined && end <= start) fail('INVALID_INTERVAL', path, 'validTo must be later than validFrom.')
  return end === undefined ? { validFrom: start } : { validFrom: start, validTo: end }
}

function readSourceIds(value: unknown, knownSources: ReadonlySet<string>, path: string): string[] {
  const values = readTextList(value, path, true)
  if (values.length === 0) fail('MISSING_SOURCE', path, 'At least one source provenance record is required.')
  for (let index = 0; index < values.length; index += 1) {
    const sourceId = values[index]!
    if (!knownSources.has(sourceId)) fail('MISSING_SOURCE', `${path}[${index}]`, `No provenance record exists for ${sourceId}.`)
  }
  return values
}

function readTextList(value: unknown, path: string, allowEmpty = false): string[] {
  const values = readArray(value, path)
  if (!allowEmpty && values.length === 0) fail('INVALID_FIELD', path, 'At least one value is required.')
  const seen = new Set<string>()
  return values.map((item, index) => {
    const text = readText(item, `${path}[${index}]`)
    if (seen.has(text)) fail('DUPLICATE_ID', `${path}[${index}]`, `Duplicate value ${text}.`)
    seen.add(text)
    return text
  })
}

function readUnitInterval(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    fail('INVALID_NUMBER', path, 'Expected a finite number in the closed interval [0, 1].')
  }
  return value
}

function readEnum<T extends string>(value: unknown, values: readonly T[], path: string): T {
  if (typeof value === 'string' && values.includes(value as T)) return value as T
  fail('INVALID_FIELD', path, `Expected one of: ${values.join(', ')}.`)
}

function assertDiscriminator(record: Record<string, unknown>, kind: string, path: string): void {
  if (record.schemaVersion !== MEDIA_REGISTRY_SCHEMA_VERSION || record.kind !== kind) {
    fail('INVALID_SCHEMA', path, `Expected schemaVersion 1 and kind ${kind}.`)
  }
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const prototype = Object.getPrototypeOf(value)
    if (prototype === Object.prototype || prototype === null) return value as Record<string, unknown>
  }
  fail('INVALID_INPUT_SHAPE', path, 'Expected a plain object.')
}

function readArray(value: unknown, path: string): readonly unknown[] {
  if (Array.isArray(value)) return value
  fail('INVALID_INPUT_SHAPE', path, 'Expected an array.')
}

function readText(value: unknown, path: string): string {
  if (typeof value === 'string' && value.trim() !== '') return value
  fail('INVALID_FIELD', path, 'Expected a non-empty string.')
}

function readId(value: unknown, path: string): string {
  return readText(value, path)
}

function readDate(value: unknown, path: string): MediaDate {
  if (typeof value !== 'string' || !isDateOnly(value)) fail('INVALID_DATE', path, 'Expected a valid calendar date in YYYY-MM-DD format.')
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

function rejectUnknownFields(record: Record<string, unknown>, allowed: readonly string[], path: string): void {
  const allowedSet = new Set(allowed)
  for (const key of Object.keys(record)) if (!allowedSet.has(key)) fail('INVALID_FIELD', `${path}.${key}`, `Unknown field ${key}.`)
}

function covers(record: { readonly validFrom: MediaDate; readonly validTo?: MediaDate }, date: MediaDate): boolean {
  return record.validFrom <= date && (record.validTo === undefined || date < record.validTo)
}

function isContainedBy(
  interval: { readonly validFrom: MediaDate; readonly validTo?: MediaDate },
  container: { readonly validFrom: MediaDate; readonly validTo?: MediaDate },
): boolean {
  if (interval.validFrom < container.validFrom) return false
  if (container.validTo === undefined) return true
  return interval.validTo !== undefined && interval.validTo <= container.validTo
}

function assertPeriodsDoNotOverlap<T extends { readonly validFrom: MediaDate; readonly validTo?: MediaDate }>(
  records: readonly T[],
  keyOf: (record: T) => string,
  path: string,
): void {
  const grouped = new Map<string, T[]>()
  for (const record of records) {
    const group = grouped.get(keyOf(record)) ?? []
    group.push(record)
    grouped.set(keyOf(record), group)
  }
  for (const [key, group] of grouped) {
    const ordered = [...group].sort((left, right) => compareText(left.validFrom, right.validFrom) || compareText(left.validTo ?? '\uffff', right.validTo ?? '\uffff'))
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1]!
      const current = ordered[index]!
      if (previous.validTo === undefined || current.validFrom < previous.validTo) {
        fail('OVERLAPPING_PERIODS', path, `Overlapping periods for ${key}.`)
      }
    }
  }
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function compareChannels(left: HistoricalChannel, right: HistoricalChannel): number {
  return compareText(left.channelId, right.channelId)
}

function compareReachProfiles(left: SimulatedReachProfile, right: SimulatedReachProfile): number {
  return compareText(left.reachId, right.reachId) || compareText(left.channelId, right.channelId)
}

function compareAgendaEffects(left: AgendaEffect, right: AgendaEffect): number {
  return compareText(left.effectId, right.effectId) || compareText(left.channelId, right.channelId)
}

function combineUncertainty(values: readonly MediaUncertainty[]): MediaUncertainty {
  if (values.includes('unknown')) return 'unknown'
  if (values.includes('high')) return 'high'
  if (values.includes('medium')) return 'medium'
  return 'low'
}

function fail(code: MediaRegistryValidationCode, path: string, message: string): never {
  throw new MediaRegistryValidationError(code, path, message)
}
