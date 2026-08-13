import type { HistoricalSnapshot, JsonValue, TemporalFact } from './types.ts'
import { TemporalQueryValidationError, validDateOnly, validateJsonValue } from './validation.ts'

interface IndexedFact {
  readonly fact: TemporalFact
  readonly inputIndex: number
}

type RecordLike = Record<string, unknown>

function isRecord(value: unknown): value is RecordLike {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function requiredText(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TemporalQueryValidationError('INVALID_FACT', 'Expected a non-empty string.', path)
  }
  return value
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function compareOptionalDate(left: string | undefined, right: string | undefined): number {
  if (left === undefined && right === undefined) return 0
  if (left === undefined) return 1
  if (right === undefined) return -1
  return compareText(left, right)
}

function normalizeFact(value: unknown, path: string): TemporalFact {
  if (!isRecord(value)) {
    throw new TemporalQueryValidationError('INVALID_FACT', 'TemporalFact must be a plain object.', path)
  }
  const allowed = ['factId', 'subjectId', 'predicate', 'value', 'validFrom', 'validTo', 'observedAt']
  for (const key of Object.keys(value)) {
    if (allowed.indexOf(key) === -1) {
      throw new TemporalQueryValidationError('INVALID_FACT', `Unknown field ${key}.`, `${path}.${key}`)
    }
  }

  const factId = requiredText(value.factId, `${path}.factId`)
  const subjectId = requiredText(value.subjectId, `${path}.subjectId`)
  const predicate = requiredText(value.predicate, `${path}.predicate`)
  const validFrom = validDateOnly(value.validFrom, `${path}.validFrom`)
  const validTo = value.validTo === undefined ? undefined : validDateOnly(value.validTo, `${path}.validTo`)
  if (validTo !== undefined && validTo <= validFrom) {
    throw new TemporalQueryValidationError('INVALID_INTERVAL', 'validTo is exclusive and must be after validFrom.', path)
  }
  const observedAt = validDateOnly(value.observedAt, `${path}.observedAt`)
  const jsonValue = validateJsonValue(value.value, `${path}.value`)
  const normalized: TemporalFact = {
    factId,
    subjectId,
    predicate,
    value: jsonValue,
    validFrom,
    observedAt,
  }
  return validTo === undefined ? normalized : { ...normalized, validTo }
}

function logicalFactKey(fact: TemporalFact): string {
  return JSON.stringify([
    fact.subjectId,
    fact.predicate,
    fact.validFrom,
    fact.validTo ?? null,
    fact.observedAt,
    canonicalStringify(fact.value),
  ])
}

function sortFacts(left: TemporalFact, right: TemporalFact): number {
  return compareText(left.subjectId, right.subjectId)
    || compareText(left.predicate, right.predicate)
    || compareText(left.validFrom, right.validFrom)
    || compareOptionalDate(left.validTo, right.validTo)
    || compareText(left.observedAt, right.observedAt)
    || compareText(left.factId, right.factId)
    || compareText(canonicalStringify(left.value), canonicalStringify(right.value))
}

function groupKey(fact: TemporalFact): string {
  return `${fact.subjectId}\u0000${fact.predicate}`
}

function validateNoOverlaps(facts: readonly IndexedFact[]): void {
  const groups = new Map<string, IndexedFact[]>()
  for (const indexed of facts) {
    const key = groupKey(indexed.fact)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [indexed])
    else group.push(indexed)
  }

  for (const group of groups.values()) {
    group.sort((left, right) => {
      return compareText(left.fact.validFrom, right.fact.validFrom)
        || compareOptionalDate(left.fact.validTo, right.fact.validTo)
        || compareText(left.fact.factId, right.fact.factId)
    })
    for (let index = 1; index < group.length; index += 1) {
      const previous = group[index - 1]!.fact
      const current = group[index]!
      if (previous.validTo === undefined || current.fact.validFrom < previous.validTo) {
        throw new TemporalQueryValidationError(
          'OVERLAPPING_FACTS',
          `Facts for ${current.fact.subjectId}/${current.fact.predicate} overlap.`,
          `$.facts[${current.inputIndex}]`,
        )
      }
    }
  }
}

/**
 * Select facts current at `asOf`: validFrom is inclusive, validTo is exclusive,
 * and a fact is visible only when observedAt <= asOf. Results are deterministic.
 */
export function queryTemporalFacts(
  facts: readonly TemporalFact[],
  asOf: string,
): readonly TemporalFact[] {
  const queryDate = validDateOnly(asOf, '$.asOf')
  if (!Array.isArray(facts)) {
    throw new TemporalQueryValidationError('INVALID_FACT', 'facts must be an array.', '$.facts')
  }

  const normalized: IndexedFact[] = facts.map((value, index) => ({
    fact: normalizeFact(value, `$.facts[${index}]`),
    inputIndex: index,
  }))
  const factIds = new Set<string>()
  const logicalFacts = new Set<string>()
  for (const indexed of normalized) {
    if (factIds.has(indexed.fact.factId)) {
      throw new TemporalQueryValidationError('DUPLICATE_FACT', `Duplicate factId ${indexed.fact.factId}.`, `$.facts[${indexed.inputIndex}].factId`)
    }
    factIds.add(indexed.fact.factId)
    const key = logicalFactKey(indexed.fact)
    if (logicalFacts.has(key)) {
      throw new TemporalQueryValidationError('DUPLICATE_FACT', 'Duplicate logical temporal fact.', `$.facts[${indexed.inputIndex}]`)
    }
    logicalFacts.add(key)
  }

  const visible = normalized.filter(({ fact }) => {
    const current = fact.validFrom <= queryDate && (fact.validTo === undefined || queryDate < fact.validTo)
    return current && fact.observedAt <= queryDate
  })
  validateNoOverlaps(visible)
  return visible.map(({ fact }) => fact).sort(sortFacts)
}

/** Create the immutable point-in-time result for a temporal fact collection. */
export function createHistoricalSnapshot(
  facts: readonly TemporalFact[],
  asOf: string,
): HistoricalSnapshot {
  const normalizedAsOf = validDateOnly(asOf, '$.asOf')
  const selected = queryTemporalFacts(facts, normalizedAsOf)
  return Object.freeze({
    asOf: normalizedAsOf,
    facts: Object.freeze(selected.map((fact) => freezeFact(fact))),
  })
}

function freezeFact(fact: TemporalFact): TemporalFact {
  return Object.freeze({ ...fact, value: freezeJsonValue(fact.value) })
}

function freezeJsonValue(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return Object.freeze(value.map((item) => freezeJsonValue(item)))
  if (value !== null && typeof value === 'object') {
    const record = value as { readonly [key: string]: JsonValue }
    const result: Record<string, JsonValue> = {}
    for (const key of Object.keys(record)) result[key] = freezeJsonValue(record[key]!)
    return Object.freeze(result)
  }
  return value
}

/**
 * Produce the exact deterministic JSON input used by a snapshot hash adapter.
 * Object keys are lexical; array order is the query's deterministic fact order.
 */
export function historicalSnapshotHashInput(snapshot: HistoricalSnapshot): string {
  return canonicalStringify(snapshot)
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
    const encoded = JSON.stringify(value)
    if (encoded === undefined) throw new TypeError('Cannot serialize value as JSON.')
    return encoded
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalStringify(item)).join(',')}]`
  if (typeof value !== 'object') throw new TypeError('Cannot serialize non-JSON value.')
  const keys = Object.keys(value).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalStringify((value as { readonly [key: string]: unknown })[key])}`).join(',')}}`
}
