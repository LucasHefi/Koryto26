import { err, ok, type ContractError, type Result } from './result.js';

export type Halere = number & { readonly __unit: 'halere' };
export type BasisPoints = number & { readonly __unit: 'basis-points' };
export type NonNegativeInteger = number & { readonly __unit: 'non-negative-integer' };

function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number'
    && value === value
    && value !== Infinity
    && value !== -Infinity
    && value <= 9007199254740991
    && value >= -9007199254740991
    && Math.floor(value) === value;
}

function invalidUnit(message: string): ContractError {
  return { code: 'INVALID_UNIT', message };
}

export function isHalere(value: unknown): value is Halere {
  return isSafeInteger(value) && value >= 0;
}

export function isBasisPoints(value: unknown): value is BasisPoints {
  return isSafeInteger(value);
}

export function isNonNegativeInteger(value: unknown): value is NonNegativeInteger {
  return isSafeInteger(value) && value >= 0;
}

export function tryHalere(value: unknown): Result<Halere, ContractError> {
  return isHalere(value)
    ? ok(value)
    : err(invalidUnit('Halere must be a non-negative safe integer.'));
}

export function tryBasisPoints(value: unknown): Result<BasisPoints, ContractError> {
  return isBasisPoints(value)
    ? ok(value)
    : err(invalidUnit('Basis points must be a safe integer.'));
}

export function tryNonNegativeInteger(value: unknown): Result<NonNegativeInteger, ContractError> {
  return isNonNegativeInteger(value)
    ? ok(value)
    : err(invalidUnit('Value must be a non-negative safe integer.'));
}

export function halere(value: number): Halere {
  const result = tryHalere(value);
  if (result.ok === false) {
    throw new RangeError(result.error.message);
  }
  return result.value;
}

export function basisPoints(value: number): BasisPoints {
  const result = tryBasisPoints(value);
  if (result.ok === false) {
    throw new RangeError(result.error.message);
  }
  return result.value;
}

export function nonNegativeInteger(value: number): NonNegativeInteger {
  const result = tryNonNegativeInteger(value);
  if (result.ok === false) {
    throw new RangeError(result.error.message);
  }
  return result.value;
}

export const createHalere = halere;
export const createBasisPoints = basisPoints;
