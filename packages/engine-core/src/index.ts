import type { ISODate } from '@koryto26/shared';
import { FICTIONAL_SCENARIO_PACK } from '../../rulepacks/src/fixture.ts';
import type { FictionalScenarioPack } from '../../rulepacks/src/index.ts';

// The phase field is part of canonical state and therefore changes snapshot identity.
export const ENGINE_SCHEMA_VERSION = 3 as const;

export type DateString = ISODate;

export type ScheduleUnit = 'day' | 'month';
export type EnginePhase = 'briefing' | 'agenda' | 'negotiation';

export type NegotiationOutcome = 'accepted' | 'rejected' | 'countered' | 'deferred';

export interface NegotiationOffer {
  readonly offerId: string;
  readonly actorId: string;
  readonly subject: string;
  readonly expiresOn: DateString;
  readonly issuedDayIndex: number;
}

export interface NegotiationResolution {
  readonly offerId: string;
  readonly outcome: NegotiationOutcome;
  readonly reason: string;
  /** Bounded influence points on a 0–10 scale; never parliamentary seats. */
  readonly supportEffect: number;
}

export interface NegotiationState {
  readonly status: 'idle' | 'open' | 'offered' | NegotiationOutcome;
  readonly offer?: NegotiationOffer;
  readonly resolution?: NegotiationResolution;
}

export interface ScheduleDuration {
  readonly unit: ScheduleUnit;
  readonly amount: number;
}

export interface CanonicalState {
  readonly schemaVersion: typeof ENGINE_SCHEMA_VERSION;
  readonly seed: number;
  readonly date: DateString;
  readonly dayIndex: number;
  readonly paused: boolean;
  readonly treasury: number;
  readonly phase: EnginePhase;
  readonly scenario: FictionalScenarioPack;
  readonly negotiation: NegotiationState;
}

export type EngineCommand =
  | {
      readonly type: 'advance';
      readonly unit: ScheduleUnit;
      readonly amount: number;
    }
  | {
      readonly type: 'adjust-treasury';
      readonly delta: number;
    }
  | {
      readonly type: 'set-paused';
      readonly paused: boolean;
    }
  | {
      readonly type: 'open-agenda';
    }
  | { readonly type: 'open-negotiation' }
  | { readonly type: 'make-offer'; readonly offerId: string; readonly actorId: string; readonly subject: string; readonly expiresOn: string }
  | { readonly type: 'respond-to-offer'; readonly offerId: string };

export type EngineEvent =
  | { readonly type: 'phase-transition'; readonly from: EnginePhase; readonly to: EnginePhase }
  | { readonly type: 'offer-created'; readonly offerId: string; readonly actorId: string; readonly subject: string; readonly expiresOn: DateString }
  | { readonly type: 'negotiation-resolved'; readonly offerId: string; readonly outcome: NegotiationOutcome; readonly reason: string; readonly supportEffect: number };

export interface CommandApplication {
  readonly accepted: boolean;
  readonly state: CanonicalState;
  readonly errors: readonly string[];
  readonly eventSequence: readonly EngineEvent[];
}

export interface InvariantReport {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

export interface EngineSnapshot {
  readonly schemaVersion: typeof ENGINE_SCHEMA_VERSION;
  readonly state: CanonicalState;
  readonly hashInput: string;
  readonly hash: string;
}

export interface EngineViewModel {
  readonly date: DateString;
  readonly dayIndex: number;
  readonly month: number;
  readonly year: number;
  readonly paused: boolean;
  readonly treasury: number;
  readonly phase: EnginePhase;
  readonly scenario?: { readonly scenarioId: string; readonly title: string; readonly role: string; readonly totalSeats: number; readonly parties: readonly { readonly partyId: string; readonly label: string; readonly seats: number }[] };
  readonly negotiation?: EngineNegotiationProjection;
}

export interface EngineNegotiationProjection {
  readonly status: NegotiationState['status'];
  readonly offer?: Readonly<{
    readonly offerId: string;
    readonly actorId: string;
    readonly subject: string;
    readonly expiresOn: DateString;
  }>;
  readonly resolution?: Readonly<{
    readonly offerId: string;
    readonly outcome: NegotiationOutcome;
    readonly reason: string;
    readonly supportEffect: number;
  }>;
}

export interface Scheduler {
  readonly advance: (
    state: CanonicalState,
    duration: ScheduleDuration,
  ) => CanonicalState;
}

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MILLISECONDS_PER_DAY = 86_400_000;
const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;

export function createInitialState(
  seed: number,
  date: string = '2025-01-01',
): CanonicalState {
  if (!isIsoDate(date)) {
    throw new Error('Invalid initial date: expected YYYY-MM-DD');
  }
  const state: CanonicalState = {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    seed,
    date: date as DateString,
    dayIndex: 0,
    paused: false,
    treasury: 0,
    phase: 'briefing',
    scenario: FICTIONAL_SCENARIO_PACK,
    negotiation: { status: 'idle' },
  };
  const report = validateInvariants(state);
  if (!report.valid) {
    throw new Error(`Invalid initial state: ${report.errors.join('; ')}`);
  }
  return state;
}

export function createScheduler(): Scheduler {
  return {
    advance(state, duration) {
      const errors = validateStateAndDuration(state, duration);
      if (errors.length > 0) {
        throw new Error(errors.join('; '));
      }

      const nextDate =
        duration.unit === 'day'
          ? addDays(state.date, duration.amount)
          : addMonths(state.date, duration.amount);
      const elapsedDays = daysBetween(state.date, nextDate);

      return {
        ...state,
        date: nextDate,
        dayIndex: state.dayIndex + elapsedDays,
      };
    },
  };
}

const scheduler = createScheduler();

function rejectedApplication(state: CanonicalState, errors: readonly string[]): CommandApplication {
  return { accepted: false, state, errors, eventSequence: [] };
}

export function applyCommand(
  state: CanonicalState,
  command: EngineCommand,
): CommandApplication {
  const initialErrors = validateInvariants(state);
  if (initialErrors.errors.length > 0) {
    return rejectedApplication(state, initialErrors.errors);
  }

  const commandErrors = validateCommand(command);
  if (commandErrors.length > 0) {
    return rejectedApplication(state, commandErrors);
  }

  try {
    let nextState: CanonicalState;
    let eventSequence: readonly EngineEvent[] = [];
    switch (command.type) {
      case 'advance':
        nextState = scheduler.advance(state, command);
        break;
      case 'adjust-treasury':
        nextState = {
          ...state,
          treasury: state.treasury + command.delta,
        };
        break;
      case 'set-paused':
        nextState = { ...state, paused: command.paused };
        break;
      case 'open-agenda':
        if (state.phase !== 'briefing') {
          return rejectedApplication(state, ['INVALID_PHASE_TRANSITION: open-agenda requires briefing phase']);
        }
        nextState = { ...state, phase: 'agenda' };
        eventSequence = [{ type: 'phase-transition', from: state.phase, to: nextState.phase }];
        break;
      case 'open-negotiation':
        if (state.phase !== 'agenda') return rejectedApplication(state, ['INVALID_PHASE_TRANSITION: open-negotiation requires agenda phase']);
        nextState = { ...state, phase: 'negotiation', negotiation: { status: 'open' } };
        eventSequence = [{ type: 'phase-transition', from: state.phase, to: nextState.phase }];
        break;
      case 'make-offer': {
        if (state.phase !== 'negotiation' || !['open', 'countered', 'deferred'].includes(state.negotiation.status)) return rejectedApplication(state, ['INVALID_PHASE_TRANSITION: make-offer requires an open negotiation']);
        const actor = state.scenario.parties.find((party) => party.partyId === command.actorId);
        if (actor === undefined) return rejectedApplication(state, ['UNKNOWN_ACTOR: offer actor is not in the fictional scenario']);
        if (command.expiresOn <= state.date) return rejectedApplication(state, ['EXPIRED_OFFER: offer expiry must be after the current date']);
        nextState = { ...state, negotiation: { status: 'offered', offer: { offerId: command.offerId, actorId: actor.partyId, subject: command.subject, expiresOn: command.expiresOn as DateString, issuedDayIndex: state.dayIndex } } };
        eventSequence = [{ type: 'offer-created', offerId: command.offerId, actorId: actor.partyId, subject: command.subject, expiresOn: command.expiresOn as DateString }];
        break;
      }
      case 'respond-to-offer': {
        const offer = state.negotiation.offer;
        if (state.phase !== 'negotiation' || state.negotiation.status !== 'offered' || offer === undefined) return rejectedApplication(state, ['INVALID_PHASE_TRANSITION: respond-to-offer requires an active offer']);
        if (offer.offerId !== command.offerId) return rejectedApplication(state, ['REQUEST_MISMATCH: response offerId does not match the active offer']);
        if (state.date >= offer.expiresOn) return rejectedApplication(state, ['EXPIRED_OFFER: the offer is no longer active']);
        const score = deterministicResponseScore(state.seed, offer);
        const outcome: NegotiationOutcome = (['accepted', 'rejected', 'countered', 'deferred'] as const)[score];
        const reason = outcome === 'accepted' ? 'Synthetic rule: offer aligns with the actor mandate.' : outcome === 'rejected' ? 'Synthetic rule: offer conflicts with the actor mandate.' : outcome === 'countered' ? 'Synthetic rule: actor requests a different concession.' : 'Synthetic rule: actor defers the decision.';
        nextState = { ...state, negotiation: { status: outcome, offer, resolution: { offerId: offer.offerId, outcome, reason, supportEffect: outcome === 'accepted' ? 10 : outcome === 'countered' ? 3 : 0 } } };
        eventSequence = [{ type: 'negotiation-resolved', offerId: offer.offerId, outcome, reason, supportEffect: outcome === 'accepted' ? 10 : outcome === 'countered' ? 3 : 0 }];
        break;
      }
    }

    const nextErrors = validateInvariants(nextState);
    if (nextErrors.errors.length > 0) {
      return rejectedApplication(state, nextErrors.errors);
    }
    return { accepted: true, state: nextState, errors: [], eventSequence };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Command application failed';
    return rejectedApplication(state, [message]);
  }
}

export function createSnapshot(state: CanonicalState): EngineSnapshot {
  const report = validateInvariants(state);
  if (!report.valid) {
    throw new Error(`Cannot snapshot invalid state: ${report.errors.join('; ')}`);
  }
  const canonicalState = {
    schemaVersion: state.schemaVersion,
    seed: state.seed,
    date: state.date,
    dayIndex: state.dayIndex,
    paused: state.paused,
    treasury: state.treasury,
    phase: state.phase,
    scenario: state.scenario,
    negotiation: state.negotiation,
  };
  const hashInput = JSON.stringify(canonicalState);
  return {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    state: canonicalState,
    hashInput,
    hash: `fnv1a64:${hash64(hashInput)}`,
  };
}

export function toViewModel(state: CanonicalState): EngineViewModel {
  const report = validateInvariants(state);
  if (!report.valid) {
    throw new Error(`Cannot create view model from invalid state: ${report.errors.join('; ')}`);
  }
  const [year, month] = state.date.split('-').map(Number);
  const view: EngineViewModel = {
    date: state.date,
    dayIndex: state.dayIndex,
    month,
    year,
    paused: state.paused,
    treasury: state.treasury,
    phase: state.phase,
  };
  if (state.phase === 'negotiation') {
    const negotiation: EngineNegotiationProjection = {
      status: state.negotiation.status,
      ...(state.negotiation.offer === undefined ? {} : {
        offer: {
          offerId: state.negotiation.offer.offerId,
          actorId: state.negotiation.offer.actorId,
          subject: state.negotiation.offer.subject,
          expiresOn: state.negotiation.offer.expiresOn,
        },
      }),
      ...(state.negotiation.resolution === undefined ? {} : {
        resolution: {
          offerId: state.negotiation.resolution.offerId,
          outcome: state.negotiation.resolution.outcome,
          reason: state.negotiation.resolution.reason,
          supportEffect: state.negotiation.resolution.supportEffect,
        },
      }),
    };
    return {
      ...view,
      scenario: {
        scenarioId: state.scenario.scenarioId,
        title: state.scenario.title,
        role: state.scenario.role.label,
        totalSeats: state.scenario.totalSeats,
        parties: state.scenario.parties.map(({ partyId, label, seats }) => ({ partyId, label, seats })),
      },
      negotiation,
    };
  }
  return view;
}

export function validateInvariants(state: CanonicalState): InvariantReport {
  const errors: string[] = [];
  if (!isRecord(state)) {
    return { valid: false, errors: ['state must be an object'] };
  }
  if (state.schemaVersion !== ENGINE_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${ENGINE_SCHEMA_VERSION}`);
  }
  if (!Number.isSafeInteger(state.seed) || state.seed < 0) {
    errors.push('seed must be a non-negative safe integer');
  }
  if (!isIsoDate(state.date)) {
    errors.push('date must be a valid ISO calendar date (YYYY-MM-DD)');
  }
  if (!Number.isSafeInteger(state.dayIndex) || state.dayIndex < 0) {
    errors.push('dayIndex must be a non-negative safe integer');
  }
  if (typeof state.paused !== 'boolean') {
    errors.push('paused must be boolean');
  }
  if (!Number.isSafeInteger(state.treasury)) {
    errors.push('treasury must be a safe integer');
  }
  if (state.phase !== 'briefing' && state.phase !== 'agenda' && state.phase !== 'negotiation') {
    errors.push('phase must be briefing, agenda, or negotiation');
  }
  if (state.scenario !== FICTIONAL_SCENARIO_PACK || !['idle', 'open', 'offered', 'accepted', 'rejected', 'countered', 'deferred'].includes(state.negotiation.status)) errors.push('scenario and negotiation state are invalid');
  return { valid: errors.length === 0, errors };
}

function validateCommand(command: EngineCommand): string[] {
  if (!isRecord(command) || typeof command.type !== 'string') {
    return ['command must have a supported type'];
  }
  switch (command.type) {
    case 'advance':
      if (!hasExactKeys(command, ['type', 'unit', 'amount'])) return ['advance command has unexpected fields'];
      return validateStateAndDuration(
        createInitialState(0),
        command as ScheduleDuration,
      );
    case 'adjust-treasury':
      if (!hasExactKeys(command, ['type', 'delta'])) return ['adjust-treasury command has unexpected fields'];
      return Number.isSafeInteger(command.delta)
        ? []
        : ['adjust-treasury.delta must be a safe integer'];
    case 'set-paused':
      if (!hasExactKeys(command, ['type', 'paused'])) return ['set-paused command has unexpected fields'];
      return typeof command.paused === 'boolean'
        ? []
        : ['set-paused.paused must be boolean'];
    case 'open-agenda':
      return hasExactKeys(command, ['type'])
        ? []
        : ['open-agenda command must not contain a payload or additional fields'];
    case 'open-negotiation':
      return hasExactKeys(command, ['type']) ? [] : ['open-negotiation command must not contain a payload or additional fields'];
    case 'make-offer':
      return hasExactKeys(command, ['type', 'offerId', 'actorId', 'subject', 'expiresOn']) && typeof command.offerId === 'string' && command.offerId.trim().length > 0 && typeof command.actorId === 'string' && command.actorId.trim().length > 0 && typeof command.subject === 'string' && command.subject.trim().length > 0 && isIsoDate(command.expiresOn)
        ? [] : ['make-offer command is malformed'];
    case 'respond-to-offer':
      return hasExactKeys(command, ['type', 'offerId']) && typeof command.offerId === 'string' && command.offerId.trim().length > 0 ? [] : ['respond-to-offer command is malformed'];
    default: {
      const unsupported = command as unknown as { readonly type: string };
      return [`unsupported command type: ${unsupported.type}`];
    }
  }
}

function deterministicResponseScore(seed: number, offer: NegotiationOffer): number {
  let score = seed >>> 0;
  for (const character of `${offer.actorId}|${offer.subject}|${offer.offerId}`) score = (score * 31 + character.charCodeAt(0)) >>> 0;
  return score % 4;
}

function validateStateAndDuration(
  state: CanonicalState,
  duration: ScheduleDuration,
): string[] {
  const errors: string[] = [];
  if (!isRecord(duration) || (duration.unit !== 'day' && duration.unit !== 'month')) {
    errors.push('schedule unit must be day or month');
  }
  if (!Number.isSafeInteger(duration.amount) || duration.amount <= 0) {
    errors.push('schedule amount must be a positive safe integer');
  }
  if (validateInvariants(state).errors.length > 0) {
    errors.push('scheduler state must satisfy invariants');
  }
  return errors;
}

function isRecord(value: unknown): value is Record<string, never> {
  return typeof value === 'object' && value !== null;
}

function hasExactKeys(value: object, keys: readonly string[]): boolean {
  const expected = new Set(keys);
  return Object.keys(value).length === expected.size && Object.keys(value).every((key) => expected.has(key));
}

function isIsoDate(value: unknown): value is DateString {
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
  return true;
}

function parseDate(date: DateString): { readonly year: number; readonly month: number; readonly day: number } {
  const match = ISO_DATE_PATTERN.exec(date);
  if (match === null) {
    throw new Error('date must be a valid ISO calendar date (YYYY-MM-DD)');
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function addDays(date: DateString, amount: number): DateString {
  const source = parseDate(date);
  const utc = utcDate(source.year, source.month, source.day);
  utc.setUTCDate(utc.getUTCDate() + amount);
  return formatDate(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
}

function addMonths(date: DateString, amount: number): DateString {
  let result = date;
  for (let index = 0; index < amount; index += 1) {
    const current = parseDate(result);
    const monthIndex = current.year * 12 + (current.month - 1) + 1;
    const year = Math.floor(monthIndex / 12);
    const month = (monthIndex % 12) + 1;
    const day = Math.min(current.day, daysInMonth(year, month));
    result = formatDate(year, month, day);
  }
  return result;
}

function daysBetween(start: DateString, end: DateString): number {
  const startParts = parseDate(start);
  const endParts = parseDate(end);
  const difference =
    (utcDate(endParts.year, endParts.month, endParts.day).getTime() -
      utcDate(startParts.year, startParts.month, startParts.day).getTime()) /
    MILLISECONDS_PER_DAY;
  if (!Number.isSafeInteger(difference) || difference < 0) {
    throw new Error('scheduler produced an invalid elapsed day count');
  }
  return difference;
}

function daysInMonth(year: number, month: number): number {
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return utcDate(nextYear, nextMonth, 1).getUTCDate() === 1
    ? new Date(utcDate(nextYear, nextMonth, 1).getTime() - MILLISECONDS_PER_DAY).getUTCDate()
    : 0;
}

function utcDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

function formatDate(year: number, month: number, day: number): DateString {
  if (year < 0 || year > 9999) {
    throw new Error('scheduler date exceeded the supported four-digit ISO range');
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` as DateString;
}

function hash64(input: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= BigInt(input.charCodeAt(index));
    hash = (hash * FNV_PRIME) & UINT64_MASK;
  }
  return hash.toString(16).padStart(16, '0');
}
