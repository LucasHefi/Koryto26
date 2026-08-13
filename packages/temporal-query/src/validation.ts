import type { DateOnly, JsonValue } from './types.ts'

export type TemporalQueryValidationCode =
  | 'INVALID_DATE'
  | 'INVALID_FACT'
  | 'INVALID_INTERVAL'
  | 'INVALID_VALUE'
  | 'DUPLICATE_FACT'
  | 'OVERLAPPING_FACTS'

export class TemporalQueryValidationError extends Error {
  override readonly name = 'TemporalQueryValidationError'
  readonly code: TemporalQueryValidationCode
  readonly path: string

  constructor(code: TemporalQueryValidationCode, message: string, path: string) {
    super(`${message} (${path})`)
    this.code = code
    this.path = path
  }
}

export function validDateOnly(value: unknown, path: string): DateOnly {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TemporalQueryValidationError('INVALID_DATE', 'Expected an ISO calendar date (YYYY-MM-DD).', path)
  }
  const [yearText, monthText, dayText] = value.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  if (daysInMonth === undefined || day < 1 || day > daysInMonth) {
    throw new TemporalQueryValidationError('INVALID_DATE', 'Invalid calendar date.', path)
  }
  return value
}

function isFiniteNumber(value: number): boolean {
  return value === value && value !== Infinity && value !== -Infinity
}

export function validateJsonValue(value: unknown, path: string, ancestors: readonly object[] = []): JsonValue {
  if (value === null) return null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (isFiniteNumber(value)) return value
    throw new TemporalQueryValidationError('INVALID_VALUE', 'JSON numbers must be finite.', path)
  }
  if (typeof value !== 'object' || ancestors.indexOf(value) !== -1) {
    throw new TemporalQueryValidationError('INVALID_VALUE', 'Value must be JSON-safe.', path)
  }
  const nextAncestors = [...ancestors, value]
  if (Array.isArray(value)) {
    const result: JsonValue[] = []
    for (let index = 0; index < value.length; index += 1) {
      result.push(validateJsonValue(value[index], `${path}[${index}]`, nextAncestors))
    }
    return result
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TemporalQueryValidationError('INVALID_VALUE', 'Only plain objects and arrays are supported.', path)
  }
  const result: Record<string, JsonValue> = {}
  for (const key of Object.keys(value)) {
    result[key] = validateJsonValue((value as Record<string, unknown>)[key], `${path}.${key}`, nextAncestors)
  }
  return result
}
