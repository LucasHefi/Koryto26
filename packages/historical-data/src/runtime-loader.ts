import { validateHistoricalDataPack } from './validation.ts'
import type { ScenarioPack } from './types.ts'

/**
 * Runtime boundary for untrusted JSON-like input.
 *
 * The loader validates shape, temporal constraints, provenance references, and
 * metadata before exposing the typed pack to the rest of the application. It
 * deliberately does not fetch sources, evaluate rules, or silently repair data.
 */
export function loadScenarioPack(input: unknown): ScenarioPack {
  return validateHistoricalDataPack(input)
}

export function loadScenarioPackJson(json: string): ScenarioPack {
  let parsed: unknown
  try {
    parsed = JSON.parse(json) as unknown
  } catch {
    throw new TypeError('ScenarioPack JSON must be valid JSON.')
  }
  return loadScenarioPack(parsed)
}
