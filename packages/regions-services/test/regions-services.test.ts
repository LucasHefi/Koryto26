import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RegionsServicesValidationError,
  aggregatePublicServices,
  createRegionHierarchy,
  generateSyntheticCohorts,
  type PublicServiceRecord,
  type Region,
} from '../src/index.ts'

const regions: readonly Region[] = [
  {
    regionId: 'country:cz',
    name: 'Synthetic country',
    level: 'country',
    parentId: null,
    validFrom: '2020-01-01',
  },
  {
    regionId: 'region:alpha',
    name: 'Alpha',
    level: 'region',
    parentId: 'country:cz',
    validFrom: '2020-01-01',
  },
  {
    regionId: 'district:one',
    name: 'District One',
    level: 'district',
    parentId: 'region:alpha',
    validFrom: '2020-01-01',
  },
  {
    regionId: 'municipality:a',
    name: 'Municipality A',
    level: 'municipality',
    parentId: 'district:one',
    validFrom: '2020-01-01',
    validTo: '2025-01-01',
  },
]

test('builds an administrative hierarchy and preserves deterministic ancestor order', () => {
  const hierarchy = createRegionHierarchy(regions)

  assert.deepEqual(hierarchy.childrenOf('region:alpha'), ['district:one'])
  assert.deepEqual(hierarchy.ancestorsOf('municipality:a', '2024-12-31'), [
    'district:one',
    'region:alpha',
    'country:cz',
  ])
  assert.deepEqual(hierarchy.descendantsOf('region:alpha', '2024-12-31'), [
    'district:one',
    'municipality:a',
  ])
  assert.equal(hierarchy.regionAt('municipality:a', '2025-01-01'), null)
})

test('generates synthetic cohorts deterministically from an injected seed and labels them generated', () => {
  const options = {
    regionId: 'municipality:a',
    asOf: '2024-01-01',
    totalPopulation: 1000,
    seed: 'cohort-seed-1',
    definitions: [
      { cohortId: 'young', label: 'Young', ageFrom: 0, ageToExclusive: 18, weight: 0.25 },
      { cohortId: 'adult', label: 'Adult', ageFrom: 18, ageToExclusive: 65, weight: 0.55 },
      { cohortId: 'senior', label: 'Senior', ageFrom: 65, ageToExclusive: 121, weight: 0.20 },
    ],
  } as const

  const first = generateSyntheticCohorts(options)
  const second = generateSyntheticCohorts(options)

  assert.deepEqual(first, second)
  assert.equal(first.every((cohort) => cohort.generated && cohort.label === 'generated'), true)
  assert.equal(first.reduce((sum, cohort) => sum + cohort.population, 0), 1000)
  assert.notEqual(
    JSON.stringify(first),
    JSON.stringify(generateSyntheticCohorts({ ...options, seed: 'cohort-seed-2' })),
  )
})

test('aggregates active descendant services while preserving unavailable values and zero values', () => {
  const hierarchy = createRegionHierarchy(regions)
  const services: readonly PublicServiceRecord[] = [
    {
      serviceId: 'clinic-zero',
      regionId: 'municipality:a',
      serviceType: 'health',
      capacity: 0,
      quality: 0,
      validFrom: '2020-01-01',
    },
    {
      serviceId: 'clinic-unknown',
      regionId: 'municipality:a',
      serviceType: 'health',
      capacity: null,
      quality: null,
      validFrom: '2020-01-01',
    },
    {
      serviceId: 'old-clinic',
      regionId: 'municipality:a',
      serviceType: 'health',
      capacity: 99,
      quality: 99,
      validFrom: '2020-01-01',
      validTo: '2023-01-01',
    },
  ]

  const [aggregate] = aggregatePublicServices(services, hierarchy, 'region:alpha', '2024-01-01')
  assert.deepEqual(aggregate, {
    regionId: 'region:alpha',
    serviceType: 'health',
    asOf: '2024-01-01',
    facilityCount: 2,
    capacity: 0,
    quality: 0,
    capacityAvailableCount: 1,
    qualityAvailableCount: 1,
    capacityUnavailableCount: 1,
    qualityUnavailableCount: 1,
  })

  const allUnavailable = aggregatePublicServices([
    {
      serviceId: 'unknown-school',
      regionId: 'municipality:a',
      serviceType: 'education',
      capacity: null,
      quality: null,
      validFrom: '2020-01-01',
    },
  ], hierarchy, 'region:alpha', '2024-01-01')[0]
  assert.equal(allUnavailable?.capacity, null)
  assert.equal(allUnavailable?.quality, null)
})

test('rejects unknown region IDs and malformed hierarchy references', () => {
  const hierarchy = createRegionHierarchy(regions)

  assert.throws(
    () => hierarchy.ancestorsOf('municipality:missing', '2024-01-01'),
    (error: unknown) => error instanceof RegionsServicesValidationError && error.code === 'UNKNOWN_REGION_ID',
  )
  assert.throws(
    () => createRegionHierarchy([
      ...regions,
      {
        regionId: 'district:missing-parent',
        name: 'Broken',
        level: 'district',
        parentId: 'region:missing',
        validFrom: '2020-01-01',
      },
    ]),
    (error: unknown) => error instanceof RegionsServicesValidationError && error.code === 'UNKNOWN_REGION_ID',
  )
  assert.throws(
    () => aggregatePublicServices([
      {
        serviceId: 'bad-service',
        regionId: 'region:missing',
        serviceType: 'health',
        capacity: 1,
        quality: 1,
        validFrom: '2020-01-01',
      },
    ], hierarchy, 'region:alpha', '2024-01-01'),
    (error: unknown) => error instanceof RegionsServicesValidationError && error.code === 'UNKNOWN_REGION_ID',
  )
})
