import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ResearchCatalogValidationError,
  loadResearchCatalog,
} from '../src/research-catalog.ts'

const input = (overrides: Partial<Record<string, string>> = {}) => ({
  manifestJson: JSON.stringify({ schemaVersion: 1, kind: 'czech-politics-research-dataset', packId: 'fixture', dataCutoff: '2025-12-31' }),
  sourcesJsonl: '{"id":"source:fixture","kind":"source","sourceIds":["source:fixture"],"truth":"historical_fact"}',
  peopleJsonl: '{"id":"person:fixture","kind":"person","sourceIds":["source:fixture"],"truth":"historical_fact","observedAt":"2025-01-01"}',
  rolesJsonl: '',
  governmentsJsonl: '',
  governmentProgramsJsonl: '',
  electionsJsonl: '',
  electionResultsJsonl: '',
  partiesJsonl: '',
  partyLeadershipJsonl: '',
  partyProgramsJsonl: '',
  positionsJsonl: '',
  businessInterestsJsonl: '',
  publicEventsJsonl: '',
  ...overrides,
})

test('loads all collections without inventing an empty collection', () => {
  const catalog = loadResearchCatalog(input())
  assert.equal(catalog.people.length, 1)
  assert.equal(catalog.summary.totalRecords, 2)
  assert.deepEqual(catalog.summary.openCollections, [
    'roles', 'governments', 'governmentPrograms', 'elections', 'electionResults',
    'parties', 'partyLeadership', 'partyPrograms', 'positions', 'businessInterests', 'publicEvents',
  ])
  assert.equal(Object.isFrozen(catalog), true)
  assert.equal(Object.isFrozen(catalog.people[0]), true)
})

test('rejects duplicate ids and post-cutoff records at the runtime boundary', () => {
  const duplicate = '{"id":"person:fixture","kind":"person","sourceIds":["source:fixture"],"truth":"historical_fact"}\n{"id":"person:fixture","kind":"person","sourceIds":["source:fixture"],"truth":"historical_fact"}'
  assert.throws(() => loadResearchCatalog(input({ peopleJsonl: duplicate })), (error: unknown) => error instanceof ResearchCatalogValidationError && error.code === 'DUPLICATE_ID')
  assert.throws(() => loadResearchCatalog(input({ peopleJsonl: '{"id":"person:late","kind":"person","sourceIds":["source:fixture"],"truth":"historical_fact","observedAt":"2026-01-01"}' })), (error: unknown) => error instanceof ResearchCatalogValidationError && error.code === 'AFTER_CUTOFF')
})
