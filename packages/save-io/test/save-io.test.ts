import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CURRENT_SAVE_VERSION,
  MigrationRegistry,
  SaveFormatError,
  SAVE_RESOURCE_LIMITS,
  RESOURCE_LIMIT_MESSAGE,
  canonicalJson,
  decodeSave,
  encodeSave,
  normalizeJsonValue,
  sha256Hex,
  type SaveDocument,
} from '../src/index.ts'

const state = {
  schemaVersion: 1,
  kind: 'GameState',
  date: '2025-01-31',
  treasury: 125,
  flags: { paused: false },
} as const

function makeDocument(overrides: Partial<SaveDocument> = {}): SaveDocument {
  return {
    format: 'koryto-save',
    formatVersion: CURRENT_SAVE_VERSION,
    payload: state,
    ...overrides,
  }
}

test('encodes and decodes a save document without executing payload contents', () => {
  const bytes = encodeSave(makeDocument())
  const decoded = decodeSave(bytes)

  assert.equal(decoded.format, makeDocument().format)
  assert.equal(decoded.formatVersion, makeDocument().formatVersion)
  assert.deepEqual(decoded.payload, makeDocument().payload)
  assert.equal(decoded.checksum.algorithm, 'sha-256')
  assert.equal(decoded.checksum.value.length, 64)
  assert.equal(bytes instanceof Uint8Array, true)
})

test('rejects a tampered payload checksum', () => {
  const bytes = encodeSave(makeDocument())
  const tampered = Uint8Array.from(bytes)
  const payloadMarker = new TextEncoder().encode('"treasury":125')
  const markerIndex = findBytes(tampered, payloadMarker)
  assert.notEqual(markerIndex, -1)
  tampered[markerIndex + payloadMarker.length - 2] = '6'.charCodeAt(0)

  assert.throws(
    () => decodeSave(tampered),
    (error: unknown) => error instanceof SaveFormatError && error.code === 'CHECKSUM_MISMATCH',
  )
})

test('refuses an unsupported save format version', () => {
  const bytes = encodeSave(makeDocument({ formatVersion: CURRENT_SAVE_VERSION }))
  const text = new TextDecoder().decode(bytes).replace('"formatVersion":1', '"formatVersion":99')
  const unsupported = new TextEncoder().encode(text)

  assert.throws(
    () => decodeSave(unsupported),
    (error: unknown) => error instanceof SaveFormatError && error.code === 'UNSUPPORTED_VERSION',
  )
})

test('migration creates a backup before replacing the loaded document', () => {
  const registry = new MigrationRegistry()
  registry.register({
    fromVersion: 1,
    toVersion: 2,
    migrate(document) {
      return {
        ...document,
        formatVersion: 2,
        payload: { ...document.payload, migrated: true },
      }
    },
  })

  const calls: string[] = []
  const result = registry.migrate(makeDocument(), 2, {
    createBackup(document) {
      calls.push(`backup:${document.formatVersion}`)
      return 'backup-001'
    },
    replace(document) {
      calls.push(`replace:${document.formatVersion}`)
    },
  })

  assert.deepEqual(calls, ['backup:1', 'replace:2'])
  assert.equal(result.backupId, 'backup-001')
  assert.equal(result.document.formatVersion, 2)
  assert.equal(result.document.payload.migrated, true)
})

test('refuses migration when no safe forward path exists', () => {
  const registry = new MigrationRegistry()
  registry.register({
    fromVersion: 1,
    toVersion: 2,
    migrate(document) {
      return { ...document, formatVersion: 2 }
    },
  })

  assert.throws(
    () => registry.migrate(makeDocument(), 4, {
      createBackup: () => 'unused',
      replace: () => undefined,
    }),
    (error: unknown) => error instanceof SaveFormatError && error.code === 'NO_SAFE_MIGRATION',
  )
})

test('produces deterministic bytes for equivalent object key order', () => {
  const first = encodeSave(makeDocument({ payload: { ...state, flags: { paused: false }, treasury: 125 } }))
  const second = encodeSave(makeDocument({ payload: { flags: { paused: false }, treasury: 125, date: '2025-01-31', kind: 'GameState', schemaVersion: 1 } }))

  assert.deepEqual(first, second)
  assert.equal(sha256Hex(first), sha256Hex(second))
})

test('rejects encoded and decoded budgets before JSON parsing', () => {
  assert.throws(() => decodeSave(new Uint8Array(SAVE_RESOURCE_LIMITS.encodedBytes + 1)), (error: unknown) =>
    error instanceof SaveFormatError && error.code === 'RESOURCE_LIMIT_EXCEEDED' && error.path === undefined)
  const originalParse = JSON.parse
  let parsed = false
  JSON.parse = (() => { parsed = true; throw new Error('must not parse') }) as typeof JSON.parse
  try {
    const text = ' '.repeat(SAVE_RESOURCE_LIMITS.decodedTextUnits + 1)
    assert.throws(() => decodeSave(new TextEncoder().encode(text)), (error: unknown) => error instanceof SaveFormatError && error.code === 'RESOURCE_LIMIT_EXCEEDED')
    assert.equal(parsed, false)
  } finally {
    JSON.parse = originalParse
  }
})

test('rejects hostile depth and accessors with bounded stable errors', () => {
  let nested: unknown = { value: true }
  for (let index = 0; index < 10_000; index += 1) nested = { next: nested }
  assert.throws(() => encodeSave(makeDocument({ payload: nested as never })), (error: unknown) => error instanceof SaveFormatError && error.code === 'RESOURCE_LIMIT_EXCEEDED' && error.path === undefined)
  let reads = 0
  const hostile = Object.defineProperty({}, 'payload', { enumerable: true, get: () => { reads += 1; throw new Error('getter') } })
  assert.throws(() => encodeSave(hostile as SaveDocument), (error: unknown) => error instanceof SaveFormatError)
  assert.equal(reads, 0)
})

test('canonicalJson validates proxy input before canonical serialization', () => {
  const target = { safe: true }
  let getterCalls = 0
  const proxy = new Proxy(target, {
    get() {
      getterCalls += 1
      throw new Error('get:safe')
    },
  })
  assert.throws(() => canonicalJson(proxy), (error: unknown) =>
    error instanceof SaveFormatError && error.code === 'INVALID_PAYLOAD' && !error.message.includes('get:safe'))
  assert.equal(getterCalls, 0)
})

test('normalizes a valid nested value with at most one root clone', () => {
  const originalClone = globalThis.structuredClone
  let cloneCalls = 0
  globalThis.structuredClone = ((value: unknown) => {
    cloneCalls += 1
    return originalClone!(value)
  }) as typeof structuredClone
  try {
    assert.equal(canonicalJson({ nested: [{ valid: true }] }), '{"nested":[{"valid":true}]}')
    assert.equal(cloneCalls, 1)
  } finally {
    globalThis.structuredClone = originalClone
  }
})

test('fails closed for hostile array and proxy inspection traps', () => {
  const custom: unknown[] = []
  Object.setPrototypeOf(custom, {})
  const sparse: unknown[] = []
  sparse.length = 1
  const extra: unknown[] = []
  ;(extra as unknown as Record<string, unknown>).extra = true
  let getterReads = 0
  const probes: unknown[] = [
    { format: 'koryto-save', formatVersion: 1, payload: { custom } },
    { format: 'koryto-save', formatVersion: 1, payload: { sparse } },
    { format: 'koryto-save', formatVersion: 1, payload: { extra } },
    new Proxy(makeDocument(), { get() { throw new Error('getter-fired') } }),
    new Proxy(makeDocument(), { ownKeys() { throw new Error('keys-fired') } }),
    new Proxy(makeDocument(), { getOwnPropertyDescriptor() { throw new Error('descriptor-fired') } }),
    new Proxy(makeDocument(), { getPrototypeOf() { throw new Error('prototype-fired') } }),
    Object.defineProperty({}, 'payload', { enumerable: true, get() { getterReads += 1; throw new Error('payload-getter') } }),
  ]
  for (const probe of probes) {
    assert.throws(() => encodeSave(probe as SaveDocument), (error: unknown) => {
      return error instanceof SaveFormatError && ['INVALID_PAYLOAD', 'INVALID_SCHEMA', 'INVALID_ENVELOPE'].includes(error.code) &&
        !String(error.message).includes('getter-fired') && !String(error.message).includes('keys-fired') &&
        !String(error.message).includes('descriptor-fired') && !String(error.message).includes('prototype-fired')
    })
  }
  assert.equal(getterReads, 0)
})

test('fails closed for objects when structuredClone is unavailable', () => {
  const originalStructuredClone = globalThis.structuredClone
  let getterReads = 0
  const proxy = new Proxy({ safe: true }, {
    get() {
      getterReads += 1
      throw new Error('proxy-getter-fired')
    },
  })

  try {
    globalThis.structuredClone = undefined as unknown as typeof globalThis.structuredClone
    for (const operation of [
      () => normalizeJsonValue(proxy),
      () => canonicalJson(proxy),
    ]) {
      assert.throws(operation, (error: unknown) =>
        error instanceof SaveFormatError && error.code === 'INVALID_PAYLOAD' &&
        error.message === 'Unable to inspect JSON value.' &&
        !error.message.includes('proxy-getter-fired'))
    }
    assert.deepEqual(normalizeJsonValue('primitive'), 'primitive')
  } finally {
    globalThis.structuredClone = originalStructuredClone
  }
  assert.equal(getterReads, 0)
})

function assertResourceLimit(action: () => unknown, label: string): void {
  assert.throws(action, (error: unknown) => {
    if (!(error instanceof SaveFormatError)) return false
    assert.equal(error.code, 'RESOURCE_LIMIT_EXCEEDED', label)
    assert.equal(error.message, RESOURCE_LIMIT_MESSAGE, label)
    assert.equal(error.path, undefined, label)
    assert.equal(error.message.includes(label), false)
    return true
  })
}

function assertNoThrow(action: () => unknown): void {
  action()
}

function makeDepth(depth: number): unknown {
  let value: unknown = true
  for (let index = 0; index < depth; index += 1) value = { next: value }
  return value
}

function makeNodeArrays(totalItems: number): unknown[] {
  const arrays: unknown[] = []
  let remaining = totalItems
  while (remaining > 0) {
    const size = Math.min(10_000, remaining)
    arrays.push(Array.from({ length: size }, () => null))
    remaining -= size
  }
  return arrays
}

function makeKeyObjects(totalKeys: number): unknown[] {
  const objects: unknown[] = []
  let remaining = totalKeys
  while (remaining > 0) {
    const size = Math.min(256, remaining)
    const object: Record<string, null> = {}
    for (let index = 0; index < size; index += 1) object[`k${index}`] = null
    objects.push(object)
    remaining -= size
  }
  return objects
}

function makeStringArrays(totalStrings: number): unknown[] {
  const arrays: unknown[] = []
  let remaining = totalStrings
  while (remaining > 0) {
    const size = Math.min(10_000, remaining)
    arrays.push(Array.from({ length: size }, () => ''))
    remaining -= size
  }
  return arrays
}

test('enforces every documented structural resource boundary at the boundary', () => {
  assertNoThrow(() => normalizeJsonValue(makeDepth(SAVE_RESOURCE_LIMITS.maxDepth)))
  assertResourceLimit(() => normalizeJsonValue(makeDepth(SAVE_RESOURCE_LIMITS.maxDepth + 1)), 'depth')

  assertNoThrow(() => normalizeJsonValue(makeNodeArrays(SAVE_RESOURCE_LIMITS.totalNodes - 1 - 5)))
  assertResourceLimit(() => normalizeJsonValue(makeNodeArrays(SAVE_RESOURCE_LIMITS.totalNodes - 1 - 5 + 1)), 'total nodes')

  assertNoThrow(() => normalizeJsonValue(makeKeyObjects(SAVE_RESOURCE_LIMITS.totalKeys)))
  assertResourceLimit(() => normalizeJsonValue(makeKeyObjects(SAVE_RESOURCE_LIMITS.totalKeys + 1)), 'total keys')

  const objectAtLimit = Object.fromEntries(Array.from({ length: SAVE_RESOURCE_LIMITS.maxObjectKeys }, (_, index) => [`k${index}`, null]))
  const objectAboveLimit = Object.fromEntries(Array.from({ length: SAVE_RESOURCE_LIMITS.maxObjectKeys + 1 }, (_, index) => [`k${index}`, null]))
  assertNoThrow(() => normalizeJsonValue(objectAtLimit))
  assertResourceLimit(() => normalizeJsonValue(objectAboveLimit), 'object keys')

  assertNoThrow(() => normalizeJsonValue([...(Array.from({ length: SAVE_RESOURCE_LIMITS.maxArrays - 1 }, () => []))]))
  assertResourceLimit(() => normalizeJsonValue([...(Array.from({ length: SAVE_RESOURCE_LIMITS.maxArrays }, () => []))]), 'arrays')

  assertNoThrow(() => normalizeJsonValue(Array.from({ length: SAVE_RESOURCE_LIMITS.maxArrayItems }, () => null)))
  assertResourceLimit(() => normalizeJsonValue(Array.from({ length: SAVE_RESOURCE_LIMITS.maxArrayItems + 1 }, () => null)), 'array items')

  assertNoThrow(() => normalizeJsonValue(makeStringArrays(SAVE_RESOURCE_LIMITS.maxStrings - 1)))
  assertNoThrow(() => normalizeJsonValue(makeStringArrays(SAVE_RESOURCE_LIMITS.maxStrings)))
  assertResourceLimit(() => normalizeJsonValue(makeStringArrays(SAVE_RESOURCE_LIMITS.maxStrings + 1)), 'strings')

  assertNoThrow(() => normalizeJsonValue('x'.repeat(SAVE_RESOURCE_LIMITS.maxStringUnits)))
  assertResourceLimit(() => normalizeJsonValue('x'.repeat(SAVE_RESOURCE_LIMITS.maxStringUnits + 1)), 'string length')

  const aggregateAtLimit = Object.fromEntries('abcdefgh'.split('').map((key) => [key, 'x'.repeat(16_383)]))
  const aggregateAboveLimit = { ...aggregateAtLimit, a: 'x'.repeat(16_384) }
  assertNoThrow(() => normalizeJsonValue(aggregateAtLimit))
  assertResourceLimit(() => normalizeJsonValue(aggregateAboveLimit), 'aggregate strings')
})

test('enforces encoded and decoded text boundaries before JSON parsing', () => {
  const originalParse = JSON.parse
  let parseCalls = 0
  JSON.parse = (() => { parseCalls += 1; return {} }) as typeof JSON.parse
  try {
    const encodedAt = new TextEncoder().encode(`${'€'.repeat(349_525)} `)
    const encodedBelow = encodedAt.subarray(0, encodedAt.byteLength - 1)
    const encodedAbove = new TextEncoder().encode('€'.repeat(349_526))
    assert.equal(encodedBelow.byteLength, SAVE_RESOURCE_LIMITS.encodedBytes - 1)
    assert.equal(encodedAt.byteLength, SAVE_RESOURCE_LIMITS.encodedBytes)
    assert.equal(encodedAbove.byteLength > SAVE_RESOURCE_LIMITS.encodedBytes, true)
    assert.throws(() => decodeSave(encodedBelow), (error: unknown) => error instanceof SaveFormatError && error.code !== 'RESOURCE_LIMIT_EXCEEDED')
    assert.throws(() => decodeSave(encodedAt), (error: unknown) => error instanceof SaveFormatError && error.code !== 'RESOURCE_LIMIT_EXCEEDED')
    assertResourceLimit(() => decodeSave(encodedAbove), 'encoded bytes')
    assert.equal(parseCalls, 2)
  } finally {
    JSON.parse = originalParse
  }

  const originalParseAgain = JSON.parse
  parseCalls = 0
  JSON.parse = (() => { parseCalls += 1; return {} }) as typeof JSON.parse
  try {
    const decodedBelow = new TextEncoder().encode(' '.repeat(SAVE_RESOURCE_LIMITS.decodedTextUnits - 1))
    const decodedAt = new TextEncoder().encode(' '.repeat(SAVE_RESOURCE_LIMITS.decodedTextUnits))
    const decodedAbove = new TextEncoder().encode(' '.repeat(SAVE_RESOURCE_LIMITS.decodedTextUnits + 1))
    assert.throws(() => decodeSave(decodedBelow), (error: unknown) => error instanceof SaveFormatError && error.code !== 'RESOURCE_LIMIT_EXCEEDED')
    assert.throws(() => decodeSave(decodedAt), (error: unknown) => error instanceof SaveFormatError && error.code !== 'RESOURCE_LIMIT_EXCEEDED')
    assertResourceLimit(() => decodeSave(decodedAbove), 'decoded text')
    assert.equal(parseCalls, 2)
  } finally {
    JSON.parse = originalParseAgain
  }
})

function findBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let index = 0; index <= haystack.length - needle.length; index += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) continue outer
    }
    return index
  }
  return -1
}
