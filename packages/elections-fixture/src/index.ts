export type {
  CandidateResult,
  DateOnly,
  ElectionContest,
  ElectionResult,
  Instant,
  ScenarioPack,
  ScenarioPackManifest,
  SchemaVersion,
  SourceKind,
  SourceProvenance,
  SourceTrust,
} from './types.ts'
export { FIRST_SCENARIO_PACK } from './fixture.ts'
export { serializeScenarioPack } from './serialization.ts'
export {
  ElectionFixtureValidationError,
  type ElectionFixtureValidationCode,
  loadScenarioPackValue,
} from './validation.ts'

import { loadScenarioPackValue } from './validation.ts'
import type { ScenarioPack } from './types.ts'

/** Validate untrusted JSON-like input without fetching sources or repairing data. */
export function loadScenarioPack(input: unknown): ScenarioPack {
  return loadScenarioPackValue(input)
}

/** Parse JSON and apply the same strict fixture contract as loadScenarioPack. */
export function loadScenarioPackJson(json: string): ScenarioPack {
  let parsed: unknown
  try {
    parsed = JSON.parse(json) as unknown
  } catch {
    throw new TypeError('ScenarioPack JSON must be valid JSON.')
  }
  return loadScenarioPack(parsed)
}
