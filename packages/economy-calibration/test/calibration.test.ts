import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CALIBRATION_SCHEMA_VERSION,
  CalibrationValidationError,
  explainCalibrationImpact,
  loadCalibrationPack,
  loadCalibrationProfile,
  selectCalibrationProfile,
  type CalibrationPack,
} from '../src/index.ts'

const syntheticFixture = {
  schemaVersion: CALIBRATION_SCHEMA_VERSION,
  kind: 'economy-calibration-pack',
  packId: 'fixture:economy-calibration',
  dataCutoff: '1990-12-31',
  sources: [
    {
      sourceId: 'source:synthetic-economy',
      label: 'Synthetic economy calibration fixture',
      sourceKind: 'generated-test',
      locator: 'fixture://economy-calibration/historical-periods',
      trust: 'test-only',
    },
  ],
  profiles: [
    {
      schemaVersion: CALIBRATION_SCHEMA_VERSION,
      kind: 'economy-calibration-profile',
      profileId: 'economy:baseline',
      version: '1980-v1',
      parameterVersion: 'params-1980-v1',
      validFrom: '1980-01-01',
      validTo: '1985-01-01',
      parameters: {
        foodCostMultiplier: 1.2,
        wageMultiplier: 0.8,
      },
      sourceIds: ['source:synthetic-economy'],
    },
    {
      schemaVersion: CALIBRATION_SCHEMA_VERSION,
      kind: 'economy-calibration-profile',
      profileId: 'economy:baseline',
      version: '1985-v1',
      parameterVersion: 'params-1985-v1',
      validFrom: '1985-01-01',
      validTo: '1990-01-01',
      parameters: {
        foodCostMultiplier: 1.4,
        wageMultiplier: 0.9,
      },
      sourceIds: ['source:synthetic-economy'],
    },
  ],
} satisfies CalibrationPack

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function expectValidation(code: string, input: unknown): void {
  assert.throws(
    () => loadCalibrationPack(input),
    (error: unknown) => error instanceof CalibrationValidationError && error.code === code,
  )
}

test('selects the historical profile by inclusive start and exclusive end cutoff', () => {
  const pack = loadCalibrationPack(syntheticFixture)

  const atStart = selectCalibrationProfile(pack, '1985-01-01')
  assert.equal(atStart.status, 'resolved')
  if (atStart.status === 'resolved') {
    assert.equal(atStart.profile.version, '1985-v1')
  }

  const atEnd = selectCalibrationProfile(pack, '1990-01-01')
  assert.equal(atEnd.status, 'OPEN')
  if (atEnd.status === 'OPEN') {
    assert.equal(atEnd.reason, 'MISSING_CALIBRATION_PROFILE')
  }

  const afterPackCutoff = selectCalibrationProfile(pack, '1991-01-02')
  assert.equal(afterPackCutoff.status, 'OPEN')
  if (afterPackCutoff.status === 'OPEN') {
    assert.equal(afterPackCutoff.reason, 'AFTER_DATA_CUTOFF')
  }
})

test('preserves explicit source provenance on a resolved selection', () => {
  const loaded = loadCalibrationProfile(syntheticFixture, '1982-06-01')

  assert.equal(loaded.status, 'resolved')
  if (loaded.status === 'resolved') {
    assert.deepEqual(loaded.provenance, [syntheticFixture.sources[0]])
    assert.equal(loaded.profile.parameterVersion, 'params-1980-v1')
  }
})

test('produces deterministic sorted contributions and totals', () => {
  const selection = loadCalibrationProfile(syntheticFixture, '1986-06-01')
  const first = explainCalibrationImpact(selection, {
    wageMultiplier: 100,
    foodCostMultiplier: 50,
  })
  const second = explainCalibrationImpact(selection, {
    foodCostMultiplier: 50,
    wageMultiplier: 100,
  })

  assert.deepEqual(first, second)
  assert.equal(first.status, 'resolved')
  if (first.status === 'resolved') {
    assert.deepEqual(first.contributions.map((item) => item.parameterId), [
      'foodCostMultiplier',
      'wageMultiplier',
    ])
    assert.deepEqual(first.contributions, [
      {
        parameterId: 'foodCostMultiplier',
        baseline: 50,
        multiplier: 1.4,
        calibrated: 70,
        delta: 20,
      },
      {
        parameterId: 'wageMultiplier',
        baseline: 100,
        multiplier: 0.9,
        calibrated: 90,
        delta: -10,
      },
    ])
    assert.equal(first.baseTotal, 150)
    assert.equal(first.calibratedTotal, 160)
    assert.equal(first.delta, 10)
  }
})

test('keeps missing calibration OPEN instead of defaulting to another profile', () => {
  const pack = loadCalibrationPack(syntheticFixture)
  const selection = selectCalibrationProfile(pack, '1979-12-31')
  const explanation = explainCalibrationImpact(selection, { foodCostMultiplier: 100 })

  assert.deepEqual(selection, {
    status: 'OPEN',
    asOf: '1979-12-31',
    profileId: 'economy:baseline',
    reason: 'MISSING_CALIBRATION_PROFILE',
    message: 'No calibration profile covers 1979-12-31.',
  })
  assert.deepEqual(explanation, {
    status: 'OPEN',
    asOf: '1979-12-31',
    profileId: 'economy:baseline',
    reason: 'MISSING_CALIBRATION_PROFILE',
    message: 'No calibration profile covers 1979-12-31.',
    contributions: [],
  })
})

test('rejects a profile that references missing provenance', () => {
  const invalid = clone(syntheticFixture)
  invalid.profiles[0]!.sourceIds = ['source:missing']
  expectValidation('MISSING_SOURCE', invalid)
})
