import type { ScenarioPack } from './types.ts'

/**
 * Serialize a validated pack with recursively lexical object-key ordering.
 * Arrays retain their contract-defined order; no timestamps or random IDs are added.
 */
export function serializeScenarioPack(pack: ScenarioPack): string {
  return canonicalJson(pack)
}

function canonicalJson(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Cannot serialize a non-finite number.')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    const entries = Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    return `{${entries.join(',')}}`
  }
  throw new TypeError('ScenarioPack serialization accepts JSON-safe values only.')
}
