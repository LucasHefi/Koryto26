import assert from 'node:assert/strict'
import test from 'node:test'

import {
  TemporalQueryValidationError,
  createHistoricalSnapshot,
  historicalSnapshotHashInput,
  queryTemporalFacts,
  type TemporalFact,
} from '../src/index.ts'

const fact = (overrides: Partial<TemporalFact> = {}): TemporalFact => ({
  factId: 'fact:base',
  subjectId: 'subject:one',
  predicate: 'office',
  value: 'cabinet',
  validFrom: '2020-01-01',
  validTo: '2021-01-01',
  observedAt: '2020-01-01',
  ...overrides,
})

const openFact = (overrides: Omit<Partial<TemporalFact>, 'validTo'> = {}): TemporalFact => {
  const { validTo: _validTo, ...result } = fact(overrides)
  return result
}

test('uses validFrom inclusive and validTo exclusive interval boundaries', () => {
  const facts = [
    fact({ factId: 'fact:old', validFrom: '2019-01-01', validTo: '2020-01-01' }),
    fact({ factId: 'fact:new', validFrom: '2020-01-01', validTo: '2021-01-01', value: 'parliament' }),
  ]

  assert.deepEqual(queryTemporalFacts(facts, '2020-01-01').map((item) => item.factId), ['fact:new'])
  assert.deepEqual(queryTemporalFacts(facts, '2021-01-01'), [])
})

test('rejects overlapping visible facts for one subject and predicate', () => {
  assert.throws(
    () => queryTemporalFacts([
      fact({ factId: 'fact:a', validFrom: '2020-01-01', validTo: '2021-06-01' }),
      fact({ factId: 'fact:b', validFrom: '2021-01-01', validTo: '2022-01-01', value: 'senate' }),
    ], '2021-02-01'),
    (error: unknown) => error instanceof TemporalQueryValidationError && error.code === 'OVERLAPPING_FACTS',
  )
})

test('hides a fact that was observed after T0 even when its validity includes T0', () => {
  const facts = [
    fact({ factId: 'fact:known', value: 'known' }),
    fact({ factId: 'fact:future-observation', value: 'future', observedAt: '2020-06-02' }),
  ]

  assert.deepEqual(queryTemporalFacts(facts, '2020-06-01').map((item) => item.factId), ['fact:known'])
})

test('rejects duplicate fact IDs and duplicate logical facts', () => {
  assert.throws(
    () => queryTemporalFacts([fact(), fact()], '2020-06-01'),
    (error: unknown) => error instanceof TemporalQueryValidationError && error.code === 'DUPLICATE_FACT',
  )
  assert.throws(
    () => queryTemporalFacts([
      fact({ factId: 'fact:a' }),
      fact({ factId: 'fact:b' }),
    ], '2020-06-01'),
    (error: unknown) => error instanceof TemporalQueryValidationError && error.code === 'DUPLICATE_FACT',
  )
})

test('returns an empty snapshot when no fact is current at T0', () => {
  const snapshot = createHistoricalSnapshot([
    fact({ factId: 'fact:ended', validFrom: '2019-01-01', validTo: '2020-01-01' }),
  ], '2020-01-01')

  assert.deepEqual(snapshot, { asOf: '2020-01-01', facts: [] })
})

test('orders facts and produces identical hash input regardless of source array order', () => {
  const first = [
    openFact({ factId: 'fact:z', subjectId: 'subject:two', predicate: 'name', value: 'Zed' }),
    fact({ factId: 'fact:b', subjectId: 'subject:one', predicate: 'office', value: 'Bureau' }),
    openFact({ factId: 'fact:a', subjectId: 'subject:one', predicate: 'name', value: 'Ada' }),
  ]
  const second = [first[2]!, first[0]!, first[1]!]

  const snapshotOne = createHistoricalSnapshot(first, '2020-06-01')
  const snapshotTwo = createHistoricalSnapshot(second, '2020-06-01')

  assert.deepEqual(snapshotOne.facts.map((item) => item.factId), ['fact:a', 'fact:b', 'fact:z'])
  assert.equal(historicalSnapshotHashInput(snapshotOne), historicalSnapshotHashInput(snapshotTwo))
  assert.equal(
    historicalSnapshotHashInput(snapshotOne),
    '{"asOf":"2020-06-01","facts":[{"factId":"fact:a","observedAt":"2020-01-01","predicate":"name","subjectId":"subject:one","validFrom":"2020-01-01","value":"Ada"},{"factId":"fact:b","observedAt":"2020-01-01","predicate":"office","subjectId":"subject:one","validFrom":"2020-01-01","validTo":"2021-01-01","value":"Bureau"},{"factId":"fact:z","observedAt":"2020-01-01","predicate":"name","subjectId":"subject:two","validFrom":"2020-01-01","value":"Zed"}]}',
  )
})

test('reports malformed dates and intervals with stable validation codes and paths', () => {
  assert.throws(
    () => queryTemporalFacts([fact({ validFrom: '2020-02-30' as TemporalFact['validFrom'] })], '2020-06-01'),
    (error: unknown) => error instanceof TemporalQueryValidationError && error.code === 'INVALID_DATE' && error.path === '$.facts[0].validFrom',
  )
  assert.throws(
    () => queryTemporalFacts([fact({ validFrom: '2021-01-01', validTo: '2020-01-01' })], '2020-06-01'),
    (error: unknown) => error instanceof TemporalQueryValidationError && error.code === 'INVALID_INTERVAL' && error.path === '$.facts[0]',
  )
})
