import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ElectionFixtureValidationError,
  FIRST_SCENARIO_PACK,
  loadScenarioPack,
  serializeScenarioPack,
} from '../src/index.ts'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function expectValidation(code: string, input: unknown): void {
  assert.throws(
    () => loadScenarioPack(input),
    (error: unknown) => error instanceof ElectionFixtureValidationError && error.code === code,
  )
}

test('loads the first synthetic scenario with exact election totals', () => {
  const pack = loadScenarioPack(FIRST_SCENARIO_PACK)
  const result = pack.results[0]

  assert.ok(result)
  assert.equal(result.totalVotesCast, 1_000)
  assert.equal(result.totalValidVotes, 900)
  assert.equal(result.totalInvalidVotes, 100)
  assert.deepEqual(
    result.contest.candidates.map((candidate) => [candidate.candidateId, candidate.votes]),
    [
      ['candidate:alpha', 420],
      ['candidate:beta', 310],
      ['candidate:gamma', 170],
    ],
  )
})

test('rejects candidate and contest totals that do not add up', () => {
  const inconsistent = clone(FIRST_SCENARIO_PACK)
  inconsistent.results[0].totalVotesCast = 999
  expectValidation('INCONSISTENT_TOTALS', inconsistent)

  const candidateMismatch = clone(FIRST_SCENARIO_PACK)
  candidateMismatch.results[0].contest.candidates[0].votes = 421
  expectValidation('INCONSISTENT_TOTALS', candidateMismatch)
})

test('rejects negative, fractional, and non-finite election totals', () => {
  const negative = clone(FIRST_SCENARIO_PACK)
  negative.results[0].totalInvalidVotes = -1
  expectValidation('INVALID_TOTALS', negative)

  const fractional = clone(FIRST_SCENARIO_PACK)
  fractional.results[0].contest.candidates[0].votes = 420.5
  expectValidation('INVALID_TOTALS', fractional)

  const nonFinite = clone(FIRST_SCENARIO_PACK)
  nonFinite.results[0].totalValidVotes = Number.NaN
  expectValidation('INVALID_TOTALS', nonFinite)
})

test('rejects a source reference when provenance is missing', () => {
  const missingProvenance = clone(FIRST_SCENARIO_PACK)
  missingProvenance.provenance = []
  expectValidation('MISSING_PROVENANCE', missingProvenance)

  const missingSource = clone(FIRST_SCENARIO_PACK)
  missingSource.results[0].sourceIds = ['source:missing']
  expectValidation('MISSING_SOURCE', missingSource)
})

test('requires explicit generated-test source metadata for the synthetic fixture', () => {
  const source = FIRST_SCENARIO_PACK.provenance[0]
  assert.ok(source)
  assert.equal(source.sourceKind, 'generated-test')
  assert.equal(source.trust, 'test-only')
  assert.match(source.locator, /^fixture:\/\//)
  assert.equal(FIRST_SCENARIO_PACK.manifest.generated, true)
})

test('rejects generated-test provenance that is not explicitly test-only', () => {
  const invalidMetadata = clone(FIRST_SCENARIO_PACK) as unknown as { provenance: Array<{ trust: string }> }
  invalidMetadata.provenance[0].trust = 'verified'
  expectValidation('INVALID_FIELD', invalidMetadata)
})

test('serializes equivalent packs deterministically with sorted object keys', () => {
  const first = loadScenarioPack(FIRST_SCENARIO_PACK)
  const reordered = {
    provenance: FIRST_SCENARIO_PACK.provenance,
    results: FIRST_SCENARIO_PACK.results,
    manifest: FIRST_SCENARIO_PACK.manifest,
    kind: FIRST_SCENARIO_PACK.kind,
    schemaVersion: FIRST_SCENARIO_PACK.schemaVersion,
  }

  const firstSerialized = serializeScenarioPack(first)
  const secondSerialized = serializeScenarioPack(loadScenarioPack(reordered))

  assert.equal(firstSerialized, secondSerialized)
  assert.equal(firstSerialized.slice(0, 48), '{"kind":"scenario-pack","manifest":{"dataCutoff"')
})

test('rejects unknown fields instead of silently widening the fixture contract', () => {
  const withUnknownField = clone(FIRST_SCENARIO_PACK) as Record<string, unknown>
  withUnknownField.unexpected = true
  expectValidation('INVALID_FIELD', withUnknownField)
})
