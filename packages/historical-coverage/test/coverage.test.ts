import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildCoverageReport,
  createCoverageRegistry,
  parseDateOnly,
  queryCoverage,
  type CoverageRegistry,
} from '../src/index.ts'

const fixtureRegistry = (): CoverageRegistry => createCoverageRegistry({
  schemaVersion: 1,
  startDate: '1993-01-01',
  dataCutoff: '1993-01-03',
  entries: [
    {
      entryId: 'fixture:available-start',
      range: { start: '1993-01-01', end: '1993-01-01' },
      packId: 'fixture:pack-start',
      packStatus: 'available',
      sourceCompleteness: 'complete',
      provenanceCompleteness: 'complete',
    },
    {
      entryId: 'fixture:missing-middle',
      range: { start: '1993-01-02', end: '1993-01-02' },
      packId: null,
      packStatus: 'missing',
      sourceCompleteness: 'missing',
      provenanceCompleteness: 'missing',
    },
    {
      entryId: 'fixture:available-cutoff',
      range: { start: '1993-01-03', end: '1993-01-03' },
      packId: 'fixture:pack-cutoff',
      packStatus: 'available',
      sourceCompleteness: 'complete',
      provenanceCompleteness: 'complete',
    },
  ],
})

test('covers the inclusive contract start date 1993-01-01', () => {
  const result = queryCoverage(fixtureRegistry(), parseDateOnly('1993-01-01'))

  assert.equal(result.status, 'PASS')
  assert.deepEqual(result.entryIds, ['fixture:available-start'])
  assert.deepEqual(result.gaps, [])
})

test('covers the inclusive data cutoff date', () => {
  const result = queryCoverage(fixtureRegistry(), parseDateOnly('1993-01-03'))

  assert.equal(result.status, 'PASS')
  assert.deepEqual(result.entryIds, ['fixture:available-cutoff'])
})

test('reports dates outside the supported contract as an explicit gap', () => {
  const beforeStart = queryCoverage(fixtureRegistry(), parseDateOnly('1992-12-31'))
  const afterCutoff = queryCoverage(fixtureRegistry(), parseDateOnly('1993-01-04'))

  assert.equal(beforeStart.status, 'OPEN')
  assert.deepEqual(beforeStart.gaps.map((gap) => gap.code), ['UNSUPPORTED_DATE'])
  assert.equal(afterCutoff.status, 'OPEN')
  assert.deepEqual(afterCutoff.gaps.map((gap) => gap.code), ['UNSUPPORTED_DATE'])
})

test('reports a supported date with a missing pack instead of inventing coverage', () => {
  const result = queryCoverage(fixtureRegistry(), parseDateOnly('1993-01-02'))

  assert.equal(result.status, 'OPEN')
  assert.deepEqual(result.entryIds, ['fixture:missing-middle'])
  assert.deepEqual(result.gaps.map((gap) => gap.code), ['MISSING_PACK'])
})

test('produces a deterministic report independent of entry input order', () => {
  const first = fixtureRegistry()
  const second = createCoverageRegistry({
    ...first,
    entries: [...first.entries].reverse(),
  })

  assert.deepEqual(buildCoverageReport(first), buildCoverageReport(second))
})

test('reports the complete entry range for missing packs in the aggregate report', () => {
  const registry = createCoverageRegistry({
    schemaVersion: 1,
    startDate: '1993-01-01',
    dataCutoff: '1993-01-03',
    entries: [{
      entryId: 'fixture:missing-range',
      range: { start: '1993-01-01', end: '1993-01-03' },
      packId: null,
      packStatus: 'missing',
      sourceCompleteness: 'missing',
      provenanceCompleteness: 'missing',
    }],
  })

  const report = buildCoverageReport(registry)

  assert.deepEqual(report.gaps.map((gap) => ({ code: gap.code, range: gap.range })), [{
    code: 'MISSING_PACK',
    range: { start: '1993-01-01', end: '1993-01-03' },
  }])
})
