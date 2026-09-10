// This transport guard deliberately has no engine dependency. Domain enums and
// rule/scenario combinations are validated by the expanded engine normalizer.
export const EXPANDED_DTO_BUDGET = Object.freeze({
  maxUtf8Bytes: 1024, maxDepth: 6, maxNodes: 128, maxTotalKeys: 32,
  maxObjectKeys: 12, maxArrayItems: 16, maxStringUnits: 64,
})

export const EXPANDED_TRANSPORT_BUDGET = Object.freeze({
  maxUtf8Bytes: 4096, maxDepth: 10, maxNodes: 160, maxTotalKeys: 48,
  maxObjectKeys: 12, maxArrayItems: 16, maxStringUnits: 256,
})

type Budget = { readonly [Key in keyof typeof EXPANDED_DTO_BUDGET]: number }
type RecordData = Record<string, unknown>
type Preflight =
  | { readonly status: 'other' }
  | { readonly status: 'invalid' }
  | { readonly status: 'valid'; readonly value: RecordData }

const cloneExternal = (globalThis as { structuredClone?: (input: unknown) => unknown }).structuredClone
const invalid: Preflight = Object.freeze({ status: 'invalid' })
const other: Preflight = Object.freeze({ status: 'other' })
const commandKeys = ['schemaVersion', 'kind', 'commandId', 'idempotencyKey', 'issuedAt', 'expectedSequence', 'type', 'payload'] as const
const requestKeys = ['protocolVersion', 'kind', 'requestId', 'sequence', 'command'] as const

function dataField(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object') return undefined
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (descriptor === undefined) return undefined
  if (!('value' in descriptor)) throw new TypeError('Unsafe expanded field.')
  return descriptor.value
}

function exactRecord(value: unknown, allowed: readonly string[]): RecordData | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== null && prototype !== Object.prototype) return undefined
  const keys = Reflect.ownKeys(value)
  if (keys.length !== allowed.length || keys.some((key) => typeof key !== 'string' || !allowed.includes(key))) return undefined
  const result = Object.create(null) as RecordData
  for (const key of allowed) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !('value' in descriptor) || !descriptor.enumerable) return undefined
    // Null-prototype copies cannot invoke a prototype setter (including __proto__).
    result[key] = descriptor.value
  }
  return result
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** Exact JSON UTF-8 size, including escapes, measured before stringify or clone. */
function withinBudget(value: unknown, budget: Budget): boolean {
  let bytes = 0
  let nodes = 0
  let totalKeys = 0
  const ancestors = new Set<object>()
  const addBytes = (count: number): boolean => (bytes += count) <= budget.maxUtf8Bytes
  function stringSize(text: string): boolean {
    if (text.length > budget.maxStringUnits || !addBytes(2)) return false
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index)
      let count: number
      if (code === 34 || code === 92 || code === 8 || code === 9 || code === 10 || code === 12 || code === 13) count = 2
      else if (code < 32) count = 6
      else if (code < 128) count = 1
      else if (code < 2048) count = 2
      else if (code >= 0xd800 && code <= 0xdbff) {
        const next = text.charCodeAt(index + 1)
        if (next >= 0xdc00 && next <= 0xdfff) { count = 4; index += 1 }
        else count = 6 // JSON.stringify escapes lone surrogates.
      } else count = code >= 0xdc00 && code <= 0xdfff ? 6 : 3
      if (!addBytes(count)) return false
    }
    return true
  }
  function visit(input: unknown, depth: number): boolean {
    if (depth > budget.maxDepth || ++nodes > budget.maxNodes) return false
    if (input === null) return addBytes(4)
    if (typeof input === 'boolean') return addBytes(input ? 4 : 5)
    if (typeof input === 'string') return stringSize(input)
    if (typeof input === 'number') return Number.isSafeInteger(input) && addBytes(String(input).length)
    if (typeof input !== 'object' || ancestors.has(input)) return false
    ancestors.add(input)
    const keys = Reflect.ownKeys(input)
    if (Array.isArray(input)) {
      if (Object.getPrototypeOf(input) !== Array.prototype) return false
      const length = Object.getOwnPropertyDescriptor(input, 'length')
      if (length === undefined || !('value' in length) || !Number.isSafeInteger(length.value)
        || length.value < 0 || length.value > budget.maxArrayItems || keys.length !== length.value + 1) return false
      if (!addBytes(2 + Math.max(0, length.value - 1))) return false
      for (let index = 0; index < length.value; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(input, String(index))
        if (descriptor === undefined || !('value' in descriptor) || !descriptor.enumerable || !visit(descriptor.value, depth + 1)) return false
      }
    } else {
      const prototype = Object.getPrototypeOf(input)
      if ((prototype !== null && prototype !== Object.prototype) || keys.length > budget.maxObjectKeys) return false
      totalKeys += keys.length
      if (totalKeys > budget.maxTotalKeys || !addBytes(2 + Math.max(0, keys.length - 1))) return false
      for (const key of keys) {
        if (typeof key !== 'string' || !stringSize(key) || !addBytes(1)) return false
        const descriptor = Object.getOwnPropertyDescriptor(input, key)
        if (descriptor === undefined || !('value' in descriptor) || !descriptor.enumerable || !visit(descriptor.value, depth + 1)) return false
      }
    }
    ancestors.delete(input)
    return true
  }
  return visit(value, 0)
}

function commandShape(input: unknown): RecordData | undefined {
  const command = exactRecord(input, commandKeys)
  if (command === undefined || command.schemaVersion !== 1 || command.kind !== 'EngineCommand'
    || command.type !== 'expanded-action' || !nonEmptyString(command.commandId)
    || !nonEmptyString(command.idempotencyKey) || !nonEmptyString(command.issuedAt)
    || !Number.isSafeInteger(command.expectedSequence) || (command.expectedSequence as number) < 0) return undefined
  const payload = exactRecord(command.payload, ['schemaVersion', 'rulesId', 'action'])
  if (payload === undefined || payload.schemaVersion !== 1 || !nonEmptyString(payload.rulesId)) return undefined
  const kind = dataField(payload.action, 'kind')
  const action = kind === 'start'
    ? exactRecord(payload.action, ['kind', 'mode', 'scenarioId'])
    : kind === 'choose' ? exactRecord(payload.action, ['kind', 'intent', 'choice']) : undefined
  if (action === undefined) return undefined
  if (kind === 'start' ? !nonEmptyString(action.mode) || !nonEmptyString(action.scenarioId)
    : !nonEmptyString(action.intent) || !nonEmptyString(action.choice)) return undefined
  const normalizedPayload = { schemaVersion: 1, rulesId: payload.rulesId, action }
  // The DTO includes type even though the wire payload does not.
  const dto = { type: 'expanded-action', ...normalizedPayload }
  if (!withinBudget(dto, EXPANDED_DTO_BUDGET)) return undefined
  return { ...command, payload: normalizedPayload }
}

function cloneable(input: unknown): boolean {
  // Standard reflection cannot identify transparent Proxies. Native cloning is
  // attempted only after bounded data inspection and rejects them at any depth.
  // Arbitrary same-origin Proxy traps may themselves execute code during that
  // inspection; this is not a sandbox for hostile same-origin JavaScript.
  if (typeof cloneExternal !== 'function') return false
  cloneExternal(input)
  return true
}

/** 'other' leaves every original command type on its existing parser branch. */
export function preflightExpandedCommand(input: unknown): Preflight {
  try {
    if (dataField(input, 'type') !== 'expanded-action') return other
    const command = commandShape(input)
    if (command === undefined || !withinBudget(command, EXPANDED_TRANSPORT_BUDGET) || !cloneable(input)) return invalid
    return { status: 'valid', value: command }
  } catch { return invalid }
}

/** Called before the request's general recursive shape check or native clone. */
export function preflightExpandedRequest(input: unknown): Preflight {
  try {
    const rawCommand = dataField(input, 'command')
    if (dataField(rawCommand, 'type') !== 'expanded-action') return other
    const request = exactRecord(input, requestKeys)
    if (request === undefined || !Number.isSafeInteger(request.protocolVersion)
      || !nonEmptyString(request.kind) || !nonEmptyString(request.requestId)
      || !Number.isSafeInteger(request.sequence) || (request.sequence as number) <= 0) return invalid
    const command = commandShape(rawCommand)
    if (command === undefined) return invalid
    const normalized = { ...request, command }
    if (!withinBudget(normalized, EXPANDED_TRANSPORT_BUDGET) || !cloneable(input)) return invalid
    return { status: 'valid', value: normalized }
  } catch { return invalid }
}
