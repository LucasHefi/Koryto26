/**
 * Deterministic, render-independent scheduling contracts and execution.
 *
 * Dates are represented as UTC-like ISO calendar strings. The implementation
 * intentionally uses integer Gregorian arithmetic instead of a host clock or
 * local time zone APIs.
 */

export type IsoDate = string
export type CadenceKind =
  | 'instant'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'annual'
  | 'scheduled'

export interface InstantCadence {
  readonly kind: 'instant'
}

export interface DailyCadence {
  readonly kind: 'daily'
}

export interface WeeklyCadence {
  readonly kind: 'weekly'
  /** Weekday using 0 = Sunday through 6 = Saturday. */
  readonly weekday: number
}

export interface MonthlyCadence {
  readonly kind: 'monthly'
  /** Calendar day; values beyond the month's length are capped. */
  readonly day: number
}

export interface QuarterlyCadence {
  readonly kind: 'quarterly'
  /** Month inside a quarter, 1 = first month and 3 = last month. */
  readonly month: number
  /** Calendar day; values beyond the month's length are capped. */
  readonly day: number
}

export interface AnnualCadence {
  readonly kind: 'annual'
  readonly month: number
  /** Calendar day; values beyond the month's length are capped. */
  readonly day: number
}

export interface ScheduledCadence {
  readonly kind: 'scheduled'
  readonly dates: readonly IsoDate[]
}

export type Cadence =
  | InstantCadence
  | DailyCadence
  | WeeklyCadence
  | MonthlyCadence
  | QuarterlyCadence
  | AnnualCadence
  | ScheduledCadence

export interface SchedulerEvent {
  readonly systemId: string
  readonly date: IsoDate
  readonly cadence: CadenceKind
}

export interface SchedulerSystem<Value = number> {
  readonly id: string
  readonly cadence: Cadence
  /** IDs listed here must run before this system on a shared date. */
  readonly after?: readonly string[]
  /** Optional pure state transition for fast-forward/simulation. */
  readonly reduce?: (value: Value, event: SchedulerEvent) => Value
}

export interface DependencyNode {
  readonly id: string
  readonly after?: readonly string[]
}

export interface BatchRequest {
  readonly from: IsoDate
  readonly to: IsoDate
}

export interface FastForwardRequest<Value = number> {
  readonly from: IsoDate
  readonly days: number
  readonly initialValue?: Value
}

export interface SimulationRequest<Value = number> extends FastForwardRequest<Value> {
  /** Accepted as a render input, but never used to determine simulation results. */
  readonly framesPerSecond: number
}

export interface SimulationResult<Value = number> {
  readonly from: IsoDate
  readonly to: IsoDate
  readonly events: readonly SchedulerEvent[]
  readonly value: Value | undefined
}

export interface Scheduler<Value = number> {
  readonly systems: readonly SchedulerSystem<Value>[]
  readonly order: readonly string[]
  readonly batch: (request: BatchRequest) => readonly SchedulerEvent[]
  readonly fastForward: (request: FastForwardRequest<Value>) => SimulationResult<Value>
  readonly simulate: (request: SimulationRequest<Value>) => SimulationResult<Value>
}

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const MIN_YEAR = 1
const MAX_YEAR = 9999
const EPOCH_DAYS = daysFromCivil(1970, 1, 1)

export class DependencyCycleError extends Error {
  readonly cycle: readonly string[]

  constructor(cycle: readonly string[]) {
    super(`Dependency cycle detected: ${cycle.join(' -> ')}`)
    this.name = 'DependencyCycleError'
    this.cycle = [...cycle]
  }
}

/** Returns a deterministic dependency cycle, or null for an acyclic graph. */
export function detectDependencyCycle<Node extends DependencyNode>(
  systems: readonly Node[],
): readonly string[] | null {
  const byId = new Map<string, DependencyNode>()
  const declarationOrder: string[] = []
  for (const system of systems) {
    if (byId.has(system.id)) {
      throw new Error(`Duplicate system id: ${system.id}`)
    }
    byId.set(system.id, system)
    declarationOrder.push(system.id)
  }
  for (const system of systems) {
    for (const dependency of system.after ?? []) {
      if (!byId.has(dependency)) {
        throw new Error(`System ${system.id} has unknown dependency: ${dependency}`)
      }
    }
  }

  const state = new Map<string, 'unvisited' | 'visiting' | 'visited'>()
  const path: string[] = []
  const visit = (id: string): readonly string[] | null => {
    const currentState = state.get(id) ?? 'unvisited'
    if (currentState === 'visited') return null
    if (currentState === 'visiting') {
      const start = path.indexOf(id)
      return [...path.slice(start), id]
    }

    state.set(id, 'visiting')
    path.push(id)
    const system = byId.get(id)
    for (const dependency of system?.after ?? []) {
      const cycle = visit(dependency)
      if (cycle !== null) return cycle
    }
    path.pop()
    state.set(id, 'visited')
    return null
  }

  for (const id of declarationOrder) {
    const cycle = visit(id)
    if (cycle !== null) return cycle
  }
  return null
}

/**
 * Stable Kahn topological sort. When multiple systems are ready, declaration
 * order wins; therefore adding a dependency cannot reorder unrelated ties.
 */
export function orderSystems<Value = unknown>(
  systems: readonly SchedulerSystem<Value>[],
): readonly SchedulerSystem<Value>[] {
  const normalized = validateAndCopySystems(systems)
  const cycle = detectDependencyCycle(normalized)
  if (cycle !== null) throw new DependencyCycleError(cycle)

  const indexById = new Map<string, number>()
  const byId = new Map<string, SchedulerSystem<Value>>()
  const dependents = new Map<string, string[]>()
  const remaining = new Map<string, number>()
  normalized.forEach((system, index) => {
    indexById.set(system.id, index)
    byId.set(system.id, system)
    dependents.set(system.id, [])
    remaining.set(system.id, system.after?.length ?? 0)
  })
  for (const system of normalized) {
    for (const dependency of system.after ?? []) {
      dependents.get(dependency)?.push(system.id)
    }
  }

  const ready = normalized
    .filter((system) => (remaining.get(system.id) ?? 0) === 0)
    .map((system) => system.id)
  const result: SchedulerSystem<Value>[] = []
  while (ready.length > 0) {
    ready.sort((left, right) => (indexById.get(left) ?? 0) - (indexById.get(right) ?? 0))
    const id = ready.shift() as string
    result.push(byId.get(id) as SchedulerSystem<Value>)
    for (const dependent of dependents.get(id) ?? []) {
      const count = (remaining.get(dependent) ?? 1) - 1
      remaining.set(dependent, count)
      if (count === 0) ready.push(dependent)
    }
  }
  return result
}

export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== 'string') return false
  const match = ISO_DATE_PATTERN.exec(value)
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  return year >= MIN_YEAR && year <= MAX_YEAR && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

/** Pure Gregorian date stepping. No host clock or time-zone conversion. */
export function addDays(date: IsoDate, amount: number): IsoDate {
  assertDate(date)
  assertSafeInteger(amount, 'day amount')
  if (!Number.isSafeInteger(amount)) throw new Error('day amount must be a safe integer')
  const parts = parseDate(date)
  const result = civilFromDays(daysFromCivil(parts.year, parts.month, parts.day) + amount)
  return formatDate(result.year, result.month, result.day)
}

/** Returns the next calendar occurrence after date, where applicable. */
export function stepDate(date: IsoDate, cadence: Cadence): IsoDate | null {
  assertDate(date)
  validateCadence(cadence)
  switch (cadence.kind) {
    case 'instant':
      return null
    case 'daily':
      return addDays(date, 1)
    case 'weekly':
      return addDays(date, 7)
    case 'monthly':
      return addCalendarMonths(date, 1, cadence.day)
    case 'quarterly':
      return addCalendarMonths(date, 3, cadence.day)
    case 'annual':
      return addCalendarMonths(date, 12, cadence.day)
    case 'scheduled': {
      const next = cadence.dates.find((candidate) => candidate > date)
      return next ?? null
    }
  }
}

export function createScheduler<Value = number>(
  declaredSystems: readonly SchedulerSystem<Value>[],
): Scheduler<Value> {
  const orderedSystems = orderSystems(declaredSystems)
  const systems = orderedSystems.map(copySystem)
  const rank = new Map(systems.map((system, index) => [system.id, index]))

  const batch = (request: BatchRequest): readonly SchedulerEvent[] => {
    validateBatchRequest(request)
    const events: Array<SchedulerEvent & { readonly order: number }> = []
    for (const system of systems) {
      let date = firstOccurrenceOnOrAfter(system.cadence, request.from)
      while (date !== null && date <= request.to) {
        events.push({
          systemId: system.id,
          date,
          cadence: system.cadence.kind,
          order: rank.get(system.id) as number,
        })
        date = stepDate(date, system.cadence)
      }
    }
    events.sort((left, right) => left.date < right.date ? -1 : left.date > right.date ? 1 : left.order - right.order)
    return events.map(({ systemId, date, cadence }) => ({ systemId, date, cadence }))
  }

  const run = (request: FastForwardRequest<Value>): SimulationResult<Value> => {
    validateFastForwardRequest(request)
    const to = addDays(request.from, request.days)
    const events = batch({ from: request.from, to })
    let value = request.initialValue
    for (const event of events) {
      const system = systems.find((candidate) => candidate.id === event.systemId)
      if (system?.reduce !== undefined) value = system.reduce(value as Value, event)
    }
    return { from: request.from, to, events, value }
  }

  return {
    systems,
    order: systems.map((system) => system.id),
    batch,
    fastForward: run,
    simulate: (request) => {
      if (!Number.isFinite(request.framesPerSecond) || request.framesPerSecond <= 0) {
        throw new Error('framesPerSecond must be a positive finite number')
      }
      // Rendering cadence is deliberately not an input to the deterministic run.
      return run(request)
    },
  }
}

function validateAndCopySystems<Value>(systems: readonly SchedulerSystem<Value>[]): readonly SchedulerSystem<Value>[] {
  const copied = systems.map(copySystem)
  const ids = new Set<string>()
  for (const system of copied) {
    if (system.id.length === 0) throw new Error('System id must not be empty')
    if (ids.has(system.id)) throw new Error(`Duplicate system id: ${system.id}`)
    ids.add(system.id)
    validateCadence(system.cadence)
  }
  detectDependencyCycle(copied)
  for (const system of copied) {
    const dependencies = system.after ?? []
    if (new Set(dependencies).size !== dependencies.length) {
      throw new Error(`System ${system.id} has duplicate dependencies`)
    }
  }
  return copied
}

function copySystem<Value>(system: SchedulerSystem<Value>): SchedulerSystem<Value> {
  if (system.after === undefined) return { ...system }
  return { ...system, after: [...system.after] }
}

function validateCadence(cadence: Cadence): void {
  if (cadence.kind === 'weekly') {
    assertIntegerInRange(cadence.weekday, 0, 6, 'weekday')
  } else if (cadence.kind === 'monthly') {
    assertIntegerInRange(cadence.day, 1, 31, 'monthly day')
  } else if (cadence.kind === 'quarterly') {
    assertIntegerInRange(cadence.month, 1, 3, 'quarterly month')
    assertIntegerInRange(cadence.day, 1, 31, 'quarterly day')
  } else if (cadence.kind === 'annual') {
    assertIntegerInRange(cadence.month, 1, 12, 'annual month')
    assertIntegerInRange(cadence.day, 1, 31, 'annual day')
  } else if (cadence.kind === 'scheduled') {
    let previous: IsoDate | null = null
    for (const date of cadence.dates) {
      assertDate(date)
      if (previous !== null && date <= previous) throw new Error('scheduled dates must be strictly increasing')
      previous = date
    }
  }
}

function firstOccurrenceOnOrAfter(cadence: Cadence, from: IsoDate): IsoDate | null {
  switch (cadence.kind) {
    case 'instant':
      return from
    case 'daily':
      return from
    case 'weekly': {
      const delta = mod(cadence.weekday - weekday(from), 7)
      return addDays(from, delta)
    }
    case 'monthly': {
      const current = parseDate(from)
      let candidate = formatDate(current.year, current.month, cappedDay(current.year, current.month, cadence.day))
      if (candidate < from) candidate = addCalendarMonths(candidate, 1, cadence.day)
      return candidate
    }
    case 'quarterly': {
      const current = parseDate(from)
      const quarterStart = current.month - ((current.month - 1) % 3)
      let candidateMonth = quarterStart + cadence.month - 1
      let candidate = formatDate(current.year, candidateMonth, cappedDay(current.year, candidateMonth, cadence.day))
      if (candidate < from) {
        candidateMonth += 3
        const next = monthIndexToYearMonth(current.year * 12 + candidateMonth - 1)
        candidate = formatDate(next.year, next.month, cappedDay(next.year, next.month, cadence.day))
      }
      return candidate
    }
    case 'annual': {
      const current = parseDate(from)
      let candidate = formatDate(current.year, cadence.month, cappedDay(current.year, cadence.month, cadence.day))
      if (candidate < from) candidate = formatDate(current.year + 1, cadence.month, cappedDay(current.year + 1, cadence.month, cadence.day))
      return candidate
    }
    case 'scheduled':
      return cadence.dates.find((date) => date >= from) ?? null
  }
}

function addCalendarMonths(date: IsoDate, months: number, desiredDay: number): IsoDate {
  const parts = parseDate(date)
  const target = monthIndexToYearMonth(parts.year * 12 + (parts.month - 1) + months)
  return formatDate(target.year, target.month, cappedDay(target.year, target.month, desiredDay))
}

function validateBatchRequest(request: BatchRequest): void {
  assertDate(request.from)
  assertDate(request.to)
  if (request.from > request.to) throw new Error('batch from date must not be after to date')
}

function validateFastForwardRequest<Value>(request: FastForwardRequest<Value>): void {
  assertDate(request.from)
  if (!Number.isSafeInteger(request.days) || request.days < 0) {
    throw new Error('fast-forward days must be a non-negative safe integer')
  }
  addDays(request.from, request.days)
}

function assertDate(date: IsoDate): void {
  if (!isIsoDate(date)) throw new Error(`invalid ISO date: ${date}`)
}

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) throw new Error(`${label} must be a safe integer`)
}

function assertIntegerInRange(value: number, minimum: number, maximum: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${label} must be an integer from ${minimum} to ${maximum}`)
  }
}

function parseDate(date: IsoDate): { readonly year: number; readonly month: number; readonly day: number } {
  const match = ISO_DATE_PATTERN.exec(date)
  if (match === null) throw new Error(`invalid ISO date: ${date}`)
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
}

function formatDate(year: number, month: number, day: number): IsoDate {
  if (year < MIN_YEAR || year > MAX_YEAR) throw new Error('date exceeded the supported four-digit ISO range')
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function monthIndexToYearMonth(index: number): { readonly year: number; readonly month: number } {
  const year = Math.floor(index / 12)
  const month = mod(index, 12) + 1
  return { year, month }
}

function cappedDay(year: number, month: number, day: number): number {
  return Math.min(day, daysInMonth(year, month))
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
}

function weekday(date: IsoDate): number {
  const parts = parseDate(date)
  return mod(daysFromCivil(parts.year, parts.month, parts.day) - EPOCH_DAYS + 4, 7)
}

function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor
}

// Howard Hinnant's proleptic Gregorian civil-date algorithms, kept integer-only.
function daysFromCivil(year: number, month: number, day: number): number {
  const adjustedYear = year - (month <= 2 ? 1 : 0)
  const era = Math.floor(adjustedYear / 400)
  const yearOfEra = adjustedYear - era * 400
  const monthPrime = month + (month > 2 ? -3 : 9)
  const dayOfYear = Math.floor((153 * monthPrime + 2) / 5) + day - 1
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear
  return era * 146097 + dayOfEra - 719468
}

function civilFromDays(days: number): { readonly year: number; readonly month: number; readonly day: number } {
  let shifted = days + 719468
  const era = Math.floor(shifted / 146097)
  const dayOfEra = shifted - era * 146097
  const yearOfEra = Math.floor((dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365)
  let year = yearOfEra + era * 400
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100))
  const monthPrime = Math.floor((5 * dayOfYear + 2) / 153)
  const day = dayOfYear - Math.floor((153 * monthPrime + 2) / 5) + 1
  const month = monthPrime + (monthPrime < 10 ? 3 : -9)
  year += month <= 2 ? 1 : 0
  return { year, month, day }
}
