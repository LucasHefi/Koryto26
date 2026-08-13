import assert from 'node:assert/strict'
import test from 'node:test'

import {
  HistoricalDataValidationError,
  loadScenarioPack,
  type ScenarioPack,
} from '../src/index.ts'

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
    checksum: {
      algorithm: 'sha-256',
      scope: 'scenario-pack',
      value: 'a'.repeat(64),
    },
  },
  provenance: [
    {
      schemaVersion: 1,
      kind: 'source-provenance',
      sourceId: 'source:generated-test',
      label: 'Generated test fixture',
      sourceKind: 'generated-test',
      locator: 'fixture://historical-data',
      retrievedAt: '2024-01-02T00:00:00Z',
      trust: 'test-only',
    },
  ],
  people: [
    {
      personId: 'person:test-1',
      displayName: 'Generated Test Person',
      confidence: 'test',
      sourceIds: ['source:generated-test'],
    },
  ],
  offices: [
    {
      tenureId: 'tenure:test-1',
      personId: 'person:test-1',
      office: 'generated-office',
      interval: { start: '2020-01-01', end: '2021-01-01' },
      confidence: 'test',
      sourceIds: ['source:generated-test'],
    },
  ],
  facts: [
    {
      factId: 'fact:test-1',
      subjectId: 'person:test-1',
      predicate: 'held-office',
      value: 'generated-office',
      observedAt: '2020-06-01',
      confidence: 'test',
      sourceIds: ['source:generated-test'],
    },
  ],
  rulePack: {
    schemaVersion: 1,
    kind: 'rule-pack',
    rulePackId: 'generated-test-rules',
    title: 'Generated test rules',
    dataCutoff: '2024-01-01',
    sourceIds: ['source:generated-test'],
    checksum: {
      algorithm: 'sha-256',
      scope: 'rule-pack',
      value: 'b'.repeat(64),
    },
    rules: [
      {
        ruleId: 'rule:test-1',
        description: 'Generated test rule',
        expression: 'fact.predicate == "held-office"',
        confidence: 'test',
        sourceIds: ['source:generated-test'],
      },
    ],
  },
} satisfies ScenarioPack

test('rejects an invalid temporal interval where end precedes start', () => {
  assert.throws(
    () => loadScenarioPack({
      ...validPack,
      offices: [{ ...validPack.offices[0]!, interval: { start: '2022-01-01', end: '2021-01-01' } }],
    }),
    (error: unknown) => error instanceof HistoricalDataValidationError && error.code === 'INVALID_INTERVAL',
  )
})

test('rejects records that reference a missing source', () => {
  assert.throws(
    () => loadScenarioPack({
      ...validPack,
      people: [{ ...validPack.people[0]!, sourceIds: ['source:missing'] }],
    }),
    (error: unknown) => error instanceof HistoricalDataValidationError && error.code === 'MISSING_SOURCE',
  )
})

test('loads a valid generated/test pack at the runtime boundary', () => {
  const loaded = loadScenarioPack(validPack)

  assert.equal(loaded.manifest.packId, 'generated-test-scenario')
  assert.equal(loaded.people[0]?.displayName, 'Generated Test Person')
})

test('rejects facts observed after the pack data cutoff', () => {
  assert.throws(
    () => loadScenarioPack({
      ...validPack,
      facts: [{ ...validPack.facts[0]!, observedAt: '2024-01-02' }],
    }),
    (error: unknown) => error instanceof HistoricalDataValidationError && error.code === 'OBSERVED_AFTER_CUTOFF',
  )
})

test('rejects a pack with an unknown field at the runtime boundary', () => {
  assert.throws(
    () => loadScenarioPack({ ...validPack, unexpected: true }),
    (error: unknown) => error instanceof HistoricalDataValidationError && error.code === 'INVALID_FIELD',
  )
})
