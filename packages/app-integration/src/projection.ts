import type { CanonicalState, EngineEvent, EngineViewModel } from '../../engine-core/src/index.ts'

export type ProjectionStatus = 'known' | 'uncertain' | 'unavailable'
export type ProjectionProvenance = 'simulated' | 'derived'
export type ProjectionKpis = Readonly<Record<string, number>>

export type ProjectionEvent =
  | Readonly<{ type: 'advance'; unit: 'day' | 'month'; amount: number; fromDate: string; toDate: string; fromDayIndex: number; toDayIndex: number }>
  | Readonly<{ type: 'adjust-treasury'; delta: number; fromTreasury: number; toTreasury: number }>
  | Readonly<{ type: 'set-paused'; fromPaused: boolean; toPaused: boolean }>
  | Readonly<{ type: 'record-fiscal-period'; taxRevenue: number; spending: number; balance: number; debtChange: number; fromPublicDebt: number; toPublicDebt: number }>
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
}

export type ProjectionParseResult = { readonly ok: true; readonly value: ProjectionSnapshot } | { readonly ok: false; readonly error: string }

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
  const expected = type === 'advance' ? ['type','unit','amount','fromDate','toDate','fromDayIndex','toDayIndex'] : type === 'adjust-treasury' ? ['type','delta','fromTreasury','toTreasury'] : type === 'set-paused' ? ['type','fromPaused','toPaused'] : type === 'record-fiscal-period' ? ['type','taxRevenue','spending','balance','debtChange','fromPublicDebt','toPublicDebt'] : []
  if (expected.length === 0 || !exact(event, expected)) throw new Error('Event shape is not exact')
  const values = Object.fromEntries(expected.map((key) => [key, data(event, key)])) as Record<string, unknown>
  if (type === 'advance') {
    if ((values.unit !== 'day' && values.unit !== 'month') || typeof values.amount !== 'number' || !Number.isSafeInteger(values.amount) || values.amount <= 0 || !calendarDate(values.fromDate) || !calendarDate(values.toDate) || !finiteInt(values.fromDayIndex) || !finiteInt(values.toDayIndex)) throw new Error('Invalid advance event')
  } else if (type === 'set-paused') {
    if (typeof values.fromPaused !== 'boolean' || typeof values.toPaused !== 'boolean') throw new Error('Invalid pause event')
  } else {
    const numeric = expected.slice(1).every((key) => typeof values[key] === 'number' && Number.isSafeInteger(values[key]))
    if (!numeric) throw new Error('Invalid numeric event')
  }
  return Object.freeze([Object.freeze(values) as ProjectionEvent])
}

export function mapEngineEvent(event: EngineEvent): ProjectionEvent {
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
    if (!plain(input)) throw new Error('Projection shape is not exact')
    const allowedProjectionKeys = ['schemaVersion', 'sequence', 'tick', 'dayIndex', 'stateHash', 'date', 'kpis', 'deltas', 'changedDomains', 'uncertainty', 'provenance', 'metrics', 'events']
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
    const snapshot = { ...(hasMetrics ? { schemaVersion: PROJECTION_SCHEMA_VERSION } : {}), sequence, tick, dayIndex, stateHash, date, kpis: frozenRecord(data(input, 'kpis')), deltas: frozenRecord(data(input, 'deltas')), changedDomains: Object.freeze([...domains]), uncertainty, provenance, ...(metrics === undefined ? {} : { metrics }), ...(events === undefined ? {} : { events }) } as ProjectionSnapshot
    return { ok: true, value: Object.freeze(snapshot) }
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Invalid projection' } }
}

function freezeSnapshot(snapshot: ProjectionSnapshot): ProjectionSnapshot {
  return Object.freeze({
    ...snapshot,
    kpis: Object.freeze({ ...snapshot.kpis }),
    deltas: Object.freeze({ ...snapshot.deltas }),
    changedDomains: Object.freeze([...snapshot.changedDomains]),
    ...(snapshot.metrics === undefined ? {} : { schemaVersion: PROJECTION_SCHEMA_VERSION, metrics: Object.freeze(snapshot.metrics.map((metric) => Object.freeze({ ...metric, validity: Object.freeze({ ...metric.validity }) }))) }),
    ...(snapshot.events === undefined ? {} : { events: Object.freeze(snapshot.events.map((event) => Object.freeze({ ...event }))) }),
  })
}

export function projectKpis(viewModel: EngineViewModel, sequence: number, stateHash: string, previous?: ProjectionSnapshot, event?: EngineEvent): ProjectionSnapshot {
  const kpis = { treasury: viewModel.treasury }
  const deltas = { treasury: viewModel.treasury - (previous?.kpis.treasury ?? viewModel.treasury) }
  const metrics: ProjectionMetric[] = [
    { id: 'finance.treasury', status: 'known', value: viewModel.treasury, unit: 'currency', period: 'as-of', validity: { from: viewModel.date, to: null }, delta: deltas.treasury, provenance: 'engine-core' },
    ...(['finance.public-debt', 'finance.debt-to-gdp', 'economy.gdp', 'economy.inflation'] as const).map((id) => ({ id, status: 'unavailable' as const, unit: id === 'finance.debt-to-gdp' || id === 'economy.inflation' ? 'percent' as const : 'currency' as const, period: 'as-of' as const, validity: { from: viewModel.date, to: null }, provenance: 'not-modeled' as const, unavailableReason: 'not-modeled' as const })),
  ]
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
    uncertainty: 'known',
    provenance: 'simulated',
    metrics,
    ...(event === undefined ? {} : { events: Object.freeze([mapEngineEvent(event)]) }),
  })
}

export function projectCanonicalState(state: CanonicalState, sequence: number, stateHash: string, previous?: ProjectionSnapshot, event?: EngineEvent): ProjectionSnapshot {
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
