import { err, ok, type ContractError, type Result } from './result.js';

export type ISODate = string & { readonly __type: 'ISODate' };
export type EntityId = string & { readonly __type: 'EntityId' };

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?Z)?$/;
const ENTITY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

export function isISODate(value: unknown): value is ISODate {
  if (typeof value !== 'string') {
    return false;
  }

  const match = ISO_DATE_PATTERN.exec(value);
  if (match === null) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return false;
  }

  if (match[4] === undefined) {
    return true;
  }

  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  return hour <= 23 && minute <= 59 && second <= 59;
}

export function tryISODate(value: unknown): Result<ISODate, ContractError> {
  return isISODate(value)
    ? ok(value)
    : err({ code: 'INVALID_ISO_DATE', message: 'Expected an ISO calendar date or UTC timestamp.' });
}

export function isoDate(value: string): ISODate {
  const result = tryISODate(value);
  if (result.ok === false) {
    throw new RangeError(result.error.message);
  }
  return result.value;
}

export function isEntityId(value: unknown): value is EntityId {
  return typeof value === 'string' && ENTITY_ID_PATTERN.test(value);
}

export function tryEntityId(value: unknown): Result<EntityId, ContractError> {
  return isEntityId(value)
    ? ok(value)
    : err({ code: 'INVALID_ENTITY_ID', message: 'EntityId must be 1–128 safe identifier characters.' });
}

export function entityId(value: string): EntityId {
  const result = tryEntityId(value);
  if (result.ok === false) {
    throw new RangeError(result.error.message);
  }
  return result.value;
}
