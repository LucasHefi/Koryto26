import { isCampaignChoice, validateCampaignProjection, type CampaignProjection, type CampaignEvent } from '../../engine-core/src/game-campaign.ts'
import { normalizeExpandedAction, validateExpandedProjection, type ExpandedProjection } from '../../engine-core/src/expanded/index.ts'
import { preflightExpandedProjection } from '../../worker-bridge/src/expanded-response-budget.ts'
export type { CampaignProjection, CampaignIntent } from '../../engine-core/src/game-campaign.ts'
import type { CanonicalState, EngineEvent, EngineViewModel, SyntheticEvent, ExpandedCommandEvent } from '../../engine-core/src/index.ts'

export type ProjectionStatus = 'known' | 'uncertain' | 'unavailable'
export type ProjectionProvenance = 'simulated' | 'derived'
export type ProjectionKpis = Readonly<Record<string, number>>

export type ProjectionEvent =
  | ExpandedCommandEvent
   | CampaignEvent
  | Readonly<{ type: 'advance'; unit: 'day' | 'month'; amount: number; fromDate: string; toDate: string; fromDayIndex: number; toDayIndex: number }>
  | Readonly<{ type: 'adjust-treasury'; delta: number; fromTreasury: number; toTreasury: number }>
  | Readonly<{ type: 'set-paused'; fromPaused: boolean; toPaused: boolean }>
   | Readonly<{ type: 'record-fiscal-period'; taxRevenue: number; spending: number; balance: number; debtChange: number; fromPublicDebt: number; toPublicDebt: number }>
   | Readonly<{ type: 'synthetic-phase-transition'; fromPhase: string; toPhase: string; date: string }>
   | Readonly<{ type: 'synthetic-command'; commandType: string; date: string }>
export const PROJECTION_SCHEMA_VERSION = 1 as const

export type ProjectionMetricId =
  | 'finance.treasury'
  | 'finance.public-debt'
  | 'finance.debt-to-gdp'
  | 'economy.gdp'
  | 'economy.inflation'

export interface ProjectionMetric {
  readonly id: ProjectionMetricId
  readonly status: ProjectionStatus
  readonly value?: number
  readonly unit: 'currency' | 'percent'
  readonly period: 'as-of'
  readonly validity: { readonly from: string; readonly to: string | null }
  readonly delta?: number
  readonly provenance: 'engine-core' | 'not-modeled'
  readonly unavailableReason?: 'not-modeled'
}

export interface ProjectionSnapshot {
  readonly schemaVersion?: typeof PROJECTION_SCHEMA_VERSION
  readonly sequence: number
  readonly tick: number
  readonly dayIndex: number
  readonly stateHash: string
  readonly date: string
  readonly kpis: ProjectionKpis
  readonly deltas: ProjectionKpis
  readonly changedDomains: readonly string[]
  readonly uncertainty: ProjectionStatus
  readonly provenance: ProjectionProvenance
  /** Versioned typed domain metrics. Present on projections produced by the engine. */
  readonly metrics?: readonly ProjectionMetric[]
  /** One immutable, engine-owned event summary for accepted engine projections. */
  readonly events?: readonly ProjectionEvent[]
  /** Narrow synthetic-loop evidence; canonical state and fixture internals never cross this boundary. */
  readonly synthetic?: SyntheticProjection
  readonly campaign?: CampaignProjection
  readonly expanded?: ExpandedProjection
}
export interface SyntheticElectionProjection { readonly votes: readonly [number, number, number]; readonly seats: readonly [number, number, number]; readonly winner: 'player' | 'defeat'; readonly reason: string }
export interface SyntheticProjection { readonly phase: 'briefing' | 'agenda' | 'negotiation' | 'legislation' | 'implementation' | 'media' | 'election' | 'complete'; readonly sequence: number; readonly provenance: 'synthetic-test'; readonly negotiation: 'idle' | 'open' | 'offered' | 'accepted' | 'rejected' | 'countered' | 'deferred'; readonly legislation: 'idle' | 'proposed' | 'approved'; readonly implementation: 'pending' | 'complete'; readonly mediaCount: number; readonly pollCount: number; readonly election: SyntheticElectionProjection | null }

export type ProjectionParseResult = { readonly ok: true; readonly value: ProjectionSnapshot } | { readonly ok: false; readonly error: string }

const SYNTHETIC_PHASES = ['briefing', 'agenda', 'negotiation', 'legislation', 'implementation', 'media', 'election', 'complete'] as const
const SYNTHETIC_COMMANDS = ['synthetic-open-agenda', 'synthetic-open-negotiation', 'synthetic-make-offer', 'synthetic-respond-offer', 'synthetic-propose-legislation', 'synthetic-approve-legislation', 'synthetic-advance-time', 'synthetic-implement', 'synthetic-publish-media', 'synthetic-publish-poll', 'synthetic-start-election', 'synthetic-resolve-election'] as const
const SYNTHETIC_TRANSITIONS: Readonly<Record<string, string>> = { briefing: 'agenda', agenda: 'negotiation', negotiation: 'legislation', legislation: 'implementation', implementation: 'media', media: 'election', election: 'complete' }

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
}
function data(record: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key)
  if (descriptor === undefined || !('value' in descriptor)) throw new Error(`Missing safe field ${key}`)
  return descriptor.value
}
function exact(record: Record<string, unknown>, keys: readonly string[]): boolean {
  return Reflect.ownKeys(record).every((key) => typeof key === 'string' && keys.includes(key)) && Object.keys(record).length === keys.length
}

function hasSafeProjectionShape(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object' || ancestors.has(value)) return false
  const nextAncestors = new Set(ancestors); nextAncestors.add(value)
  let keys: readonly (string | symbol)[]
  try { keys = Reflect.ownKeys(value) } catch { return false }
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) return false
    const length = Object.getOwnPropertyDescriptor(value, 'length')
    if (length === undefined || !('value' in length) || !finiteInt(length.value)) return false
    if (keys.length !== length.value + 1 || !keys.includes('length')) return false
    for (let index = 0; index < length.value; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (descriptor === undefined || !('value' in descriptor) || !hasSafeProjectionShape(descriptor.value, nextAncestors)) return false
    }
    return keys.every((key) => key === 'length' || (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key) && Number(key) < length.value))
  }
  if (!plain(value)) return false
  for (const key of keys) {
    if (typeof key !== 'string') return false
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !('value' in descriptor) || !hasSafeProjectionShape(descriptor.value, nextAncestors)) return false
  }
  return true
}
function finiteInt(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 }
function calendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}
function frozenRecord(value: unknown): Record<string, number> {
  if (!plain(value)) throw new Error('Expected KPI object')
  if (!Reflect.ownKeys(value).every((key) => typeof key === 'string')) throw new Error('Symbol KPI key')
  const output: Record<string, number> = {}
  for (const key of Object.keys(value)) { const item = data(value, key); if (typeof item !== 'number' || !Number.isFinite(item)) throw new Error('Invalid KPI') ; output[key] = item }
  return Object.freeze(output)
}

const METRIC_IDS: readonly ProjectionMetricId[] = ['finance.treasury', 'finance.public-debt', 'finance.debt-to-gdp', 'economy.gdp', 'economy.inflation']

function frozenMetrics(value: unknown): readonly ProjectionMetric[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) throw new Error('Expected metric array')
  if (value.length !== METRIC_IDS.length) throw new Error('Metric array is incomplete')
  const keys = Reflect.ownKeys(value)
  if (keys.length !== value.length + 1 || !keys.includes('length')) throw new Error('Metric array is not dense')
  const metrics: ProjectionMetric[] = []
  const seen = new Set<string>()
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    if (descriptor === undefined || !('value' in descriptor)) throw new Error('Metric array contains an accessor')
    const metric = descriptor.value
    if (!plain(metric)) throw new Error('Metric must be a plain object')
    const allowed = ['id', 'status', 'value', 'unit', 'period', 'validity', 'delta', 'provenance', 'unavailableReason']
    if (Reflect.ownKeys(metric).some((key) => typeof key !== 'string' || !allowed.includes(key)) || Object.keys(metric).length < 6) throw new Error('Metric shape is not exact')
    const id = data(metric, 'id')
    const status = data(metric, 'status')
    const unit = data(metric, 'unit')
    const period = data(metric, 'period')
    const validity = data(metric, 'validity')
    const provenance = data(metric, 'provenance')
    if (typeof id !== 'string' || id !== METRIC_IDS[index] || seen.has(id) || (status !== 'known' && status !== 'uncertain' && status !== 'unavailable') || (unit !== 'currency' && unit !== 'percent') || period !== 'as-of' || (provenance !== 'engine-core' && provenance !== 'not-modeled')) throw new Error('Invalid metric field')
    if (!plain(validity) || !exact(validity, ['from', 'to']) || !calendarDate(data(validity, 'from')) || (data(validity, 'to') !== null && !calendarDate(data(validity, 'to')))) throw new Error('Invalid metric validity')
    const hasValue = Object.prototype.hasOwnProperty.call(metric, 'value')
    const hasDelta = Object.prototype.hasOwnProperty.call(metric, 'delta')
    const hasReason = Object.prototype.hasOwnProperty.call(metric, 'unavailableReason')
    if (status === 'unavailable') {
      if (hasValue || hasDelta || !hasReason || data(metric, 'unavailableReason') !== 'not-modeled') throw new Error('Unavailable metric must not have a value')
    } else if (!hasValue || typeof data(metric, 'value') !== 'number' || !Number.isFinite(data(metric, 'value')) || !hasDelta || typeof data(metric, 'delta') !== 'number' || !Number.isFinite(data(metric, 'delta')) || hasReason) throw new Error('Known metric requires evidenced value and delta')
    if (hasValue && (typeof data(metric, 'value') !== 'number' || !Number.isFinite(data(metric, 'value')))) throw new Error('Invalid metric value')
    const expectedUnit = index === 2 || index === 4 ? 'percent' : 'currency'
    if (unit !== expectedUnit || (index === 0
      ? status !== 'known' || provenance !== 'engine-core' || hasReason
      : status !== 'unavailable' || provenance !== 'not-modeled' || !hasReason || data(metric, 'unavailableReason') !== 'not-modeled')) throw new Error('Invalid metric contract')
    seen.add(id)
    metrics.push(Object.freeze({
      id: id as ProjectionMetricId, status: status as ProjectionStatus, unit: unit as 'currency' | 'percent', period: 'as-of',
      validity: Object.freeze({ from: data(validity, 'from') as string, to: data(validity, 'to') as string | null }), provenance: provenance as 'engine-core' | 'not-modeled',
      ...(hasValue ? { value: data(metric, 'value') as number } : {}), ...(hasDelta ? { delta: data(metric, 'delta') as number } : {}), ...(hasReason ? { unavailableReason: 'not-modeled' as const } : {}),
    }))
  }
  return Object.freeze(metrics)
}

function frozenEvents(value: unknown): readonly ProjectionEvent[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) throw new Error('Expected event array')
  const length = Object.getOwnPropertyDescriptor(value, 'length')
  const keys = Reflect.ownKeys(value)
  if (length === undefined || !('value' in length) || !finiteInt(length.value) || keys.length !== length.value + 1 || !keys.includes('length') || length.value !== 1) throw new Error('Event array must contain one dense event')
  const descriptor = Object.getOwnPropertyDescriptor(value, '0')
  if (descriptor === undefined || !('value' in descriptor)) throw new Error('Event contains an accessor')
  const event = descriptor.value
  if (!plain(event)) throw new Error('Event must be a plain object')
  const type = data(event, 'type')
   const expected = type === 'expanded-command' ? ['type','schemaVersion','command','operationId','date'] : type === 'campaign-command' ? ['type','intent','choice','date'] : type === 'advance' ? ['type','unit','amount','fromDate','toDate','fromDayIndex','toDayIndex'] : type === 'adjust-treasury' ? ['type','delta','fromTreasury','toTreasury'] : type === 'set-paused' ? ['type','fromPaused','toPaused'] : type === 'record-fiscal-period' ? ['type','taxRevenue','spending','balance','debtChange','fromPublicDebt','toPublicDebt'] : type === 'synthetic-phase-transition' ? ['type','fromPhase','toPhase','date'] : type === 'synthetic-command' ? ['type','commandType','date'] : []
  if (expected.length === 0 || !exact(event, expected)) throw new Error('Event shape is not exact')
  const values = Object.fromEntries(expected.map((key) => [key, data(event, key)])) as Record<string, unknown>
  if (type === 'expanded-command') {
    const command = normalizeExpandedAction(values.command)
    if (values.schemaVersion !== 1 || command === undefined || !calendarDate(values.date) || operationNumber(values.operationId) === undefined) throw new Error('Invalid expanded event')
    return Object.freeze([Object.freeze({ type: 'expanded-command', schemaVersion: 1, command, operationId: values.operationId, date: values.date }) as ExpandedCommandEvent])
  } else if (type === 'campaign-command') {
    if (!isCampaignChoice(values.intent, values.choice) || !calendarDate(values.date)) throw new Error('Invalid campaign event')
  } else if (type === 'advance') {
    if ((values.unit !== 'day' && values.unit !== 'month') || typeof values.amount !== 'number' || !Number.isSafeInteger(values.amount) || values.amount <= 0 || !calendarDate(values.fromDate) || !calendarDate(values.toDate) || !finiteInt(values.fromDayIndex) || !finiteInt(values.toDayIndex)) throw new Error('Invalid advance event')
  } else if (type === 'set-paused') {
    if (typeof values.fromPaused !== 'boolean' || typeof values.toPaused !== 'boolean') throw new Error('Invalid pause event')
   } else if (type === 'synthetic-phase-transition' || type === 'synthetic-command') {
     if (typeof values.date !== 'string' || !calendarDate(values.date)) throw new Error('Invalid synthetic event')
     if (type === 'synthetic-command') {
       if (!(SYNTHETIC_COMMANDS as readonly string[]).includes(values.commandType as string)) throw new Error('Invalid synthetic command event')
     } else if (!(SYNTHETIC_PHASES as readonly string[]).includes(values.fromPhase as string) || !(SYNTHETIC_PHASES as readonly string[]).includes(values.toPhase as string) || SYNTHETIC_TRANSITIONS[values.fromPhase as string] !== values.toPhase) {
       throw new Error('Invalid synthetic phase transition')
     }
   } else {
    const numeric = expected.slice(1).every((key) => typeof values[key] === 'number' && Number.isSafeInteger(values[key]))
    if (!numeric) throw new Error('Invalid numeric event')
  }
  return Object.freeze([Object.freeze(values) as ProjectionEvent])
}

function parseSynthetic(value: unknown): SyntheticProjection {
  if (!plain(value) || !exact(value, ['phase','sequence','provenance','negotiation','legislation','implementation','mediaCount','pollCount','election'])) throw new Error('Invalid synthetic projection')
  const phase = data(value, 'phase'); const sequence = data(value, 'sequence'); const provenance = data(value, 'provenance'); const negotiation = data(value, 'negotiation'); const legislation = data(value, 'legislation'); const implementation = data(value, 'implementation'); const mediaCount = data(value, 'mediaCount'); const pollCount = data(value, 'pollCount'); const election = data(value, 'election')
  if (!['briefing','agenda','negotiation','legislation','implementation','media','election','complete'].includes(phase as string) || !finiteInt(sequence) || provenance !== 'synthetic-test' || !['idle','open','offered','accepted','rejected','countered','deferred'].includes(negotiation as string) || !['idle','proposed','approved'].includes(legislation as string) || !['pending','complete'].includes(implementation as string) || !finiteInt(mediaCount) || !finiteInt(pollCount)) throw new Error('Invalid synthetic projection fields')
  let normalizedElection: SyntheticElectionProjection | null = null
  if (election !== null) {
    if (!plain(election) || !exact(election, ['votes','seats','winner','reason']) || !['player','defeat'].includes(data(election,'winner') as string) || typeof data(election,'reason') !== 'string' || (data(election,'reason') as string).length === 0) throw new Error('Invalid synthetic election')
    const arrays = ['votes','seats'].map((key) => data(election, key))
    if (arrays.some((array) => !Array.isArray(array) || Object.getPrototypeOf(array) !== Array.prototype || array.length !== 3 || Reflect.ownKeys(array).length !== 4 || [0,1,2].some((i) => { const d = Object.getOwnPropertyDescriptor(array, String(i)); return d === undefined || !('value' in d) || !finiteInt(d.value) }) || (array as number[]).reduce((a,b) => a+b, 0) !== 100)) throw new Error('Invalid synthetic election totals')
     const votes = arrays[0] as number[]
     const seats = arrays[1] as number[]
     const winner = data(election, 'winner') as 'player' | 'defeat'
     const reason = data(election, 'reason') as string
     const player = votes[0] > votes[1] && votes[0] > votes[2]
     if (phase !== 'complete' || seats.some((seat, index) => seat !== votes[index]) || winner !== (player ? 'player' : 'defeat') || reason !== (player ? 'player plurality' : 'another party received the plurality')) throw new Error('Synthetic election is inconsistent with its phase or result')
     normalizedElection = Object.freeze({ votes: Object.freeze([...votes]) as [number,number,number], seats: Object.freeze([...seats]) as [number,number,number], winner, reason })
  } else if (phase === 'complete') {
    throw new Error('Completed synthetic projection requires an election')
  }
  const validPhaseState =
    (phase === 'briefing' && negotiation === 'idle' && legislation === 'idle' && implementation === 'pending' && mediaCount === 0 && pollCount === 0 && election === null) ||
    (phase === 'agenda' && negotiation === 'idle' && legislation === 'idle' && implementation === 'pending' && mediaCount === 0 && pollCount === 0 && election === null) ||
    (phase === 'negotiation' && ['open', 'offered', 'countered', 'deferred'].includes(negotiation as string) && legislation === 'idle' && implementation === 'pending' && mediaCount === 0 && pollCount === 0 && election === null) ||
     (phase === 'legislation' && ['accepted', 'rejected'].includes(negotiation as string) && ['idle', 'proposed'].includes(legislation as string) && implementation === 'pending' && mediaCount === 0 && pollCount === 0 && election === null) ||
    (phase === 'implementation' && ['accepted', 'rejected'].includes(negotiation as string) && legislation === 'approved' && implementation === 'pending' && mediaCount === 0 && pollCount === 0 && election === null) ||
    (phase === 'media' && ['accepted', 'rejected'].includes(negotiation as string) && legislation === 'approved' && implementation === 'complete' && election === null) ||
    (phase === 'election' && ['accepted', 'rejected'].includes(negotiation as string) && legislation === 'approved' && implementation === 'complete' && election === null) ||
    (phase === 'complete' && ['accepted', 'rejected'].includes(negotiation as string) && legislation === 'approved' && implementation === 'complete' && election !== null)
  if (!validPhaseState || !reachableSyntheticProjection(phase as SyntheticProjection['phase'], sequence, negotiation as SyntheticProjection['negotiation'], legislation as SyntheticProjection['legislation'], implementation as SyntheticProjection['implementation'], mediaCount, pollCount)) throw new Error('Synthetic projection phase history is inconsistent')
  return Object.freeze({ phase: phase as SyntheticProjection['phase'], sequence, provenance: 'synthetic-test', negotiation: negotiation as SyntheticProjection['negotiation'], legislation: legislation as SyntheticProjection['legislation'], implementation: implementation as SyntheticProjection['implementation'], mediaCount, pollCount, election: normalizedElection })
}

function reachableSyntheticProjection(phase: SyntheticProjection['phase'], sequence: number, negotiation: SyntheticProjection['negotiation'], legislation: SyntheticProjection['legislation'], implementation: SyntheticProjection['implementation'], mediaCount: number, pollCount: number): boolean {
  const historyCommands = mediaCount + pollCount
  const minimum = phase === 'briefing' ? 0 : phase === 'agenda' ? 1 : phase === 'negotiation' ? (negotiation === 'open' ? 2 : 3) : phase === 'legislation' ? (legislation === 'proposed' ? 5 : 4) : phase === 'implementation' ? 6 : phase === 'media' ? 8 + historyCommands : phase === 'election' ? 9 + historyCommands : 10 + historyCommands
  const negotiationMinimum = phase === 'negotiation' && (negotiation === 'countered' || negotiation === 'deferred') ? 4 : minimum
  const exactEarlyPhase = phase === 'briefing' || phase === 'agenda' ? sequence === minimum : sequence >= Math.max(minimum, negotiationMinimum)
  return exactEarlyPhase && mediaCount <= sequence && pollCount <= sequence
}

export function mapEngineEvent(event: EngineEvent | SyntheticEvent | CampaignEvent | ExpandedCommandEvent): ProjectionEvent {
  return frozenEvents([event])[0] as ProjectionEvent
}

function assertStructuredCloneable(value: unknown): void {
  const clone = (globalThis as typeof globalThis & { structuredClone?: (value: unknown) => unknown }).structuredClone
  if (typeof clone !== 'function') throw new Error('Structured clone validation is unavailable')
  try {
    clone(value)
  } catch {
    throw new Error('Projection is not structured-cloneable')
  }
}

export function parseProjectionSnapshot(input: unknown): ProjectionParseResult {
  try {
    const preflight = preflightExpandedProjection(input)
    if (preflight.status === 'invalid') throw new Error('Expanded projection exceeds its bounded data contract')
    if (preflight.status === 'valid') input = preflight.value
    if (!plain(input)) throw new Error('Projection shape is not exact')
    const allowedProjectionKeys = ['schemaVersion', 'sequence', 'tick', 'dayIndex', 'stateHash', 'date', 'kpis', 'deltas', 'changedDomains', 'uncertainty', 'provenance', 'metrics', 'events', 'synthetic', 'campaign', 'expanded']
    if (Reflect.ownKeys(input).some((key) => typeof key !== 'string' || !allowedProjectionKeys.includes(key)) || Object.keys(input).length < 10) throw new Error('Projection shape is not exact')
    if (!hasSafeProjectionShape(input)) throw new Error('Projection shape is not safely inspectable')
    assertStructuredCloneable(input)
    const hasMetrics = Object.prototype.hasOwnProperty.call(input, 'metrics')
    const hasEvents = Object.prototype.hasOwnProperty.call(input, 'events')
    const hasSchemaVersion = Object.prototype.hasOwnProperty.call(input, 'schemaVersion')
    if (hasMetrics !== hasSchemaVersion) throw new Error('Typed projection requires schema version and metrics')
    if (hasSchemaVersion && data(input, 'schemaVersion') !== PROJECTION_SCHEMA_VERSION) throw new Error('Unsupported projection schema version')
    const sequence = data(input, 'sequence'); const tick = data(input, 'tick'); const dayIndex = data(input, 'dayIndex')
    const stateHash = data(input, 'stateHash'); const date = data(input, 'date'); const uncertainty = data(input, 'uncertainty'); const provenance = data(input, 'provenance')
    const domains = data(input, 'changedDomains')
    const validDate = calendarDate(date)
    const validDomains = Array.isArray(domains) && (() => {
      if (Object.getPrototypeOf(domains) !== Array.prototype) return false
      const length = domains.length
      const keys = Reflect.ownKeys(domains)
      if (keys.length !== length + 1 || !keys.includes('length')) return false
      if (keys.some((key) => key !== 'length' && (typeof key !== 'string' || !/^\d+$/.test(key) || Number(key) >= length || String(Number(key)) !== key))) return false
      for (let index = 0; index < length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(domains, String(index))
        if (descriptor === undefined || !('value' in descriptor) || typeof descriptor.value !== 'string') return false
      }
      return true
    })()
    if (!finiteInt(sequence) || !finiteInt(tick) || !finiteInt(dayIndex) || typeof stateHash !== 'string' || !validDate || (uncertainty !== 'known' && uncertainty !== 'uncertain' && uncertainty !== 'unavailable') || (provenance !== 'simulated' && provenance !== 'derived') || !validDomains) throw new Error('Invalid projection field')
    const metrics = hasMetrics ? frozenMetrics(data(input, 'metrics')) : undefined
    const events = hasEvents ? frozenEvents(data(input, 'events')) : undefined
     const synthetic = Object.prototype.hasOwnProperty.call(input, 'synthetic') ? parseSynthetic(data(input, 'synthetic')) : undefined
    const hasCampaign = Object.prototype.hasOwnProperty.call(input, 'campaign')
    const campaign = hasCampaign ? validateCampaignProjection(data(input, 'campaign')) : undefined
    const hasExpanded = Object.prototype.hasOwnProperty.call(input, 'expanded')
    const expanded = hasExpanded ? validateExpandedProjection(data(input, 'expanded')) : undefined
    if (hasExpanded) {
      const event = events?.[0]
      if (!exact(input, ['schemaVersion', 'sequence', 'tick', 'dayIndex', 'stateHash', 'date', 'kpis', 'deltas', 'changedDomains', 'uncertainty', 'provenance', 'metrics', 'events', 'expanded']) ||
        !plain(data(input, 'kpis')) || !exact(data(input, 'kpis') as Record<string, unknown>, ['treasury']) ||
        !plain(data(input, 'deltas')) || !exact(data(input, 'deltas') as Record<string, unknown>, ['treasury']) ||
        uncertainty !== 'known' || JSON.stringify(domains) !== JSON.stringify(['expanded', 'finance', 'economy', 'politics', 'public'])) throw new Error('Expanded projection metadata is not exact')
      if (expanded === undefined || hasCampaign || synthetic !== undefined || !hasMetrics || provenance !== 'simulated' ||
        event?.type !== 'expanded-command' || event.date !== date || event.operationId !== expanded.operationId ||
        expanded.date !== date || expanded.dayIndex !== dayIndex || tick !== dayIndex ||
        event.command.rulesId !== expanded.identity.rulePackVersion ||
        (operationNumber(expanded.operationId) ?? Infinity) > sequence ||
        data(data(input, 'kpis') as Record<string, unknown>, 'treasury') !== expanded.simulation.economy.treasury ||
        metrics?.find((metric) => metric.id === 'finance.treasury')?.value !== expanded.simulation.economy.treasury) throw new Error('Expanded projection is inconsistent with its envelope')
      const treasuryMetric = metrics!.find((metric) => metric.id === 'finance.treasury')!
      if (treasuryMetric.delta !== data(data(input, 'deltas') as Record<string, unknown>, 'treasury') ||
        metrics!.some((metric) => metric.validity.from !== date || metric.validity.to !== null) ||
        metrics!.some((metric) => metric.id !== 'finance.treasury' && metric.status !== 'unavailable')) throw new Error('Expanded metric metadata is inconsistent')
      if (event.command.action.kind === 'start' && (event.operationId !== 'op:0001' || event.command.action.mode !== expanded.simulation.mode || event.command.action.scenarioId !== expanded.identity.scenarioPackId)) throw new Error('Expanded start does not match its projection')
      if (event.command.action.kind === 'choose' && event.operationId === 'op:0001') throw new Error('Expanded choose cannot be the first operation')
    } else if (events?.[0]?.type === 'expanded-command') throw new Error('Expanded event requires expanded projection')
    if (hasCampaign && (campaign === undefined || synthetic !== undefined || campaign.date !== date || campaign.dayIndex !== dayIndex || events?.[0]?.type !== 'campaign-command' || events[0].date !== date || data(data(input, 'kpis') as Record<string, unknown>, 'treasury') !== campaign.economy.treasury)) throw new Error('Campaign projection is inconsistent with its envelope')
    if (!hasCampaign && events?.[0]?.type === 'campaign-command') throw new Error('Campaign event requires campaign projection')
      if (synthetic !== undefined) {
        // A projection may carry cumulative evidence from earlier snapshots, but
        // its counters can never outrun the synthetic command sequence. This is
        // the authoritative bound available at this transport boundary.
        if (synthetic.sequence > sequence) throw new Error('Synthetic projection sequence exceeds transport sequence')
        if (synthetic.mediaCount > synthetic.sequence || synthetic.pollCount > synthetic.sequence) throw new Error('Synthetic projection counter exceeds its sequence')
      }
      if (synthetic !== undefined && events !== undefined) {
       const mediaEvents = events.filter((event) => event.type === 'synthetic-command' && event.commandType === 'synthetic-publish-media').length
       const pollEvents = events.filter((event) => event.type === 'synthetic-command' && event.commandType === 'synthetic-publish-poll').length
       if (mediaEvents > 0 && synthetic.mediaCount < mediaEvents) throw new Error('Synthetic projection media counter regressed')
        if (pollEvents > 0 && synthetic.pollCount < pollEvents) throw new Error('Synthetic projection poll counter regressed')
        for (const event of events) {
          if (event.type === 'synthetic-phase-transition') {
            if (event.date !== date || event.toPhase !== synthetic.phase || SYNTHETIC_TRANSITIONS[event.fromPhase] !== event.toPhase) throw new Error('Synthetic phase event is not correlated with projection')
          } else if (event.type === 'synthetic-command') {
            if (event.date !== date || !syntheticCommandFitsPhase(event.commandType, synthetic.phase)) throw new Error('Synthetic command event is not correlated with projection')
            if (event.commandType === 'synthetic-publish-poll' && uncertainty !== 'uncertain') throw new Error('Synthetic poll uncertainty is not evidenced')
          }
        }
      }
     const snapshot = { ...(hasMetrics ? { schemaVersion: PROJECTION_SCHEMA_VERSION } : {}), sequence, tick, dayIndex, stateHash, date, kpis: frozenRecord(data(input, 'kpis')), deltas: frozenRecord(data(input, 'deltas')), changedDomains: Object.freeze([...domains]), uncertainty, provenance, ...(metrics === undefined ? {} : { metrics }), ...(events === undefined ? {} : { events }), ...(synthetic === undefined ? {} : { synthetic }), ...(campaign === undefined ? {} : { campaign }), ...(expanded === undefined ? {} : { expanded }) } as ProjectionSnapshot
    return { ok: true, value: Object.freeze(snapshot) }
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Invalid projection' } }
}

function syntheticCommandFitsPhase(commandType: string, phase: SyntheticProjection['phase']): boolean {
  const allowed: Readonly<Record<SyntheticProjection['phase'], readonly string[]>> = {
    briefing: [], agenda: ['synthetic-open-negotiation'], negotiation: ['synthetic-make-offer', 'synthetic-respond-offer'],
    legislation: ['synthetic-respond-offer', 'synthetic-propose-legislation'], implementation: ['synthetic-approve-legislation', 'synthetic-advance-time', 'synthetic-implement'],
    media: ['synthetic-implement', 'synthetic-publish-media', 'synthetic-publish-poll'], election: ['synthetic-start-election'], complete: ['synthetic-resolve-election'],
  }
  return allowed[phase].includes(commandType)
}

function requireCampaignProjection(value: unknown): CampaignProjection {
  const result = validateCampaignProjection(value)
  if (result === undefined) throw new Error('Invalid campaign projection')
  return result
}

function operationNumber(value: unknown): number | undefined {
  if (typeof value !== 'string' || value.length > 64 || !/^op:\d+$/.test(value)) return undefined
  const number = Number(value.slice(3))
  return Number.isSafeInteger(number) && number >= 1 && value === `op:${String(number).padStart(4, '0')}` ? number : undefined
}

function requireExpandedProjection(value: unknown): ExpandedProjection {
  const result = validateExpandedProjection(value)
  if (result === undefined) throw new Error('Invalid expanded projection')
  return result
}

function freezeSnapshot(snapshot: ProjectionSnapshot): ProjectionSnapshot {
  return Object.freeze({
    ...snapshot,
    ...(snapshot.campaign === undefined ? {} : { campaign: requireCampaignProjection(snapshot.campaign) }),
    ...(snapshot.expanded === undefined ? {} : { expanded: requireExpandedProjection(snapshot.expanded) }),
    kpis: Object.freeze({ ...snapshot.kpis }),
    deltas: Object.freeze({ ...snapshot.deltas }),
    changedDomains: Object.freeze([...snapshot.changedDomains]),
    ...(snapshot.metrics === undefined ? {} : { schemaVersion: PROJECTION_SCHEMA_VERSION, metrics: Object.freeze(snapshot.metrics.map((metric) => Object.freeze({ ...metric, validity: Object.freeze({ ...metric.validity }) }))) }),
    ...(snapshot.events === undefined ? {} : { events: snapshot.events.some((event) => event.type === 'expanded-command') ? frozenEvents(snapshot.events) : Object.freeze(snapshot.events.map((event) => Object.freeze({ ...event }))) }),
    ...(snapshot.synthetic === undefined ? {} : { synthetic: Object.freeze({ ...snapshot.synthetic, election: snapshot.synthetic.election === null ? null : Object.freeze({ ...snapshot.synthetic.election, votes: Object.freeze([...snapshot.synthetic.election.votes]) as SyntheticElectionProjection['votes'], seats: Object.freeze([...snapshot.synthetic.election.seats]) as SyntheticElectionProjection['seats'] }) }) }),
  })
}

export const freezeProjectionSnapshot = freezeSnapshot

export function projectKpis(viewModel: EngineViewModel, sequence: number, stateHash: string, previous?: ProjectionSnapshot, event?: EngineEvent | SyntheticEvent | CampaignEvent | ExpandedCommandEvent): ProjectionSnapshot {
  const kpis = { treasury: viewModel.treasury }
  const deltas = { treasury: viewModel.treasury - (previous?.kpis.treasury ?? viewModel.treasury) }
  const metrics: ProjectionMetric[] = [
    { id: 'finance.treasury', status: 'known', value: viewModel.treasury, unit: 'currency', period: 'as-of', validity: { from: viewModel.date, to: null }, delta: deltas.treasury, provenance: 'engine-core' },
    ...(['finance.public-debt', 'finance.debt-to-gdp', 'economy.gdp', 'economy.inflation'] as const).map((id) => ({ id, status: 'unavailable' as const, unit: id === 'finance.debt-to-gdp' || id === 'economy.inflation' ? 'percent' as const : 'currency' as const, period: 'as-of' as const, validity: { from: viewModel.date, to: null }, provenance: 'not-modeled' as const, unavailableReason: 'not-modeled' as const })),
  ]
  const syntheticPoll = (event as unknown as { readonly type?: string; readonly commandType?: string } | undefined)?.type === 'synthetic-command'
    && (event as unknown as { readonly commandType?: string } | undefined)?.commandType === 'synthetic-publish-poll'
   return freezeSnapshot({
    schemaVersion: PROJECTION_SCHEMA_VERSION,
    sequence,
    tick: viewModel.dayIndex,
    dayIndex: viewModel.dayIndex,
    stateHash,
    date: viewModel.date,
    kpis,
    deltas,
    changedDomains: deltas.treasury === 0 ? [] : ['finance'],
    uncertainty: syntheticPoll ? 'uncertain' : 'known',
    provenance: 'simulated',
    metrics,
    ...(event === undefined ? {} : { events: Object.freeze([mapEngineEvent(event)]) }),
    ...(previous?.synthetic === undefined ? {} : { synthetic: previous.synthetic }),
  })
}

export function projectCanonicalState(state: CanonicalState, sequence: number, stateHash: string, previous?: ProjectionSnapshot, event?: EngineEvent | SyntheticEvent | CampaignEvent | ExpandedCommandEvent): ProjectionSnapshot {
  return projectKpis({ date: state.date, dayIndex: state.dayIndex, month: Number(state.date.slice(5, 7)), year: Number(state.date.slice(0, 4)), paused: state.paused, treasury: state.treasury }, sequence, stateHash, previous, event)
}

/** Pure presentation helper: this output is never written back to engine state. */
export function interpolatePresentation(previous: ProjectionSnapshot, next: ProjectionSnapshot, progress: number, prefersReducedMotion: boolean): ProjectionKpis {
  if (prefersReducedMotion) return { ...next.kpis }
  const t = Math.min(1, Math.max(0, progress))
  const output: Record<string, number> = {}
  for (const key of Object.keys(next.kpis)) {
    const from = previous.kpis[key] ?? next.kpis[key] ?? 0
    const to = next.kpis[key] ?? from
    output[key] = from + (to - from) * t
  }
  return Object.freeze(output)
}

export interface ProjectionCoalescer {
  readonly publish: (snapshot: ProjectionSnapshot) => void
  readonly subscribe: (listener: (snapshot: ProjectionSnapshot) => void) => () => void
  readonly close: () => void
}

/** Coalesces authoritative snapshots only; it never creates an intermediate value. */
export function createProjectionCoalescer(): ProjectionCoalescer {
  const listeners = new Set<(snapshot: ProjectionSnapshot) => void>()
  let newest: ProjectionSnapshot | undefined
  let lastDeliveredSequence = -1
  let scheduled = false
  let closed = false
  const flush = (): void => {
    scheduled = false
    if (closed || newest === undefined) return
    const snapshot = newest
    newest = undefined
    lastDeliveredSequence = snapshot.sequence
    for (const listener of listeners) listener(snapshot)
  }
  return {
    publish(snapshot) {
      if (closed || snapshot.sequence <= lastDeliveredSequence || (newest !== undefined && snapshot.sequence <= newest.sequence)) return
      newest = snapshot
      if (!scheduled) {
        scheduled = true
        Promise.resolve().then(flush)
      }
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    close() { closed = true; newest = undefined; listeners.clear() },
  }
}
