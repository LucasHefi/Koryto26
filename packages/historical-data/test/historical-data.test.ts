import assert from 'node:assert/strict'
import test from 'node:test'

import {
  HistoricalDataValidationError,
  loadScenarioPack,
  CZECH_1993_HAVEL_SCENARIO_PACK,
  CZECH_1993_MACRO_SCENARIO_PACK,
  CZECH_1993_EVENTS_SCENARIO_PACK,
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

test('ships the verified Czech 1993/Havel baseline with a closed provenance boundary', () => {
  const pack = CZECH_1993_HAVEL_SCENARIO_PACK
  assert.equal(pack.manifest.packId, 'cz-scenario-1993-havel-v1')
  assert.equal(pack.manifest.dataCutoff, '1993-02-02')
  assert.equal(pack.people[0]?.displayName, 'Václav Havel')
  assert.equal(pack.offices[0]?.interval.start, '1993-02-02')
  assert.equal(pack.provenance.length, 6)
  assert.ok(pack.facts.some((fact) => fact.factId === 'fact:parliament-election-1992-results'))
  assert.equal(pack.people.find((person) => person.personId === 'person:vaclav-klaus')?.displayName, 'Václav Klaus')
  assert.ok(pack.offices.some((office) => office.office === 'předseda vlády České republiky' && office.personId === 'person:vaclav-klaus'))
})

test('ships year-end 1993 macro facts without leaking them into the February snapshot', () => {
  const pack = CZECH_1993_MACRO_SCENARIO_PACK
  assert.equal(pack.manifest.packId, 'cz-macro-1993-v1')
  assert.equal(pack.manifest.dataCutoff, '1993-12-31')
  assert.equal(pack.facts.length, 36)
  assert.equal(pack.facts.find((fact) => fact.factId === 'fact:macro:inflation:1993')?.value && (pack.facts.find((fact) => fact.factId === 'fact:macro:inflation:1993')?.value as { value?: number }).value, 20.8)
  const exchangeRates = pack.facts.filter((fact) => fact.factId.startsWith('fact:macro:dem-exchange-rate:'))
  assert.equal(exchangeRates.length, 16)
  const monthlyRates = exchangeRates.filter((fact) => fact.predicate === 'monthly-average-exchange-rate')
  const quarterlyRates = exchangeRates.filter((fact) => fact.predicate === 'quarterly-average-exchange-rate')
  assert.equal(monthlyRates.length, 12)
  assert.equal(quarterlyRates.length, 4)
  assert.equal(monthlyRates[0]?.observedAt, '1993-01-31')
  assert.equal(monthlyRates.at(-1)?.observedAt, '1993-12-31')
  assert.equal(quarterlyRates[0]?.observedAt, '1993-03-31')
  assert.equal(quarterlyRates.at(-1)?.observedAt, '1993-12-31')
  const currencySeparation = pack.facts.find((fact) => fact.factId === 'fact:public-event:cnb:currency-separation:1993-02-08')
  assert.equal(currencySeparation?.observedAt, '1993-02-08')
  assert.ok(pack.facts.filter((fact) => !fact.factId.startsWith('fact:macro:dem-exchange-rate:') && fact.factId !== 'fact:public-event:cnb:currency-separation:1993-02-08').every((fact) => fact.observedAt === '1993-12-31'))
  assert.equal(pack.facts.filter((fact) => fact.factId.startsWith('fact:media-archive:')).length, 14)
})


test('ships point-in-time 1993 international events with exact provenance', () => {
  const pack = CZECH_1993_EVENTS_SCENARIO_PACK
  assert.equal(pack.manifest.packId, 'cz-events-1993-v1')
  assert.equal(pack.manifest.dataCutoff, '1993-12-31')
  assert.equal(pack.provenance.length, 2)
  assert.equal(pack.facts.length, 3)
  const treaty = pack.facts.find((fact) => fact.factId === 'fact:foreign:echr:1993-01-01')
  assert.equal(treaty?.observedAt, '1993-01-01')
  assert.deepEqual(treaty?.validDuring, { start: '1993-01-01' })
  const unMembership = pack.facts.find((fact) => fact.factId === 'fact:foreign:un-membership:1993-01-19')
  assert.equal(unMembership?.observedAt, '1993-01-19')
  assert.deepEqual(unMembership?.validDuring, { start: '1993-01-19' })
  const membership = pack.facts.find((fact) => fact.factId === 'fact:foreign:coe-membership:1993-06-30')
  assert.equal(membership?.observedAt, '1993-06-30')
  assert.deepEqual(membership?.validDuring, { start: '1993-06-30' })
})
