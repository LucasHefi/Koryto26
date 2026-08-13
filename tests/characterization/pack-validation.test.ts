import assert from 'node:assert/strict'
import test from 'node:test'

import {
  HistoricalDataValidationError,
  loadScenarioPack,
  type ScenarioPack,
} from '../../packages/historical-data/src/index.ts'

const validPack = {
  schemaVersion: 1,
  kind: 'scenario-pack',
  manifest: {
    kind: 'scenario-pack-manifest',
    schemaVersion: 1,
    packId: 'generated-test-scenario',
    title: 'Generated test scenario',
    rulePackId: 'generated-test-rules',
    dataCutoff: '2024-01-01',
    generated: true,
    sourceIds: ['source:generated-test'],
    checksum: { algorithm: 'sha-256', scope: 'scenario-pack', value: 'a'.repeat(64) },
  },
  provenance: [{
    schemaVersion: 1,
    kind: 'source-provenance',
    sourceId: 'source:generated-test',
    label: 'Generated test fixture',
    sourceKind: 'generated-test',
    locator: 'fixture://characterization',
    retrievedAt: '2024-01-02T00:00:00Z',
    trust: 'test-only',
  }],
  people: [{
    personId: 'person:test-1',
    displayName: 'Generated Test Person',
    confidence: 'test',
    sourceIds: ['source:generated-test'],
  }],
  offices: [{
    tenureId: 'tenure:test-1',
    personId: 'person:test-1',
    office: 'generated-office',
    interval: { start: '2020-01-01', end: '2021-01-01' },
    confidence: 'test',
    sourceIds: ['source:generated-test'],
  }],
  facts: [{
    factId: 'fact:test-1',
    subjectId: 'person:test-1',
    predicate: 'held-office',
    value: 'generated-office',
    observedAt: '2020-06-01',
    confidence: 'test',
    sourceIds: ['source:generated-test'],
  }],
  rulePack: {
    schemaVersion: 1,
    kind: 'rule-pack',
    rulePackId: 'generated-test-rules',
    title: 'Generated test rules',
    dataCutoff: '2024-01-01',
    sourceIds: ['source:generated-test'],
    checksum: { algorithm: 'sha-256', scope: 'rule-pack', value: 'b'.repeat(64) },
    rules: [{
      ruleId: 'rule:test-1',
      description: 'Generated test rule',
      expression: 'fact.predicate == "held-office"',
      confidence: 'test',
      sourceIds: ['source:generated-test'],
    }],
  },
} satisfies ScenarioPack

test('pack loader accepts the current generated/test fixture contract', () => {
  const loaded = loadScenarioPack(validPack)
  assert.equal(loaded.manifest.packId, 'generated-test-scenario')
  assert.equal(loaded.rulePack.rulePackId, 'generated-test-rules')
  assert.equal(loaded.people[0]?.displayName, 'Generated Test Person')
})

test('pack loader rejects invalid intervals, missing sources, and cutoff violations', () => {
  assert.throws(
    () => loadScenarioPack({
      ...validPack,
      offices: [{ ...validPack.offices[0]!, interval: { start: '2022-01-01', end: '2021-01-01' } }],
    }),
    (error: unknown) => error instanceof HistoricalDataValidationError && error.code === 'INVALID_INTERVAL',
  )
  assert.throws(
    () => loadScenarioPack({
      ...validPack,
      people: [{ ...validPack.people[0]!, sourceIds: ['source:missing'] }],
    }),
    (error: unknown) => error instanceof HistoricalDataValidationError && error.code === 'MISSING_SOURCE',
  )
  assert.throws(
    () => loadScenarioPack({
      ...validPack,
      facts: [{ ...validPack.facts[0]!, observedAt: '2024-01-02' }],
    }),
    (error: unknown) => error instanceof HistoricalDataValidationError && error.code === 'OBSERVED_AFTER_CUTOFF',
  )
})

test('pack loader rejects unknown fields at the runtime boundary', () => {
  assert.throws(
    () => loadScenarioPack({ ...validPack, unexpected: true }),
    (error: unknown) => error instanceof HistoricalDataValidationError && error.code === 'INVALID_FIELD',
  )
})
