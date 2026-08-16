import type { CanonicalState, EngineViewModel } from '../../engine-core/src/index.ts'

export type ProjectionStatus = 'known' | 'uncertain' | 'unavailable'
export type ProjectionProvenance = 'simulated' | 'derived'
export type ProjectionKpis = Readonly<Record<string, number>>

export interface ProjectionSnapshot {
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
function finiteInt(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 }
function frozenRecord(value: unknown): Record<string, number> {
  if (!plain(value)) throw new Error('Expected KPI object')
  if (!Reflect.ownKeys(value).every((key) => typeof key === 'string')) throw new Error('Symbol KPI key')
  const output: Record<string, number> = {}
  for (const key of Object.keys(value)) { const item = data(value, key); if (typeof item !== 'number' || !Number.isFinite(item)) throw new Error('Invalid KPI') ; output[key] = item }
  return Object.freeze(output)
}

export function parseProjectionSnapshot(input: unknown): ProjectionParseResult {
  try {
    if (!plain(input) || !exact(input, ['sequence', 'tick', 'dayIndex', 'stateHash', 'date', 'kpis', 'deltas', 'changedDomains', 'uncertainty', 'provenance'])) throw new Error('Projection shape is not exact')
    const sequence = data(input, 'sequence'); const tick = data(input, 'tick'); const dayIndex = data(input, 'dayIndex')
    const stateHash = data(input, 'stateHash'); const date = data(input, 'date'); const uncertainty = data(input, 'uncertainty'); const provenance = data(input, 'provenance')
    const domains = data(input, 'changedDomains')
    const validDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && (() => {
      const parsed = new Date(`${date}T00:00:00.000Z`)
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    })()
    const validDomains = Array.isArray(domains) && (() => {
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
    const snapshot = { sequence, tick, dayIndex, stateHash, date, kpis: frozenRecord(data(input, 'kpis')), deltas: frozenRecord(data(input, 'deltas')), changedDomains: Object.freeze([...domains]), uncertainty, provenance } as ProjectionSnapshot
    return { ok: true, value: Object.freeze(snapshot) }
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Invalid projection' } }
}

function freezeSnapshot(snapshot: ProjectionSnapshot): ProjectionSnapshot {
  return Object.freeze({
    ...snapshot,
    kpis: Object.freeze({ ...snapshot.kpis }),
    deltas: Object.freeze({ ...snapshot.deltas }),
    changedDomains: Object.freeze([...snapshot.changedDomains]),
  })
}

export function projectKpis(viewModel: EngineViewModel, sequence: number, stateHash: string, previous?: ProjectionSnapshot): ProjectionSnapshot {
  const kpis = { treasury: viewModel.treasury }
  const deltas = { treasury: viewModel.treasury - (previous?.kpis.treasury ?? viewModel.treasury) }
  return freezeSnapshot({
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
  })
}

export function projectCanonicalState(state: CanonicalState, sequence: number, stateHash: string, previous?: ProjectionSnapshot): ProjectionSnapshot {
  return projectKpis({ date: state.date, dayIndex: state.dayIndex, month: Number(state.date.slice(5, 7)), year: Number(state.date.slice(0, 4)), paused: state.paused, treasury: state.treasury }, sequence, stateHash, previous)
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
