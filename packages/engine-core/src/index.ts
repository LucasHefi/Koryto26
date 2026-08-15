import type { ISODate } from '@koryto26/shared';
import { createBudgetCycle, createStateBudgetProposal, transitionBudget, type BudgetCycle } from '../../budget-cycle/src/index.ts';
import {
  createBudgetRulePack,
  createOrdinaryRulePack,
  runLegislationPipeline,
  type LegislationKind,
  type LegislationPhase,
  type LegislationPipelineEvent,
} from '../../legislation/src/index.ts';
import { FICTIONAL_SCENARIO_PACK } from '../../rulepacks/src/fixture.ts';
import type { FictionalScenarioPack } from '../../rulepacks/src/index.ts';

// The phase field is part of canonical state and therefore changes snapshot identity.
export const ENGINE_SCHEMA_VERSION = 3 as const;

export type DateString = ISODate;

export type ScheduleUnit = 'day' | 'month';
export type EnginePhase = 'briefing' | 'agenda' | 'negotiation' | 'implementation';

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

export type ImplementationStatus = 'planned' | 'in_progress' | 'delayed' | 'partial' | 'complete' | 'blocked';

export interface ImplementationUncertainty {
  readonly kind: 'synthetic-bounded';
  readonly minDays: number;
  readonly maxDays: number;
}

export interface ImplementationPlan {
  readonly institution: string;
  readonly resources: number;
  readonly approvedOn: DateString;
  readonly dueDate: DateString;
  readonly lagDays: number;
  readonly status: ImplementationStatus;
  readonly effectiveOn?: DateString;
  readonly reason?: string;
  readonly uncertainty?: ImplementationUncertainty;
}

export interface CanonicalLegislationRecord {
  readonly proposalId: string;
  readonly title: string;
  readonly kind: LegislationKind;
  readonly procedure: readonly LegislationPhase[];
  readonly events: readonly LegislationPipelineEvent[];
  readonly approvedOn: DateString;
  readonly implementation: ImplementationPlan;
  /** Budget-cycle internals stay canonical and are never projected to the application. */
  readonly budgetCycle?: BudgetCycle;
}

export interface EngineLegislationProjection {
  readonly proposalId: string;
  readonly title: string;
  readonly kind: LegislationKind;
  readonly events: readonly LegislationPipelineEvent[];
  readonly implementation: Readonly<ImplementationPlan>;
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
  readonly legislation?: CanonicalLegislationRecord;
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
  | { readonly type: 'respond-to-offer'; readonly offerId: string }
  | {
      readonly type: 'propose-legislation';
      readonly proposalId: string;
      readonly title: string;
      readonly kind: LegislationKind;
      readonly institution: string;
      readonly resources: number;
      readonly implementationLagDays: number;
    };

export type EngineEvent =
  | { readonly type: 'phase-transition'; readonly from: EnginePhase; readonly to: EnginePhase }
  | { readonly type: 'offer-created'; readonly offerId: string; readonly actorId: string; readonly subject: string; readonly expiresOn: DateString }
  | { readonly type: 'negotiation-resolved'; readonly offerId: string; readonly outcome: NegotiationOutcome; readonly reason: string; readonly supportEffect: number }
  | LegislationPipelineEvent
  | {
      readonly type: 'implementation-planned';
      readonly proposalId: string;
      readonly approvedOn: DateString;
      readonly dueDate: DateString;
      readonly lagDays: number;
    }
  | {
      readonly type: 'implementation-resolved';
      readonly proposalId: string;
      readonly status: ImplementationStatus;
      readonly reason: string;
      readonly effectiveOn?: DateString;
      readonly uncertainty?: ImplementationUncertainty;
    };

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
  readonly legislation?: EngineLegislationProjection;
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
      case 'advance': {
        const advanced = scheduler.advance(state, command);
        const resolution = resolveImplementation(advanced);
        nextState = resolution.state;
        eventSequence = resolution.events;
        break;
      }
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
      case 'propose-legislation': {
        if (state.phase !== 'negotiation') return rejectedApplication(state, ['INVALID_PHASE_TRANSITION: propose-legislation requires negotiation phase']);
        if (state.legislation !== undefined) return rejectedApplication(state, ['DUPLICATE_PROPOSAL: legislation already exists in this simulation']);
        const record = createLegislationRecord(state, command);
        nextState = { ...state, phase: 'implementation', legislation: record };
        eventSequence = [
          ...record.events,
          { type: 'phase-transition', from: state.phase, to: nextState.phase },
          {
            type: 'implementation-planned',
            proposalId: record.proposalId,
            approvedOn: record.approvedOn,
            dueDate: record.implementation.dueDate,
            lagDays: record.implementation.lagDays,
          },
        ];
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
  const canonicalState: CanonicalState = {
    schemaVersion: state.schemaVersion,
    seed: state.seed,
    date: state.date,
    dayIndex: state.dayIndex,
    paused: state.paused,
    treasury: state.treasury,
    phase: state.phase,
    scenario: state.scenario,
    negotiation: state.negotiation,
    ...(state.legislation === undefined ? {} : { legislation: state.legislation }),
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
  const legislation = state.legislation === undefined ? {} : { legislation: projectLegislation(state.legislation) };
  const scenario = {
    scenarioId: state.scenario.scenarioId,
    title: state.scenario.title,
    role: state.scenario.role.label,
    totalSeats: state.scenario.totalSeats,
    parties: state.scenario.parties.map(({ partyId, label, seats }) => ({ partyId, label, seats })),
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
    return deepFreeze({
      ...view,
      scenario,
      negotiation,
      ...legislation,
    });
  }
  return deepFreeze({ ...view, ...(state.phase === 'implementation' ? { scenario } : {}), ...legislation });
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
  if (state.phase !== 'briefing' && state.phase !== 'agenda' && state.phase !== 'negotiation' && state.phase !== 'implementation') {
    errors.push('phase must be briefing, agenda, negotiation, or implementation');
  }
  if (state.scenario !== FICTIONAL_SCENARIO_PACK || !isRecord(state.negotiation) || !['idle', 'open', 'offered', 'accepted', 'rejected', 'countered', 'deferred'].includes(state.negotiation.status)) {
    errors.push('scenario and negotiation state are invalid');
  }
  if (state.legislation !== undefined) {
    errors.push(...validateLegislationRecord(state.legislation));
    if (state.phase !== 'implementation') errors.push('legislation requires implementation phase');
  } else if (state.phase === 'implementation') {
    errors.push('implementation phase requires legislation');
  }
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
    case 'propose-legislation':
      return hasExactKeys(command, ['type', 'proposalId', 'title', 'kind', 'institution', 'resources', 'implementationLagDays'])
        && typeof command.proposalId === 'string'
        && command.proposalId.trim().length > 0
        && typeof command.title === 'string'
        && command.title.trim().length > 0
        && (command.kind === 'ordinary' || command.kind === 'budget')
        && typeof command.institution === 'string'
        && command.institution.trim().length > 0
        && Number.isSafeInteger(command.resources)
        && command.resources >= 0
        && Number.isSafeInteger(command.implementationLagDays)
        && command.implementationLagDays > 0
        ? []
        : ['propose-legislation command is malformed'];
    default: {
      const unsupported = command as unknown as { readonly type: string };
      return [`unsupported command type: ${unsupported.type}`];
    }
  }
}

function createLegislationRecord(
  state: CanonicalState,
  command: Extract<EngineCommand, { readonly type: 'propose-legislation' }>,
): CanonicalLegislationRecord {
  const proposal = {
    proposalId: command.proposalId,
    title: command.title,
    kind: command.kind,
  };
  const rulePack = command.kind === 'budget' ? createBudgetRulePack() : createOrdinaryRulePack();
  const pipeline = runLegislationPipeline(proposal, rulePack);
  let budgetCycle: BudgetCycle | undefined;
  if (command.kind === 'budget') {
    const budgetProposal = createStateBudgetProposal({
      budgetId: command.proposalId,
      fiscalYear: Number(state.date.slice(0, 4)),
      proposedOn: state.date,
      annualSpending: command.resources,
      annualRevenue: command.resources,
    });
    const proposed = createBudgetCycle(budgetProposal);
    const committee = transitionBudget(proposed, 'committee');
    const chamber = transitionBudget(committee, 'chamber');
    budgetCycle = transitionBudget(chamber, 'signed');
  }
  const implementation: ImplementationPlan = {
    institution: command.institution,
    resources: command.resources,
    approvedOn: state.date,
    dueDate: addDays(state.date, command.implementationLagDays),
    lagDays: command.implementationLagDays,
    status: 'planned',
  };
  return deepFreeze({
    proposalId: command.proposalId,
    title: command.title,
    kind: command.kind,
    procedure: pipeline.events
      .map((event) => event.phase)
      .filter((phase): phase is LegislationPhase => phase !== 'enacted'),
    events: pipeline.events,
    approvedOn: state.date,
    implementation,
    ...(budgetCycle === undefined ? {} : { budgetCycle }),
  });
}

function resolveImplementation(state: CanonicalState): { readonly state: CanonicalState; readonly events: readonly EngineEvent[] } {
  const record = state.legislation;
  if (record === undefined || record.implementation.status !== 'planned' || state.date < record.implementation.dueDate) {
    return { state, events: [] };
  }

  const branch = Math.abs(state.seed) % 3;
  const status: ImplementationStatus = branch === 0 ? 'complete' : branch === 1 ? 'delayed' : 'partial';
  const reason = status === 'complete'
    ? 'Synthetic rule: institutional capacity completed the implementation.'
    : status === 'delayed'
      ? 'Synthetic rule: institutional capacity delayed the implementation.'
      : 'Synthetic rule: available resources delivered only a partial implementation.';
  const uncertainty: ImplementationUncertainty | undefined = status === 'complete'
    ? undefined
    : status === 'delayed'
      ? { kind: 'synthetic-bounded', minDays: 1, maxDays: 3 }
      : { kind: 'synthetic-bounded', minDays: 1, maxDays: 2 };
  const implementation: ImplementationPlan = {
    ...record.implementation,
    status,
    reason,
    ...(status === 'delayed' ? {} : { effectiveOn: state.date }),
    ...(uncertainty === undefined ? {} : { uncertainty }),
  };
  const nextRecord = deepFreeze({ ...record, implementation });
  return {
    state: { ...state, legislation: nextRecord },
    events: [{
      type: 'implementation-resolved',
      proposalId: record.proposalId,
      status,
      reason,
      ...(status === 'delayed' ? {} : { effectiveOn: state.date }),
      ...(uncertainty === undefined ? {} : { uncertainty }),
    }],
  };
}

function projectLegislation(record: CanonicalLegislationRecord): EngineLegislationProjection {
  return {
    proposalId: record.proposalId,
    title: record.title,
    kind: record.kind,
    events: record.events.map((event) => ({ ...event })),
    implementation: {
      ...record.implementation,
      ...(record.implementation.uncertainty === undefined ? {} : { uncertainty: { ...record.implementation.uncertainty } }),
    },
  };
}

function validateLegislationRecord(value: unknown): readonly string[] {
  if (!isPlainRecord(value)) return ['legislation must be a plain object'];
  const record = value as Partial<CanonicalLegislationRecord>;
  const errors: string[] = [];
  if (typeof record.proposalId !== 'string' || record.proposalId.trim().length === 0) errors.push('legislation proposalId must be non-empty');
  if (typeof record.title !== 'string' || record.title.trim().length === 0) errors.push('legislation title must be non-empty');
  if (record.kind !== 'ordinary' && record.kind !== 'budget') errors.push('legislation kind must be ordinary or budget');
  if (!Array.isArray(record.procedure) || record.procedure.length === 0) errors.push('legislation procedure must be non-empty');
  if (!Array.isArray(record.events) || record.events.length === 0) errors.push('legislation events must be non-empty');
  if (!isIsoDate(record.approvedOn)) errors.push('legislation approvedOn must be a valid date');
  if (!isPlainRecord(record.implementation)) {
    errors.push('legislation implementation must be a plain object');
  } else {
    const implementation = record.implementation as Partial<ImplementationPlan>;
    if (typeof implementation.institution !== 'string' || implementation.institution.trim().length === 0) errors.push('implementation institution must be non-empty');
    if (!Number.isSafeInteger(implementation.resources) || (implementation.resources ?? -1) < 0) errors.push('implementation resources must be a non-negative safe integer');
    if (!isIsoDate(implementation.approvedOn) || !isIsoDate(implementation.dueDate)) errors.push('implementation dates must be valid');
    if (!Number.isSafeInteger(implementation.lagDays) || (implementation.lagDays ?? 0) <= 0) errors.push('implementation lagDays must be positive');
    if (!['planned', 'in_progress', 'delayed', 'partial', 'complete', 'blocked'].includes(implementation.status ?? '')) errors.push('implementation status is invalid');
    if (isIsoDate(implementation.approvedOn) && isIsoDate(implementation.dueDate) && implementation.dueDate <= implementation.approvedOn) errors.push('implementation dueDate must be after approvedOn');
    if (implementation.effectiveOn !== undefined && !isIsoDate(implementation.effectiveOn)) errors.push('implementation effectiveOn must be a valid date');
    if (implementation.reason !== undefined && (typeof implementation.reason !== 'string' || implementation.reason.trim().length === 0)) errors.push('implementation reason must be non-empty');
    if (implementation.uncertainty !== undefined) {
      const uncertainty = implementation.uncertainty;
      if (!isPlainRecord(uncertainty)) {
        errors.push('implementation uncertainty is invalid');
      } else {
        const minDays = uncertainty.minDays;
        const maxDays = uncertainty.maxDays;
        if (uncertainty.kind !== 'synthetic-bounded' || !Number.isSafeInteger(minDays) || !Number.isSafeInteger(maxDays) || (minDays ?? -1) < 0 || (maxDays ?? -1) < (minDays ?? -1)) {
          errors.push('implementation uncertainty is invalid');
        }
      }
    }
  }
  if (record.budgetCycle !== undefined && !isPlainRecord(record.budgetCycle)) errors.push('budgetCycle must be a plain object');
  return errors;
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor !== undefined && 'value' in descriptor) deepFreeze(descriptor.value, seen);
  }
  return Object.freeze(value);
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
