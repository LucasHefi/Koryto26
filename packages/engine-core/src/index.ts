import type { ISODate } from '@koryto26/shared';

export const ENGINE_SCHEMA_VERSION = 2 as const;

export type DateString = ISODate;

export type ScheduleUnit = 'day' | 'month';

export interface ScheduleDuration {
  readonly unit: ScheduleUnit;
  readonly amount: number;
}

export interface FiscalLedger {
  readonly unit: 'synthetic-million-currency-units';
  readonly period: 'monthly';
  readonly taxRevenue: number;
  readonly spending: number;
  readonly balance: number;
  readonly debtChange: number;
  readonly publicDebt: number;
}

export interface CanonicalState {
  readonly schemaVersion: typeof ENGINE_SCHEMA_VERSION;
  readonly seed: number;
  readonly date: DateString;
  readonly dayIndex: number;
  readonly paused: boolean;
  readonly treasury: number;
  readonly fiscalLedger: FiscalLedger;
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
      readonly type: 'record-fiscal-period';
      readonly taxRevenue: number;
      readonly spending: number;
      readonly debtChange: number;
    };

export type EngineEvent =
  | {
      readonly type: 'advance';
      readonly unit: ScheduleUnit;
      readonly amount: number;
      readonly fromDate: DateString;
      readonly toDate: DateString;
      readonly fromDayIndex: number;
      readonly toDayIndex: number;
    }
  | {
      readonly type: 'adjust-treasury';
      readonly delta: number;
      readonly fromTreasury: number;
      readonly toTreasury: number;
    }
  | {
      readonly type: 'set-paused';
      readonly fromPaused: boolean;
      readonly toPaused: boolean;
    }
  | {
      readonly type: 'record-fiscal-period';
      readonly taxRevenue: number;
      readonly spending: number;
      readonly balance: number;
      readonly debtChange: number;
      readonly fromPublicDebt: number;
      readonly toPublicDebt: number;
    };

export interface CommandApplication {
  readonly accepted: boolean;
  readonly state: CanonicalState;
  readonly errors: readonly string[];
  readonly events: readonly EngineEvent[];
}

export interface InvariantReport {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

export interface EngineSnapshot {
  readonly schemaVersion: typeof ENGINE_SCHEMA_VERSION;
  readonly state: CanonicalState;
  readonly fiscalLedger: FiscalLedger;
  readonly hashInput: string;
  readonly hash: string;
}

export interface EngineReplayStep {
  readonly command: unknown;
  readonly accepted: boolean;
  readonly snapshot: EngineSnapshot;
  readonly hashInput: string;
  readonly hash: string;
  readonly events: readonly EngineEvent[];
  readonly errors: readonly string[];
}

export interface EngineReplayResult {
  readonly initialSnapshot: EngineSnapshot;
  readonly steps: readonly EngineReplayStep[];
  readonly finalSnapshot: EngineSnapshot;
  readonly finalState: CanonicalState;
  readonly finalViewModel: EngineViewModel;
}

export interface EngineViewModel {
  readonly date: DateString;
  readonly dayIndex: number;
  readonly month: number;
  readonly year: number;
  readonly paused: boolean;
  readonly treasury: number;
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
    fiscalLedger: {
      unit: 'synthetic-million-currency-units',
      period: 'monthly',
      taxRevenue: 0,
      spending: 0,
      balance: 0,
      debtChange: 0,
      publicDebt: 0,
    },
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
const EMPTY_EVENTS: readonly EngineEvent[] = Object.freeze([]);

export function applyCommand(
  state: CanonicalState,
  command: EngineCommand,
): CommandApplication {
  const initialErrors = validateInvariants(state);
  if (initialErrors.errors.length > 0) {
    return rejected(state, initialErrors.errors);
  }

  const normalized = normalizeCommand(command);
  if (normalized.errors.length > 0) {
    return rejected(state, normalized.errors);
  }

  const safeCommand = normalized.command;
  if (safeCommand === undefined) {
    return rejected(state, ['command could not be inspected safely']);
  }

  const commandErrors = validateCommand(safeCommand);
  if (commandErrors.length > 0) {
    return rejected(state, commandErrors);
  }

  try {
    let nextState: CanonicalState;
    switch (safeCommand.type) {
      case 'advance':
        nextState = scheduler.advance(state, safeCommand);
        break;
      case 'adjust-treasury':
        nextState = {
          ...state,
          treasury: state.treasury + safeCommand.delta,
        };
        break;
      case 'set-paused':
        nextState = { ...state, paused: safeCommand.paused };
        break;
      case 'record-fiscal-period': {
        const ledger = state.fiscalLedger;
        const balance = safeCommand.taxRevenue - safeCommand.spending;
        const publicDebt = ledger.publicDebt + safeCommand.debtChange;
        if (!Number.isSafeInteger(balance)) {
          return rejected(state, ['record-fiscal-period balance must be a safe integer']);
        }
        if (!Number.isSafeInteger(publicDebt)) {
          return rejected(state, ['record-fiscal-period publicDebt must be a safe integer']);
        }
        if (publicDebt < 0) {
          return rejected(state, ['record-fiscal-period would make publicDebt negative']);
        }
        nextState = {
          ...state,
          fiscalLedger: {
            ...ledger,
            taxRevenue: safeCommand.taxRevenue,
            spending: safeCommand.spending,
            balance,
            debtChange: safeCommand.debtChange,
            publicDebt,
          },
        };
        break;
      }
    }

    const nextErrors = validateInvariants(nextState);
    if (nextErrors.errors.length > 0) {
      return rejected(state, nextErrors.errors);
    }
    return { accepted: true, state: nextState, errors: [], events: Object.freeze([createEvent(safeCommand, state, nextState)]) };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Command application failed';
    return rejected(state, [message]);
  }
}

function rejected(state: CanonicalState, errors: readonly string[]): CommandApplication {
  return { accepted: false, state, errors, events: EMPTY_EVENTS };
}

function createEvent(command: EngineCommand, before: CanonicalState, after: CanonicalState): EngineEvent {
  switch (command.type) {
    case 'advance':
      return Object.freeze({
        type: command.type,
        unit: command.unit,
        amount: command.amount,
        fromDate: before.date,
        toDate: after.date,
        fromDayIndex: before.dayIndex,
        toDayIndex: after.dayIndex,
      });
    case 'adjust-treasury':
      return Object.freeze({
        type: command.type,
        delta: command.delta,
        fromTreasury: before.treasury,
        toTreasury: after.treasury,
      });
    case 'set-paused':
      return Object.freeze({
        type: command.type,
        fromPaused: before.paused,
        toPaused: after.paused,
      });
    case 'record-fiscal-period':
      return Object.freeze({
        type: command.type,
        taxRevenue: command.taxRevenue,
        spending: command.spending,
        balance: after.fiscalLedger.balance,
        debtChange: command.debtChange,
        fromPublicDebt: before.fiscalLedger.publicDebt,
        toPublicDebt: after.fiscalLedger.publicDebt,
      });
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
    fiscalLedger: { ...state.fiscalLedger },
  };
  const hashInput = JSON.stringify(canonicalState);
  return {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    state: canonicalState,
    fiscalLedger: canonicalState.fiscalLedger,
    hashInput,
    hash: `fnv1a64:${hash64(hashInput)}`,
  };
}

export function replayCommands(
  initialState: CanonicalState,
  commands: readonly unknown[],
): EngineReplayResult {
  let initialReport: InvariantReport;
  try {
    initialReport = validateInvariants(initialState);
  } catch {
    throw new Error('Cannot replay invalid initial state: state could not be inspected safely');
  }
  if (!initialReport.valid) {
    throw new Error(`Cannot replay invalid initial state: ${initialReport.errors.join('; ')}`);
  }

  let state = initialState;
  const initialSnapshot = deepFreeze(createSnapshot(state));
  let previousSnapshot = initialSnapshot;
  const steps: EngineReplayStep[] = [];

  for (let index = 0; index < commands.length; index += 1) {
    const command = commands[index];
    const application = command === undefined
      ? { accepted: false, state, errors: [`command is missing at replay index ${index}`], events: EMPTY_EVENTS }
      : applyCommand(state, command as EngineCommand);
    state = application.state;
    if (application.accepted) {
      previousSnapshot = deepFreeze(createSnapshot(state));
    }
    const snapshot = previousSnapshot;
    steps.push(deepFreeze({
      command: application.accepted
        ? cloneReplayCommand(command)
        : command === undefined ? undefined : null,
      accepted: application.accepted,
      snapshot,
      hashInput: snapshot.hashInput,
      hash: snapshot.hash,
      events: deepFreeze([...application.events]),
      errors: deepFreeze([...application.errors]),
    }));
  }

  const finalSnapshot = steps.length === 0
    ? initialSnapshot
    : steps[steps.length - 1]!.snapshot;
  return deepFreeze({
    initialSnapshot,
    steps: deepFreeze(steps),
    finalSnapshot,
    finalState: finalSnapshot.state,
    finalViewModel: deepFreeze(toViewModel(finalSnapshot.state)),
  });
}

function cloneReplayCommand(command: unknown): unknown {
  if (command === undefined) {
    return undefined;
  }
  try {
    return deepFreeze((globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(command));
  } catch {
    return null;
  }
}

function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return value;
  }
  seen.add(value);
  for (const child of Object.values(value as Record<string, unknown>)) {
    deepFreeze(child, seen);
  }
  return Object.freeze(value);
}

export function toViewModel(state: CanonicalState): EngineViewModel {
  const report = validateInvariants(state);
  if (!report.valid) {
    throw new Error(`Cannot create view model from invalid state: ${report.errors.join('; ')}`);
  }
  const [year, month] = state.date.split('-').map(Number);
  return {
    date: state.date,
    dayIndex: state.dayIndex,
    month,
    year,
    paused: state.paused,
    treasury: state.treasury,
  };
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
  const ledger = state.fiscalLedger;
  if (!isRecord(ledger)) {
    errors.push('fiscalLedger must be an object');
  } else {
    if (ledger.unit !== 'synthetic-million-currency-units') errors.push('fiscalLedger.unit must be synthetic-million-currency-units');
    if (ledger.period !== 'monthly') errors.push('fiscalLedger.period must be monthly');
    if (!Number.isSafeInteger(ledger.taxRevenue) || ledger.taxRevenue < 0) errors.push('fiscalLedger.taxRevenue must be a non-negative safe integer');
    if (!Number.isSafeInteger(ledger.spending) || ledger.spending < 0) errors.push('fiscalLedger.spending must be a non-negative safe integer');
    if (!Number.isSafeInteger(ledger.balance) || ledger.balance !== ledger.taxRevenue - ledger.spending) errors.push('fiscalLedger.balance must equal taxRevenue - spending');
    if (!Number.isSafeInteger(ledger.debtChange)) errors.push('fiscalLedger.debtChange must be a safe integer');
    if (!Number.isSafeInteger(ledger.publicDebt) || ledger.publicDebt < 0) errors.push('fiscalLedger.publicDebt must be a non-negative safe integer');
  }
  return { valid: errors.length === 0, errors };
}

function validateCommand(command: EngineCommand): string[] {
  if (!isRecord(command) || typeof command.type !== 'string') {
    return ['command must have a supported type'];
  }
  switch (command.type) {
    case 'advance':
      return validateStateAndDuration(
        createInitialState(0),
        command as ScheduleDuration,
      );
    case 'adjust-treasury':
      return Number.isSafeInteger(command.delta)
        ? []
        : ['adjust-treasury.delta must be a safe integer'];
    case 'set-paused':
      return typeof command.paused === 'boolean'
        ? []
        : ['set-paused.paused must be boolean'];
    case 'record-fiscal-period': {
      const fiscal = command as Extract<EngineCommand, { readonly type: 'record-fiscal-period' }>;
      const errors: string[] = [];
      if (!Number.isSafeInteger(fiscal.taxRevenue) || fiscal.taxRevenue < 0) errors.push('record-fiscal-period.taxRevenue must be a non-negative safe integer');
      if (!Number.isSafeInteger(fiscal.spending) || fiscal.spending < 0) errors.push('record-fiscal-period.spending must be a non-negative safe integer');
      if (!Number.isSafeInteger(fiscal.debtChange)) errors.push('record-fiscal-period.debtChange must be a safe integer');
      return errors;
    }
    default: {
      const unsupported = command as unknown as { readonly type: string };
      return [`unsupported command type: ${unsupported.type}`];
    }
  }
}

function normalizeCommand(command: unknown): { readonly command?: EngineCommand; readonly errors: readonly string[] } {
  try {
    if (typeof command !== 'object' || command === null || Array.isArray(command)) {
      return { errors: ['command must be a plain object'] };
    }
    const prototype = Object.getPrototypeOf(command);
    if (prototype !== Object.prototype && prototype !== null) {
      return { errors: ['command must be a plain object'] };
    }

    const keys = Reflect.ownKeys(command);
    const stringKeys = keys.filter((key): key is string => typeof key === 'string');
    if (stringKeys.length !== keys.length) {
      return { errors: ['command keys must be strings'] };
    }
    const descriptors = new Map<string, PropertyDescriptor>();
    for (const key of stringKeys) {
      const descriptor = Object.getOwnPropertyDescriptor(command, key);
      if (descriptor === undefined || !('value' in descriptor)) {
        return { errors: ['command could not be inspected safely'] };
      }
      descriptors.set(key, descriptor);
    }

    const typeDescriptor = descriptors.get('type');
    if (typeDescriptor === undefined || typeof typeDescriptor.value !== 'string') {
      return { errors: ['command must have a supported type'] };
    }

    const expectedKeys = commandKeys(typeDescriptor.value);
    if (expectedKeys === undefined) {
      return { errors: [`unsupported command type: ${typeDescriptor.value}`] };
    }
    if (stringKeys.length !== expectedKeys.length || expectedKeys.some((key) => !descriptors.has(key))) {
      return { errors: [`${typeDescriptor.value} command must have exactly the keys: ${expectedKeys.join(', ')}`] };
    }

    const normalized: Record<string, unknown> = {};
    for (const key of expectedKeys) {
      normalized[key] = descriptors.get(key)!.value;
    }

    // Descriptor and scalar validation must precede this gate: structuredClone rejects proxies
    // without reading through their get trap, while accessor-backed objects are rejected above.
    const candidate = normalized as EngineCommand;
    const candidateErrors = validateCommand(candidate);
    if (candidateErrors.length > 0) {
      return { errors: candidateErrors };
    }
    (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(command);

    return { command: candidate, errors: [] };
  } catch {
    return { errors: ['command could not be inspected safely'] };
  }
}

function commandKeys(type: string): readonly string[] | undefined {
  switch (type) {
    case 'advance':
      return ['type', 'unit', 'amount'];
    case 'adjust-treasury':
      return ['type', 'delta'];
    case 'set-paused':
      return ['type', 'paused'];
    case 'record-fiscal-period':
      return ['type', 'taxRevenue', 'spending', 'debtChange'];
    default:
      return undefined;
  }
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
