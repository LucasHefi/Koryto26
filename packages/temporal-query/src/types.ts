export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue }

/** ISO calendar date in UTC-independent YYYY-MM-DD form. */
export type DateOnly = string

/**
 * A local temporal fact contract. This package intentionally does not import
 * the historical-data package; adapters can map their source records here.
 */
export interface TemporalFact {
  readonly factId: string
  readonly subjectId: string
  readonly predicate: string
  readonly value: JsonValue
  readonly validFrom: DateOnly
  /** Exclusive upper boundary. Omitted means the interval is open-ended. */
  readonly validTo?: DateOnly
  readonly observedAt: DateOnly
}

/** Immutable point-in-time result. `facts` contains only facts current and known at `asOf`. */
export interface HistoricalSnapshot {
  readonly asOf: DateOnly
  readonly facts: readonly TemporalFact[]
}
