import assert from 'node:assert/strict'
import test from 'node:test'

import {
  basisPoints,
  halere,
  isBasisPoints,
  isHalere,
  isNonNegativeInteger,
  nonNegativeInteger,
  tryBasisPoints,
  tryHalere,
  tryNonNegativeInteger,
} from '../../packages/shared/dist/index.js'

test('shared units accept the current safe-integer domain', () => {
  assert.equal(halere(1250), 1250)
  assert.equal(basisPoints(-25), -25)
  assert.equal(nonNegativeInteger(0), 0)
  assert.equal(isHalere(0), true)
  assert.equal(isBasisPoints(10_000), true)
  assert.equal(isNonNegativeInteger(42), true)
})

test('shared units reject fractional, non-finite, and negative values fail-closed', () => {
  assert.equal(isHalere(-1), false)
  assert.equal(isHalere(1.5), false)
  assert.equal(isBasisPoints(Number.POSITIVE_INFINITY), false)
  assert.equal(isNonNegativeInteger(-1), false)

  const halereFailure = tryHalere(-1)
  assert.equal(halereFailure.ok, false)
  if (!halereFailure.ok) assert.deepEqual(halereFailure.error, {
    code: 'INVALID_UNIT',
    message: 'Halere must be a non-negative safe integer.',
  })

  const basisPointsFailure = tryBasisPoints(1.25)
  assert.equal(basisPointsFailure.ok, false)
  if (!basisPointsFailure.ok) assert.equal(basisPointsFailure.error.code, 'INVALID_UNIT')

  const nonNegativeFailure = tryNonNegativeInteger(Number.NaN)
  assert.equal(nonNegativeFailure.ok, false)
  if (!nonNegativeFailure.ok) assert.equal(nonNegativeFailure.error.code, 'INVALID_UNIT')
})

test('throwing unit constructors reject invalid runtime inputs', () => {
  assert.throws(() => halere(-1), /non-negative safe integer/)
  assert.throws(() => basisPoints(1.5), /safe integer/)
  assert.throws(() => nonNegativeInteger(Number.POSITIVE_INFINITY), /non-negative safe integer/)
})
