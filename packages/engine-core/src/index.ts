import type { ISODate } from '@koryto26/shared';
import { applyCampaignAction, createGameCampaignState, normalizeCampaignAction, normalizeCampaignState } from './game-campaign.ts';
import type { CampaignAction, CampaignEvent, CampaignState } from './game-campaign.ts';
import { applyExpandedAction, createExpandedState, normalizeExpandedAction, normalizeExpandedState, toExpandedProjection, type ExpandedActionDTO, type ExpandedOperationId, type ExpandedState } from './expanded/index.ts';
import { detachExpandedPublicData } from './expanded/public.ts';
export * from './game-campaign.ts';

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

/** The single worker-owned timeline shared by legacy and synthetic commands. */
export interface CanonicalTimeline {
  readonly legacy: CanonicalState;
  readonly synthetic: SyntheticState;
  readonly sequence: number;
  readonly campaign?: CampaignState;
  readonly expanded?: ExpandedState;
}

export interface ExpandedCommandEvent {
  readonly type: 'expanded-command';
  readonly schemaVersion: 1;
  readonly command: ExpandedActionDTO;
  readonly operationId: ExpandedOperationId;
  readonly date: string;
}

export interface CanonicalTimelineSnapshot {
  readonly timeline: CanonicalTimeline;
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

export function createCanonicalTimeline(seed: number, date: string): CanonicalTimeline {
  return deepFreeze({ legacy: createInitialState(seed, date), synthetic: createSyntheticState(seed, date), sequence: 0 });
}

function synchronizeTimeline(timeline: CanonicalTimeline, legacy: CanonicalState, synthetic: SyntheticState, sequence: number): CanonicalTimeline {
  const date = legacy.date;
  const nextSynthetic = synthetic.date === date ? synthetic : { ...synthetic, date };
  return deepFreeze({ legacy, synthetic: nextSynthetic, sequence });
}

export function applyCanonicalLegacyCommand(timeline: CanonicalTimeline, command: EngineCommand, sequence: number): CommandApplication & { readonly timeline: CanonicalTimeline } {
  if (timeline.expanded !== undefined) return { ...rejected(timeline.legacy, ['An active expanded campaign owns the canonical timeline']), timeline };
  if (timeline.campaign !== undefined) return { ...rejected(timeline.legacy, ['An active campaign owns the canonical timeline']), timeline };
  const result = applyCommand(timeline.legacy, command);
  return result.accepted
    ? { ...result, timeline: synchronizeTimeline(timeline, result.state, timeline.synthetic, sequence) }
    : { ...result, timeline };
}

export function applyCanonicalSyntheticCommand(timeline: CanonicalTimeline, command: SyntheticCommand, sequence: number): SyntheticCommandApplication & { readonly timeline: CanonicalTimeline } {
  if (timeline.expanded !== undefined) return { accepted: false, state: timeline.synthetic, errors: Object.freeze(['An active expanded campaign owns the canonical timeline']), events: Object.freeze([]), timeline };
  if (timeline.campaign !== undefined) return { accepted: false, state: timeline.synthetic, errors: Object.freeze(['An active campaign owns the canonical timeline']), events: Object.freeze([]), timeline };
  const result = applySyntheticCommand(timeline.synthetic, command);
  if (!result.accepted) return { ...result, timeline };
  const legacy = timeline.legacy.date === result.state.date
    ? timeline.legacy
    : { ...timeline.legacy, date: result.state.date, dayIndex: timeline.legacy.dayIndex + daysBetween(timeline.legacy.date, result.state.date) };
  return { ...result, timeline: synchronizeTimeline(timeline, legacy, result.state, sequence) };
}

/** Campaign decisions are the only mutation authority once a campaign starts. */
export function applyCanonicalCampaignCommand(timeline: CanonicalTimeline, input: CampaignAction, sequence: number): { readonly accepted: boolean; readonly timeline: CanonicalTimeline; readonly errors: readonly string[]; readonly events: readonly CampaignEvent[] } {
  const reject = (error: string) => ({ accepted: false, timeline, errors: Object.freeze([error]), events: Object.freeze([]) });
  if (timeline.expanded !== undefined) return reject('An active expanded campaign owns the canonical timeline');
  const command = normalizeCampaignAction(input);
  if (command === undefined || !Number.isSafeInteger(sequence) || sequence <= timeline.sequence) return reject('Invalid campaign command or sequence');
  let campaign: CampaignState;
  let events: readonly CampaignEvent[];
  if (timeline.campaign === undefined) {
    if (command.intent !== 'start' || !['standard', 'mandate', 'crisis', 'career', 'sandbox'].includes(command.choice)) return reject('Start a campaign before making campaign decisions');
    const initial = createInitialState(timeline.legacy.seed, timeline.legacy.date);
    if (timeline.synthetic.sequence !== 0 || timeline.legacy.dayIndex !== 0 || timeline.synthetic.phase !== 'briefing' || JSON.stringify(timeline.legacy) !== JSON.stringify(initial)) return reject('A campaign requires a fresh timeline');
    try { campaign = createGameCampaignState(timeline.legacy.seed, timeline.legacy.date, command.choice as 'standard' | 'mandate' | 'crisis' | 'career' | 'sandbox', timeline.legacy.dayIndex); } catch { return reject('Invalid campaign origin'); }
    events = deepFreeze([{ type: 'campaign-command', intent: command.intent, choice: command.choice, date: campaign.date }]);
  } else {
    const result = applyCampaignAction(timeline.campaign, command);
    if (!result.accepted) return { ...result, timeline };
    campaign = result.state; events = result.events;
  }
  const legacy: CanonicalState = { ...timeline.legacy, date: campaign.date as DateString, dayIndex: campaign.dayIndex, treasury: campaign.economy.treasury, fiscalLedger: { unit: 'synthetic-million-currency-units', period: 'monthly', taxRevenue: campaign.economy.taxRevenue, spending: campaign.economy.spending, balance: campaign.economy.balance, debtChange: campaign.lastDebtChange, publicDebt: campaign.economy.publicDebt } };
  const next = deepFreeze({ legacy, synthetic: { ...timeline.synthetic, date: legacy.date }, sequence, campaign });
  return { accepted: true, timeline: next, errors: Object.freeze([]), events };
}

function validateCampaignTimeline(timeline: CanonicalTimeline): void {
  const c = timeline.campaign!; const l = timeline.legacy;
  if (c.seed !== l.seed || c.date !== l.date || c.dayIndex !== l.dayIndex || c.economy.treasury !== l.treasury || timeline.synthetic.date !== l.date || timeline.synthetic.seed !== l.seed || timeline.synthetic.sequence !== 0 || timeline.synthetic.phase !== 'briefing' || l.paused || l.fiscalLedger.taxRevenue !== c.economy.taxRevenue || l.fiscalLedger.spending !== c.economy.spending || l.fiscalLedger.balance !== c.economy.balance || l.fiscalLedger.publicDebt !== c.economy.publicDebt || l.fiscalLedger.debtChange !== c.lastDebtChange) throw new Error('Campaign and canonical timeline disagree');
}

/** Expanded commands share the existing timeline and its transport sequencing. */
export function applyCanonicalExpandedCommand(timeline: CanonicalTimeline, input: unknown, sequence: number): {
  readonly accepted: boolean; readonly timeline: CanonicalTimeline;
  readonly errors: readonly string[]; readonly events: readonly ExpandedCommandEvent[];
} {
  const reject = (message: string) => ({ accepted: false, timeline, errors: Object.freeze([message]), events: Object.freeze([]) });
  const command = normalizeExpandedAction(input);
  if (command === undefined || !Number.isSafeInteger(sequence) || sequence <= timeline.sequence) return reject('Invalid expanded command or sequence');
  if (timeline.campaign !== undefined) return reject('An active campaign owns the canonical timeline');
  let expanded: ExpandedState;
  if (timeline.expanded === undefined) {
    if (command.action.kind !== 'start') return reject('Start an expanded campaign before making decisions');
    const initial = createInitialState(timeline.legacy.seed, timeline.legacy.date);
    if (timeline.synthetic.sequence !== 0 || timeline.synthetic.phase !== 'briefing' || timeline.legacy.dayIndex !== 0 || JSON.stringify(timeline.legacy) !== JSON.stringify(initial)) return reject('An expanded campaign requires a fresh timeline');
    const created = createExpandedState({ seed: timeline.legacy.seed, initialDate: timeline.legacy.date, mode: command.action.mode }, command);
    if (created === undefined) return reject('Invalid expanded origin');
    expanded = created;
  } else {
    const result = applyExpandedAction(timeline.expanded, command);
    if (!result.accepted) return reject(result.errorCode ?? 'Expanded command rejected');
    expanded = result.state;
  }
  const projection = toExpandedProjection(expanded);
  const simulation = projection.simulation;
  const accounts = simulation.fiscal.accounts;
  const legacy: CanonicalState = {
    ...timeline.legacy, date: projection.date as DateString, dayIndex: projection.dayIndex,
    treasury: simulation.economy.treasury,
    fiscalLedger: { unit: 'synthetic-million-currency-units', period: 'monthly', taxRevenue: simulation.economy.taxRevenue,
      spending: simulation.economy.spending, balance: simulation.economy.balance, publicDebt: simulation.economy.publicDebt,
      debtChange: accounts === null ? 0 : accounts.borrowing - accounts.debtRepayment },
  };
  const next = deepFreeze({ legacy, synthetic: { ...timeline.synthetic, date: legacy.date }, sequence, expanded });
  const event: ExpandedCommandEvent = deepFreeze({ type: 'expanded-command', schemaVersion: 1, command, operationId: projection.operationId, date: projection.date });
  return { accepted: true, timeline: next, errors: Object.freeze([]), events: Object.freeze([event]) };
}

function requireExpandedState(input: unknown): ExpandedState {
  const state = normalizeExpandedState(input);
  if (state === undefined) throw new Error('Invalid expanded canonical state');
  return state;
}

function validateExpandedTimeline(timeline: CanonicalTimeline): void {
  if (timeline.campaign !== undefined) throw new Error('Campaign generations cannot share one timeline');
  const state = timeline.expanded!;
  const projection = toExpandedProjection(state);
  const c = projection.simulation; const l = timeline.legacy; const accounts = c.fiscal.accounts;
  if (!Number.isSafeInteger(timeline.sequence) || timeline.sequence < state.operationCount || state.origin.seed !== l.seed || c.date !== l.date || c.dayIndex !== l.dayIndex ||
    c.economy.treasury !== l.treasury || timeline.synthetic.date !== l.date || timeline.synthetic.seed !== l.seed ||
    timeline.synthetic.sequence !== 0 || timeline.synthetic.phase !== 'briefing' || l.paused ||
    l.fiscalLedger.taxRevenue !== c.economy.taxRevenue || l.fiscalLedger.spending !== c.economy.spending ||
    l.fiscalLedger.balance !== c.economy.balance || l.fiscalLedger.publicDebt !== c.economy.publicDebt ||
    l.fiscalLedger.debtChange !== (accounts === null ? 0 : accounts.borrowing - accounts.debtRepayment)) throw new Error('Expanded campaign and canonical timeline disagree');
}

export function createCanonicalTimelineSnapshot(timeline: CanonicalTimeline): CanonicalTimelineSnapshot {
  if (Object.prototype.hasOwnProperty.call(timeline, 'expanded')) {
    const normalized = normalizeCanonicalTimeline(timeline);
    const safe = deepFreeze({ legacy: createSnapshot(normalized.legacy).state, synthetic: createSyntheticSnapshot(normalized.synthetic).state,
      sequence: normalized.sequence, expanded: requireExpandedState(normalized.expanded) });
    validateExpandedTimeline(safe);
    const hashInput = JSON.stringify({ legacy: safe.legacy, synthetic: safe.synthetic, sequence: safe.sequence, expanded: safe.expanded });
    return deepFreeze({ timeline: safe, hashInput, hash: `fnv1a64:${hash64(hashInput)}` });
  }
  const safe = timeline.campaign === undefined ? deepFreeze(timeline) : deepFreeze({ ...timeline, campaign: normalizeCampaignState(timeline.campaign) });
  if (safe.campaign !== undefined) validateCampaignTimeline(safe);
  const hashInput = JSON.stringify({ legacy: safe.legacy, synthetic: safe.synthetic, sequence: safe.sequence, ...(safe.campaign === undefined ? {} : { campaign: safe.campaign }) });
  return deepFreeze({ timeline: safe, hashInput, hash: `fnv1a64:${hash64(hashInput)}` });
}

/** Consume an ordered transport slot without changing either domain state. */
export function consumeCanonicalTimelineSlot(timeline: CanonicalTimeline, sequence: number): CanonicalTimeline {
  if (!Number.isSafeInteger(sequence) || sequence <= timeline.sequence) throw new Error('Canonical transport sequence must advance');
  return deepFreeze({ ...timeline, sequence });
}

export type CanonicalReplayCommand =
  | { readonly kind: 'legacy'; readonly command: unknown }
  | { readonly kind: 'synthetic'; readonly command: unknown }
  | { readonly kind: 'campaign'; readonly command: unknown }
  | { readonly kind: 'expanded'; readonly command: unknown };
export interface CanonicalReplayStep {
  readonly command: CanonicalReplayCommand | null;
  readonly accepted: boolean;
  readonly snapshot: CanonicalTimelineSnapshot;
  readonly events: readonly (EngineEvent | SyntheticEvent | CampaignEvent | ExpandedCommandEvent)[];
  readonly errors: readonly string[];
}
export interface CanonicalReplayResult {
  readonly initialSnapshot: CanonicalTimelineSnapshot;
  readonly steps: readonly CanonicalReplayStep[];
  readonly finalSnapshot: CanonicalTimelineSnapshot;
  readonly finalTimeline: CanonicalTimeline;
}

/** Replays both command dialects against the same canonical timeline. */
export function replayCanonicalTimeline(initial: CanonicalTimeline, commands: readonly unknown[]): CanonicalReplayResult {
  const safeInitial = normalizeCanonicalTimeline(initial);
  const initialLegacy = createSnapshot(safeInitial.legacy);
  const initialSynthetic = createSyntheticSnapshot(safeInitial.synthetic);
  let timeline: CanonicalTimeline = deepFreeze({ legacy: initialLegacy.state, synthetic: initialSynthetic.state, sequence: safeInitial.sequence, ...(safeInitial.campaign === undefined ? {} : { campaign: normalizeCampaignState(safeInitial.campaign) }), ...(safeInitial.expanded === undefined ? {} : { expanded: requireExpandedState(safeInitial.expanded) }) });
  const initialSnapshot = createCanonicalTimelineSnapshot(timeline);
  let previous = initialSnapshot;
  const steps: CanonicalReplayStep[] = [];
  for (const input of commands) {
    const entry = normalizeCanonicalReplayCommand(input);
    if (entry === undefined) {
      steps.push(deepFreeze({ command: null, accepted: false, snapshot: previous, events: EMPTY_EVENTS, errors: Object.freeze(['replay command must identify a legacy, synthetic or campaign command']) }));
      continue;
    }
    const result = entry.kind === 'legacy'
      ? applyCanonicalLegacyCommand(timeline, entry.command as EngineCommand, timeline.sequence + 1)
      : entry.kind === 'synthetic' ? applyCanonicalSyntheticCommand(timeline, entry.command as SyntheticCommand, timeline.sequence + 1)
      : entry.kind === 'expanded' ? applyCanonicalExpandedCommand(timeline, entry.command, timeline.sequence + 1)
      : applyCanonicalCampaignCommand(timeline, entry.command as CampaignAction, timeline.sequence + 1);
    if (result.accepted) {
      timeline = result.timeline;
      previous = createCanonicalTimelineSnapshot(timeline);
    } else {
      // Rejected commands consume transport identity, but retain the prior
      // domain snapshot and nested state identities for replay consumers.
      timeline = consumeCanonicalTimelineSlot(timeline, timeline.sequence + 1);
    }
    steps.push(deepFreeze({ command: cloneReplayCommand(entry) as CanonicalReplayCommand, accepted: result.accepted, snapshot: previous, events: deepFreeze([...result.events]), errors: deepFreeze([...result.errors]) }));
  }
  const finalSnapshot = timeline.sequence === previous.timeline.sequence ? previous : createCanonicalTimelineSnapshot(timeline);
  return deepFreeze({ initialSnapshot, steps: Object.freeze(steps), finalSnapshot, finalTimeline: finalSnapshot.timeline });
}

function normalizeCanonicalTimeline(input: unknown): CanonicalTimeline {
  try {
    if (!isRecord(input) || Array.isArray(input)) throw new Error('timeline must be a plain object');
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) throw new Error('timeline must be a plain object');
    const keys = Reflect.ownKeys(input);
    if ((keys.length !== 3 && keys.length !== 4) || !['legacy', 'synthetic', 'sequence'].every((key) => keys.includes(key)) || keys.some((key) => typeof key !== 'string' || !['legacy', 'synthetic', 'sequence', 'campaign', 'expanded'].includes(key))) throw new Error('timeline shape is not exact');
    const descriptors = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(input, key)]));
    if ([...descriptors.values()].some((descriptor) => descriptor === undefined || !('value' in descriptor))) throw new Error('timeline contains an accessor');
    if (descriptors.has('expanded')) {
      // Validate each domain with its own bounds: the private simulation contains
      // 1000 cohorts, while public explanations allow shared immutable causes.
      if ([...descriptors.values()].some((descriptor) => !descriptor!.enumerable)) throw new Error('hidden timeline field');
      const sequence = descriptors.get('sequence')!.value;
      if (!Number.isSafeInteger(sequence) || sequence < 0) throw new Error('invalid expanded timeline sequence');
      const expanded = requireExpandedState(descriptors.get('expanded')!.value);
      const legacy = createSnapshot(detachExpandedPublicData(descriptors.get('legacy')!.value) as CanonicalState).state;
      const synthetic = createSyntheticSnapshot(detachExpandedPublicData(descriptors.get('synthetic')!.value) as SyntheticState).state;
      // Domain descriptor checks precede native cloning, which also rejects a
      // transparent Proxy around the otherwise valid top-level wrapper.
      (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(input);
      return { legacy, synthetic, sequence, expanded };
    }
    assertDataTree(input);
    // Descriptor validation must precede cloning so accessors are never invoked;
    // structuredClone then rejects transparent proxies without Node-only APIs.
    try { (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(input); } catch { throw new Error('timeline is not cloneable'); }
    const sequence = descriptors.get('sequence')!.value;
    if (!Number.isSafeInteger(sequence) || sequence < 0) throw new Error('timeline sequence is invalid');
    return { legacy: descriptors.get('legacy')!.value as CanonicalState, synthetic: descriptors.get('synthetic')!.value as SyntheticState, sequence, ...(descriptors.has('campaign') ? { campaign: normalizeCampaignState(descriptors.get('campaign')!.value) } : {}), ...(descriptors.has('expanded') ? { expanded: requireExpandedState(descriptors.get('expanded')!.value) } : {}) };
  } catch (error) {
    throw new Error(`Cannot replay invalid canonical timeline: ${error instanceof Error ? error.message : 'state could not be inspected safely'}`);
  }
}

export const replayCanonicalCommands = replayCanonicalTimeline;

function normalizeCanonicalReplayCommand(input: unknown): CanonicalReplayCommand | undefined {
  try {
    if (!isRecord(input) || Array.isArray(input)) return undefined;
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    const keys = Reflect.ownKeys(input);
    if (keys.length !== 2 || keys.some((key) => key !== 'kind' && key !== 'command')) return undefined;
    const kind = Object.getOwnPropertyDescriptor(input, 'kind');
    const command = Object.getOwnPropertyDescriptor(input, 'command');
    if (kind === undefined || !('value' in kind) || command === undefined || !('value' in command) || !['legacy', 'synthetic', 'campaign', 'expanded'].includes(kind.value)) return undefined;
    if (kind.value === 'expanded') {
      if (!kind.enumerable || !command.enumerable) return undefined;
      const normalized = normalizeExpandedAction(command.value);
      if (normalized === undefined) return undefined;
      try { (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(input); } catch { return undefined; }
      return { kind: 'expanded', command: normalized };
    }
    // Walk descriptors before cloning so nested accessors/cycles are rejected
    // without invoking them. The clone then rejects transparent proxies.
    assertDataTree(input);
    try { (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(input); } catch { return undefined; }
    return { kind: kind.value, command: command.value } as CanonicalReplayCommand;
  } catch { return undefined; }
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

/** A deliberately fictional, deterministic scenario used by the executable synthetic loop. */
export interface SyntheticFixture {
  readonly provenance: 'synthetic-test';
  readonly republicId: 'republic-veloria';
  readonly governmentId: 'government-1';
  readonly totalSeats: 100;
  readonly parties: readonly [
    { readonly id: 'party-aurora'; readonly name: 'Aurora'; readonly seats: 45 },
    { readonly id: 'party-birch'; readonly name: 'Birch'; readonly seats: 35 },
    { readonly id: 'party-cinder'; readonly name: 'Cinder'; readonly seats: 20 },
  ];
}

export type SyntheticPhase = 'briefing' | 'agenda' | 'negotiation' | 'legislation' | 'implementation' | 'media' | 'election' | 'complete';
export type SyntheticNegotiationOutcome = 'accepted' | 'rejected' | 'countered' | 'deferred';
export type SyntheticCommand =
  | { readonly type: 'synthetic-open-agenda' }
  | { readonly type: 'synthetic-open-negotiation' }
  | { readonly type: 'synthetic-make-offer'; readonly offerId: string; readonly actorId: string; readonly subject: string }
  | { readonly type: 'synthetic-respond-offer'; readonly outcome: SyntheticNegotiationOutcome; readonly reason?: string }
  | { readonly type: 'synthetic-propose-legislation'; readonly proposalId: string; readonly title: string }
  | { readonly type: 'synthetic-approve-legislation' }
  | { readonly type: 'synthetic-advance-time'; readonly days: number }
  | { readonly type: 'synthetic-implement' }
  | { readonly type: 'synthetic-publish-media'; readonly mediaId: string; readonly headline: string }
  | { readonly type: 'synthetic-publish-poll'; readonly pollId: string; readonly subjectId: string; readonly share: number; readonly marginOfError: number }
  | { readonly type: 'synthetic-start-election' }
  | { readonly type: 'synthetic-resolve-election'; readonly votes: readonly [number, number, number] };

export interface SyntheticState {
  readonly schemaVersion: 1;
  readonly seed: number;
  readonly date: DateString;
  readonly phase: SyntheticPhase;
  readonly sequence: number;
  readonly fixture: SyntheticFixture;
  readonly negotiation: { readonly status: 'idle' | 'open' | 'offered' | SyntheticNegotiationOutcome; readonly offerId?: string; readonly outcomeReason?: string };
  readonly legislation: { readonly status: 'idle' | 'proposed' | 'approved'; readonly proposalId?: string; readonly title?: string; readonly approvedOn?: DateString; readonly effectiveOn?: DateString };
  readonly implementation: 'pending' | 'complete';
  readonly media: readonly { readonly id: string; readonly headline: string; readonly publishedOn: DateString; readonly provenance: 'simulated' }[];
  readonly polls: readonly { readonly id: string; readonly subjectId: string; readonly share: number; readonly marginOfError: number; readonly publishedOn: DateString; readonly uncertainty: 'uncertain'; readonly provenance: 'simulated' }[];
  readonly election?: { readonly votes: readonly [number, number, number]; readonly seats: readonly [number, number, number]; readonly winner: 'player' | 'defeat'; readonly reason: string };
}

export interface SyntheticSnapshot { readonly state: SyntheticState; readonly hashInput: string; readonly hash: string; }
export type SyntheticEvent =
  | Readonly<{ type: 'synthetic-phase-transition'; fromPhase: SyntheticPhase; toPhase: SyntheticPhase; date: DateString }>
  | Readonly<{ type: 'synthetic-command'; commandType: SyntheticCommand['type']; date: DateString }>;
export interface SyntheticCommandApplication { readonly accepted: boolean; readonly state: SyntheticState; readonly errors: readonly string[]; readonly events: readonly SyntheticEvent[]; }
export interface SyntheticReplayStep { readonly command: unknown; readonly accepted: boolean; readonly snapshot: SyntheticSnapshot; readonly hashInput: string; readonly hash: string; readonly events: readonly SyntheticEvent[]; readonly errors: readonly string[]; }
export interface SyntheticReplayResult { readonly initialSnapshot: SyntheticSnapshot; readonly steps: readonly SyntheticReplayStep[]; readonly finalSnapshot: SyntheticSnapshot; readonly finalState: SyntheticState; }

export const SYNTHETIC_FIXTURE: SyntheticFixture = Object.freeze({
  provenance: 'synthetic-test', republicId: 'republic-veloria', governmentId: 'government-1', totalSeats: 100,
  parties: Object.freeze([
    Object.freeze({ id: 'party-aurora', name: 'Aurora', seats: 45 }),
    Object.freeze({ id: 'party-birch', name: 'Birch', seats: 35 }),
    Object.freeze({ id: 'party-cinder', name: 'Cinder', seats: 20 }),
  ]) as SyntheticFixture['parties'],
});

export function createSyntheticFixture(): SyntheticFixture { return SYNTHETIC_FIXTURE; }

export function createSyntheticState(seed: number, date: string = '2025-01-01'): SyntheticState {
  if (!Number.isSafeInteger(seed) || seed < 0 || !isIsoDate(date)) throw new Error('Invalid synthetic seed or date');
  return deepFreeze({ schemaVersion: 1, seed, date: date as DateString, phase: 'briefing', sequence: 0, fixture: SYNTHETIC_FIXTURE, negotiation: { status: 'idle' }, legislation: { status: 'idle' }, implementation: 'pending', media: [], polls: [] });
}

export function createSyntheticSnapshot(state: SyntheticState): SyntheticSnapshot {
  const safe = normalizeSyntheticState(state);
  const hashInput = JSON.stringify(safe);
  return deepFreeze({ state: safe, hashInput, hash: `fnv1a64:${hash64(hashInput)}` });
}

function normalizeSyntheticState(input: SyntheticState): SyntheticState {
  try {
    if (!isRecord(input)) throw new Error('state must be an object');
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) throw new Error('state must be a plain object');
    assertDataTree(input);
    const keys = Reflect.ownKeys(input);
    if (keys.some((key) => typeof key !== 'string') || keys.length < 11 || keys.some((key) => !['schemaVersion', 'seed', 'date', 'phase', 'sequence', 'fixture', 'negotiation', 'legislation', 'implementation', 'media', 'polls', 'election'].includes(key as string))) throw new Error('state shape is not exact');
    const copy = (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(input) as SyntheticState;
    if (copy.schemaVersion !== 1 || !Number.isSafeInteger(copy.seed) || copy.seed < 0 || !isIsoDate(copy.date) || !Number.isSafeInteger(copy.sequence) || copy.sequence < 0 || !['briefing', 'agenda', 'negotiation', 'legislation', 'implementation', 'media', 'election', 'complete'].includes(copy.phase) || !['pending', 'complete'].includes(copy.implementation)) throw new Error('invalid state scalar');
    if (JSON.stringify(copy.fixture) !== JSON.stringify(SYNTHETIC_FIXTURE)) throw new Error('invalid synthetic fixture');
     if (!isRecord(copy.negotiation) || !exactShape(copy.negotiation, negotiationKeys(copy.negotiation.status)) || !['idle', 'open', 'offered', 'accepted', 'rejected', 'countered', 'deferred'].includes(copy.negotiation.status)) throw new Error('invalid negotiation state');
     if (copy.negotiation.status === 'offered' && (!textField(copy.negotiation.offerId))) throw new Error('invalid negotiation offer');
     if (['rejected', 'countered', 'deferred'].includes(copy.negotiation.status) && !textField(copy.negotiation.outcomeReason)) throw new Error('invalid negotiation reason');
     if (!isRecord(copy.legislation) || !exactShape(copy.legislation, legislationKeys(copy.legislation.status)) || !['idle', 'proposed', 'approved'].includes(copy.legislation.status)) throw new Error('invalid legislation state');
     if (copy.legislation.status === 'proposed' && (!textField(copy.legislation.proposalId) || !textField(copy.legislation.title))) throw new Error('invalid legislation proposal');
     if (copy.legislation.status === 'approved' && (!isIsoDate(copy.legislation.approvedOn) || !isIsoDate(copy.legislation.effectiveOn))) throw new Error('invalid legislation dates');
     const media = copy.media as readonly Record<string, unknown>[];
     const polls = copy.polls as readonly Record<string, unknown>[];
     if (!Array.isArray(media) || !Array.isArray(polls) || media.some((item) => !isRecord(item) || !exactShape(item, ['id', 'headline', 'publishedOn', 'provenance']) || !textField(item.id) || !textField(item.headline) || (!isIsoDate(item.publishedOn) || String(item.publishedOn) > String(copy.date)) || item.provenance !== 'simulated') || polls.some((item) => !isRecord(item) || !exactShape(item, ['id', 'subjectId', 'share', 'marginOfError', 'publishedOn', 'uncertainty', 'provenance']) || !textField(item.id) || !textField(item.subjectId) || !Number.isFinite(item.share as number) || (item.share as number) < 0 || (item.share as number) > 100 || !Number.isFinite(item.marginOfError as number) || (item.marginOfError as number) < 0 || (!isIsoDate(item.publishedOn) || String(item.publishedOn) > String(copy.date)) || item.uncertainty !== 'uncertain' || item.provenance !== 'simulated')) throw new Error('invalid media or poll state');
     const election = copy.election;
     if (election !== undefined && (!isRecord(election) || !exactShape(election, ['votes', 'seats', 'winner', 'reason']) || !Array.isArray(election.votes) || !Array.isArray(election.seats) || election.votes.length !== 3 || election.seats.length !== 3 || election.votes.some((vote) => !Number.isSafeInteger(vote) || vote < 0) || election.votes.reduce((a, b) => a + b, 0) !== 100 || election.seats.some((seat, index) => seat !== election.votes[index]) || typeof election.reason !== 'string' || !['player', 'defeat'].includes(election.winner) || election.winner !== (election.votes[0] > election.votes[1] && election.votes[0] > election.votes[2] ? 'player' : 'defeat') || election.reason !== (election.winner === 'player' ? 'player plurality' : 'another party received the plurality'))) throw new Error('invalid election state');
     const validPhase = (copy.phase === 'briefing' && copy.negotiation.status === 'idle' && copy.legislation.status === 'idle' && copy.implementation === 'pending' && media.length === 0 && polls.length === 0 && election === undefined)
       || (copy.phase === 'agenda' && copy.negotiation.status === 'idle' && copy.legislation.status === 'idle' && copy.implementation === 'pending' && media.length === 0 && polls.length === 0 && election === undefined)
       || (copy.phase === 'negotiation' && ['open', 'offered', 'countered', 'deferred'].includes(copy.negotiation.status) && copy.legislation.status === 'idle' && copy.implementation === 'pending' && media.length === 0 && polls.length === 0 && election === undefined)
       || (copy.phase === 'legislation' && ['accepted', 'rejected'].includes(copy.negotiation.status) && ['idle', 'proposed'].includes(copy.legislation.status) && copy.implementation === 'pending' && media.length === 0 && polls.length === 0 && election === undefined)
       || (copy.phase === 'implementation' && ['accepted', 'rejected'].includes(copy.negotiation.status) && copy.legislation.status === 'approved' && copy.implementation === 'pending' && media.length === 0 && polls.length === 0 && election === undefined)
       || ((copy.phase === 'media' || copy.phase === 'election') && ['accepted', 'rejected'].includes(copy.negotiation.status) && copy.legislation.status === 'approved' && copy.implementation === 'complete' && election === undefined)
       || (copy.phase === 'complete' && ['accepted', 'rejected'].includes(copy.negotiation.status) && copy.legislation.status === 'approved' && copy.implementation === 'complete' && election !== undefined);
      const historyCommands = media.length + polls.length;
      const minimumSequence = copy.phase === 'briefing' ? 0 : copy.phase === 'agenda' ? 1 : copy.phase === 'negotiation' ? (['countered', 'deferred'].includes(copy.negotiation.status) ? 4 : copy.negotiation.status === 'open' ? 2 : 3) : copy.phase === 'legislation' ? (copy.legislation.status === 'proposed' ? 5 : 4) : copy.phase === 'implementation' ? 6 : copy.phase === 'media' ? 8 + historyCommands : copy.phase === 'election' ? 9 + historyCommands : 10 + historyCommands;
      if (!validPhase || (copy.phase === 'briefing' || copy.phase === 'agenda' ? copy.sequence !== minimumSequence : copy.sequence < minimumSequence) || media.length > copy.sequence || polls.length > copy.sequence) throw new Error('invalid synthetic phase history');
    return deepFreeze({ ...copy, fixture: SYNTHETIC_FIXTURE, media: copy.media.map((item) => ({ ...item })), polls: copy.polls.map((item) => ({ ...item })), ...(copy.election === undefined ? {} : { election: { ...copy.election, votes: [...copy.election.votes] as [number, number, number], seats: [...copy.election.seats] as [number, number, number] } }) });
  } catch (error) {
    throw new Error(`Cannot snapshot invalid synthetic state: ${error instanceof Error ? error.message : 'state could not be inspected safely'}`);
  }
}

function textField(value: unknown): value is string { return typeof value === 'string' && value.length > 0 }
function exactShape(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Reflect.ownKeys(value)
  return own.length === keys.length && own.every((key) => typeof key === 'string' && keys.includes(key))
}
function negotiationKeys(status: unknown): readonly string[] {
  if (status === 'idle' || status === 'open') return ['status']
  if (status === 'offered' || status === 'accepted') return ['status', 'offerId']
  return ['status', 'offerId', 'outcomeReason']
}
function legislationKeys(status: unknown): readonly string[] {
  if (status === 'idle') return ['status']
  if (status === 'proposed') return ['status', 'proposalId', 'title']
  return ['status', 'proposalId', 'title', 'approvedOn', 'effectiveOn']
}

function assertDataTree(value: unknown, seen = new WeakSet<object>()): void {
  if (typeof value !== 'object' || value === null) return;
  if (seen.has(value)) throw new Error('state contains a cycle');
  seen.add(value);
  const keys = Reflect.ownKeys(value);
  const prototype = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    if (prototype !== Array.prototype) throw new Error('state contains a non-plain array');
    const length = Object.getOwnPropertyDescriptor(value, 'length');
    if (length === undefined || !('value' in length) || !Number.isSafeInteger(length.value) || length.value < 0 || keys.length !== length.value + 1 || !keys.includes('length')) throw new Error('state contains an invalid array');
    for (let index = 0; index < length.value; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (descriptor === undefined || !('value' in descriptor)) throw new Error('state contains a sparse array');
    }
  } else if (prototype !== Object.prototype && prototype !== null) {
    throw new Error('state contains a non-plain object');
  }
  for (const key of keys) {
    if (typeof key !== 'string') throw new Error('state contains a symbol key');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) throw new Error('state contains an accessor');
    assertDataTree(descriptor.value, seen);
  }
}

const EMPTY_SYNTHETIC_EVENTS: readonly SyntheticEvent[] = Object.freeze([]);
const syntheticKeys = (type: string): readonly string[] | undefined => ({
  'synthetic-open-agenda': ['type'], 'synthetic-open-negotiation': ['type'], 'synthetic-make-offer': ['type', 'offerId', 'actorId', 'subject'],
  'synthetic-respond-offer': ['type', 'outcome', 'reason'], 'synthetic-propose-legislation': ['type', 'proposalId', 'title'],
  'synthetic-approve-legislation': ['type'], 'synthetic-advance-time': ['type', 'days'], 'synthetic-implement': ['type'],
  'synthetic-publish-media': ['type', 'mediaId', 'headline'], 'synthetic-publish-poll': ['type', 'pollId', 'subjectId', 'share', 'marginOfError'],
  'synthetic-start-election': ['type'], 'synthetic-resolve-election': ['type', 'votes'],
}[type]);
function normalizeSyntheticCommand(input: unknown): SyntheticCommand | undefined {
  try {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined;
    const record = input as Record<string, unknown>;
    const proto = Object.getPrototypeOf(record);
    if (proto !== Object.prototype && proto !== null) return undefined;
    const keys = Reflect.ownKeys(record);
    if (keys.some((key) => typeof key !== 'string')) return undefined;
    const typeDescriptor = Object.getOwnPropertyDescriptor(record, 'type');
    if (typeDescriptor === undefined || !('value' in typeDescriptor) || typeof typeDescriptor.value !== 'string') return undefined;
    const expected = syntheticKeys(typeDescriptor.value);
    const stringKeys = keys as string[];
    if (expected === undefined || (typeDescriptor.value === 'synthetic-respond-offer' ? (keys.length < 2 || keys.length > 3) : keys.length !== expected.length) || expected.filter((key) => key !== 'reason').some((key) => !stringKeys.includes(key)) || stringKeys.some((key) => !expected.includes(key))) return undefined;
    const normalized: Record<string, unknown> = {};
    for (const key of expected) {
      const descriptor = Object.getOwnPropertyDescriptor(record, key);
      if (key === 'reason' && descriptor === undefined) continue;
      if (descriptor === undefined || !('value' in descriptor)) return undefined;
      normalized[key] = descriptor.value;
    }
    if (typeDescriptor.value === 'synthetic-resolve-election') {
      const votes = normalized.votes;
      if (!Array.isArray(votes) || Object.getPrototypeOf(votes) !== Array.prototype || votes.length !== 3 || Reflect.ownKeys(votes).length !== 4) return undefined;
      normalized.votes = [0, 1, 2].map((index) => Object.getOwnPropertyDescriptor(votes, String(index))?.value) as [number, number, number];
    }
    if (typeDescriptor.value === 'synthetic-respond-offer' && !Object.prototype.hasOwnProperty.call(normalized, 'reason')) delete normalized.reason;
    try { (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(input); } catch { return undefined; }
    return normalized as SyntheticCommand;
  } catch { return undefined; }
}

export function applySyntheticCommand(state: SyntheticState, command: SyntheticCommand): SyntheticCommandApplication {
  const reject = (message: string): SyntheticCommandApplication => ({ accepted: false, state, errors: Object.freeze([message]), events: EMPTY_SYNTHETIC_EVENTS });
  const safeCommand = normalizeSyntheticCommand(command);
  if (safeCommand === undefined) return reject('unsupported synthetic command');
  const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
  if (safeCommand.type === 'synthetic-make-offer' && ![safeCommand.offerId, safeCommand.actorId, safeCommand.subject].every(text)) return reject('synthetic offer fields must be non-empty');
  if (safeCommand.type === 'synthetic-propose-legislation' && (!text(safeCommand.proposalId) || !text(safeCommand.title))) return reject('synthetic legislation fields must be non-empty');
  if (safeCommand.type === 'synthetic-publish-media' && (!text(safeCommand.mediaId) || !text(safeCommand.headline))) return reject('synthetic media fields must be non-empty');
  if (safeCommand.type === 'synthetic-publish-poll' && (!text(safeCommand.pollId) || !text(safeCommand.subjectId))) return reject('synthetic poll fields must be non-empty');
  if (safeCommand.type === 'synthetic-respond-offer' && !['accepted', 'rejected', 'countered', 'deferred'].includes(safeCommand.outcome)) return reject('synthetic negotiation outcome is invalid');
  const failPhase = (phase: SyntheticPhase): SyntheticCommandApplication => reject(`synthetic command is only valid in phase ${phase}`);
  let next: SyntheticState;
  try {
    switch (safeCommand.type) {
      case 'synthetic-open-agenda': if (state.phase !== 'briefing') return failPhase('briefing'); next = { ...state, phase: 'agenda' }; break;
      case 'synthetic-open-negotiation': if (state.phase !== 'agenda') return failPhase('agenda'); next = { ...state, phase: 'negotiation', negotiation: { status: 'open' } }; break;
      case 'synthetic-make-offer':
        if (state.phase !== 'negotiation' || !['open', 'countered', 'deferred'].includes(state.negotiation.status)) return failPhase('negotiation');
         if (![safeCommand.offerId, safeCommand.actorId, safeCommand.subject].every((value) => typeof value === 'string' && value.length > 0)) return reject('synthetic offer fields must be non-empty');
         next = { ...state, negotiation: { status: 'offered', offerId: safeCommand.offerId } }; break;
      case 'synthetic-respond-offer':
        if (state.phase !== 'negotiation' || state.negotiation.status !== 'offered') return reject('synthetic offer is not open');
         if (safeCommand.outcome !== 'accepted' && (!safeCommand.reason || safeCommand.reason.trim() === '')) return reject('synthetic rejection paths require a reason');
          next = { ...state, phase: safeCommand.outcome === 'accepted' || safeCommand.outcome === 'rejected' ? 'legislation' : 'negotiation', negotiation: { ...state.negotiation, status: safeCommand.outcome, ...(safeCommand.reason === undefined ? {} : { outcomeReason: safeCommand.reason }) } }; break;
      case 'synthetic-propose-legislation':
        if (state.phase !== 'legislation' || !['accepted', 'rejected'].includes(state.negotiation.status)) return failPhase('legislation');
         next = { ...state, legislation: { status: 'proposed', proposalId: safeCommand.proposalId, title: safeCommand.title } }; break;
      case 'synthetic-approve-legislation':
        if (state.phase !== 'legislation' || state.legislation.status !== 'proposed') return reject('synthetic legislation proposal is required');
        next = { ...state, phase: 'implementation', legislation: { ...state.legislation, status: 'approved', approvedOn: state.date, effectiveOn: addDays(state.date, 7) } }; break;
      case 'synthetic-advance-time':
        if (state.phase !== 'implementation') return failPhase('implementation');
         if (!Number.isSafeInteger(safeCommand.days) || safeCommand.days <= 0) return reject('synthetic advance days must be positive');
         next = { ...state, date: addDays(state.date, safeCommand.days) }; break;
      case 'synthetic-implement':
        if (state.phase !== 'implementation' || state.legislation.effectiveOn === undefined) return failPhase('implementation');
        if (state.date < state.legislation.effectiveOn) return reject(`synthetic implementation delayed until ${state.legislation.effectiveOn}`);
        next = { ...state, phase: 'media', implementation: 'complete' }; break;
      case 'synthetic-publish-media':
        if (state.phase !== 'media') return failPhase('media');
         next = { ...state, media: [...state.media, { id: safeCommand.mediaId, headline: safeCommand.headline, publishedOn: state.date, provenance: 'simulated' }] }; break;
      case 'synthetic-publish-poll':
        if (state.phase !== 'media') return failPhase('media');
         if (!Number.isFinite(safeCommand.share) || safeCommand.share < 0 || safeCommand.share > 100 || !Number.isFinite(safeCommand.marginOfError) || safeCommand.marginOfError < 0) return reject('synthetic poll uncertainty is invalid');
         next = { ...state, polls: [...state.polls, { id: safeCommand.pollId, subjectId: safeCommand.subjectId, share: safeCommand.share, marginOfError: safeCommand.marginOfError, publishedOn: state.date, uncertainty: 'uncertain', provenance: 'simulated' }] }; break;
      case 'synthetic-start-election': if (state.phase !== 'media') return failPhase('media'); next = { ...state, phase: 'election' }; break;
      case 'synthetic-resolve-election': {
        if (state.phase !== 'election') return failPhase('election');
         if (safeCommand.votes.length !== 3 || safeCommand.votes.some((vote) => !Number.isSafeInteger(vote) || vote < 0) || safeCommand.votes.reduce((a, b) => a + b, 0) !== 100) return reject('synthetic election votes must conserve 100 declared votes');
         const seats = safeCommand.votes.map((vote) => Math.floor(vote)) as [number, number, number];
        const player = seats[0] > seats[1] && seats[0] > seats[2];
         next = { ...state, phase: 'complete', election: { votes: [...safeCommand.votes] as [number, number, number], seats, winner: player ? 'player' : 'defeat', reason: player ? 'player plurality' : 'another party received the plurality' } }; break;
      }
      default: return reject('unsupported synthetic command');
    }
  } catch { return reject('synthetic command could not be applied safely'); }
  const nextState = deepFreeze({ ...next, sequence: state.sequence + 1 });
  const event: SyntheticEvent = state.phase !== nextState.phase
    ? Object.freeze({ type: 'synthetic-phase-transition', fromPhase: state.phase, toPhase: nextState.phase, date: nextState.date })
    : Object.freeze({ type: 'synthetic-command', commandType: safeCommand.type, date: nextState.date });
  const result = { accepted: true, state: nextState, errors: Object.freeze([]), events: Object.freeze([event]) };
  return result;
}

export function replaySyntheticCommands(initial: SyntheticState, commands: readonly unknown[]): SyntheticReplayResult {
  const initialSnapshot = createSyntheticSnapshot(initial);
  // Work only from the detached normalized snapshot; never freeze caller input.
  let state = initialSnapshot.state;
  let previous = initialSnapshot;
  const steps: SyntheticReplayStep[] = [];
  for (let index = 0; index < commands.length; index += 1) {
    const input = commands[index];
    const result = applySyntheticCommand(state, input as SyntheticCommand);
    if (result.accepted) { state = result.state; previous = createSyntheticSnapshot(state); }
    const safeCommand = result.accepted ? cloneReplayCommand(input) : input === undefined ? undefined : null;
    steps.push(deepFreeze({ command: safeCommand, accepted: result.accepted, snapshot: previous, hashInput: previous.hashInput, hash: previous.hash, events: deepFreeze([...result.events]), errors: deepFreeze([...result.errors]) }));
  }
  return deepFreeze({ initialSnapshot, steps: Object.freeze(steps), finalSnapshot: previous, finalState: previous.state });
}

// Isolated foundation only; legacy routing and public projections remain unchanged.
export * from './expanded/index.ts';
