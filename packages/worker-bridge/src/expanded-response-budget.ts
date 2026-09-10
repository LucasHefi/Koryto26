/** Resource guard for expanded public responses; this module has no engine dependency. */
export const EXPANDED_RESPONSE_LIMITS = Object.freeze({
  maxUtf8Bytes: 524288, maxDepth: 20, maxNodes: 16000, maxTotalKeys: 10000,
  maxObjectKeys: 64, maxArrayItems: 120, maxStringUnits: 2500, maxAggregateStringUnits: 120000,
})
/** The nested v3 model has its own budget, separate from its transport wrapper. */
export const EXPANDED_PUBLIC_MODEL_LIMITS = Object.freeze({
  maxUtf8Bytes: 262144, maxDepth: 16, maxNodes: 12000, maxTotalKeys: 8000,
  maxObjectKeys: 64, maxArrayItems: 120, maxStringUnits: 2500, maxAggregateStringUnits: 100000,
})
type ResourceLimits = { readonly [K in keyof typeof EXPANDED_RESPONSE_LIMITS]: number }

type RecordData = Record<string, unknown>
export type ExpandedResponsePreflight =
  | { readonly status: 'other' }
  | { readonly status: 'invalid' }
  | { readonly status: 'valid'; readonly value: RecordData }
const other: ExpandedResponsePreflight = Object.freeze({ status: 'other' })
const invalid: ExpandedResponsePreflight = Object.freeze({ status: 'invalid' })
const nativeClone = (globalThis as { structuredClone?: (input: unknown) => unknown }).structuredClone

function descriptor(value: unknown, key: string): PropertyDescriptor | undefined {
  return value !== null && typeof value === 'object' ? Object.getOwnPropertyDescriptor(value, key) : undefined
}
function ownValue(value: unknown, key: string): unknown {
  const field = descriptor(value, key)
  if (field === undefined) return undefined
  if (!('value' in field)) throw new Error('Accessor field')
  return field.value
}
function isExpandedProjection(value: unknown): boolean {
  if (descriptor(value, 'expanded') !== undefined) return true
  const events = ownValue(value, 'events')
  const first = ownValue(events, '0')
  return ownValue(first, 'type') === 'expanded-command'
}

function boundedCopy(input: unknown, limits: ResourceLimits = EXPANDED_RESPONSE_LIMITS): RecordData {
  let bytes = 0, nodes = 0, keys = 0, textUnits = 0
  const ancestors = new Set<object>()
  function addBytes(amount: number): void {
    bytes += amount
    if (bytes > limits.maxUtf8Bytes) throw new Error('Expanded response byte budget')
  }
  function string(value: string): void {
    textUnits += value.length
    if (value.length > limits.maxStringUnits || textUnits > limits.maxAggregateStringUnits) throw new Error('Expanded response string budget')
    addBytes(2)
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index)
      if (code === 34 || code === 92 || code === 8 || code === 9 || code === 10 || code === 12 || code === 13) addBytes(2)
      else if (code < 32) addBytes(6)
      else if (code < 128) addBytes(1)
      else if (code < 2048) addBytes(2)
      else if (code >= 0xd800 && code <= 0xdbff) {
        const next = value.charCodeAt(index + 1)
        if (next >= 0xdc00 && next <= 0xdfff) { addBytes(4); index += 1 }
        else addBytes(6)
      } else addBytes(code >= 0xdc00 && code <= 0xdfff ? 6 : 3)
    }
  }
  function visit(value: unknown, depth: number): unknown {
    if (++nodes > limits.maxNodes || depth > limits.maxDepth) throw new Error('Expanded response structural budget')
    if (value === null) { addBytes(4); return null }
    if (typeof value === 'boolean') { addBytes(value ? 4 : 5); return value }
    if (typeof value === 'string') { string(value); return value }
    if (typeof value === 'number' && Number.isSafeInteger(value)) { addBytes(String(value).length); return value }
    if (value === null || typeof value !== 'object' || ancestors.has(value)) throw new Error('Invalid expanded response value')
    const array = Array.isArray(value), prototype = Object.getPrototypeOf(value)
    if (array ? prototype !== Array.prototype : prototype !== null && prototype !== Object.prototype) throw new Error('Invalid expanded response prototype')
    const length = array ? ownValue(value, 'length') : undefined
    if (array && (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > limits.maxArrayItems)) throw new Error('Expanded response array budget')
    const fields = Reflect.ownKeys(value)
    if (fields.some((key) => typeof key !== 'string') || (array ? fields.length !== (length as number) + 1 : fields.length > limits.maxObjectKeys)) throw new Error('Expanded response key budget')
    ancestors.add(value)
    let result: unknown
    if (array) {
      const size = length as number
      addBytes(2 + Math.max(0, size - 1))
      const items: unknown[] = []
      for (let index = 0; index < size; index += 1) {
        const field = descriptor(value, String(index))
        if (field === undefined || !('value' in field) || !field.enumerable) throw new Error('Unsafe expanded response array slot')
        items.push(visit(field.value, depth + 1))
      }
      result = items
    } else {
      keys += fields.length
      if (keys > limits.maxTotalKeys) throw new Error('Expanded response total key budget')
      addBytes(2 + Math.max(0, fields.length - 1))
      const record = Object.create(null) as RecordData
      for (const key of fields as string[]) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new Error('Unsafe expanded response key')
        string(key); addBytes(1)
        const field = descriptor(value, key)
        if (field === undefined || !('value' in field) || !field.enumerable) throw new Error('Unsafe expanded response property')
        record[key] = visit(field.value, depth + 1)
      }
      result = record
    }
    ancestors.delete(value)
    return result
  }
  const copy = visit(input, 0)
  if (copy === null || typeof copy !== 'object' || Array.isArray(copy)) throw new Error('Expected expanded response record')
  if (typeof nativeClone !== 'function') throw new Error('Structured clone unavailable')
  // Reject transparent Proxies only after bounded descriptor inspection; arbitrary
  // same-origin Proxy traps are not made harmless by this transport boundary.
  nativeClone(input)
  return copy as RecordData
}

function checkNestedPublicModel(projection: unknown): void {
  if (descriptor(projection, 'expanded') !== undefined) {
    // Enforce the smaller nested budget before any whole-wrapper copy/clone.
    // Engine-free transport validation still leaves domain schemas to the app.
    boundedCopy(ownValue(projection, 'expanded'), EXPANDED_PUBLIC_MODEL_LIMITS)
  }
}

/** Direct application projection parsing must precede any general shape traversal. */
export function preflightExpandedProjection(input: unknown): ExpandedResponsePreflight {
  try {
    if (!isExpandedProjection(input)) return other
    checkNestedPublicModel(input)
    return { status: 'valid', value: boundedCopy(input) }
  } catch { return invalid }
}

/** Envelope preflight runs before the legacy bridge JSON validator and clone. */
export function preflightExpandedResponse(input: unknown): ExpandedResponsePreflight {
  try {
    const projection = ownValue(input, 'projection')
    if (!isExpandedProjection(projection)) return other
    checkNestedPublicModel(projection)
    return { status: 'valid', value: boundedCopy(input) }
  } catch { return invalid }
}
