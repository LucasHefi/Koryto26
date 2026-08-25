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
import {
  beginCampaign,
  commitCampaignProposal,
  proposeCampaignAction,
  type CampaignAction,
  type CampaignState,
} from '../../campaign-career/src/index.ts';
import {
  runElection,
  type ElectionCandidate,
  type ElectionEvent,
  type ElectionResult,
  type ElectionRule,
} from '../../parliament-elections/src/index.ts';
import {
  getChannelAccess,
  loadMediaRegistry,
  projectAgendaEffects,
  selectMediaPeriod,
  type MediaSource,
} from '../../media-ecosystem/src/index.ts';

export type SyntheticMediaProvenance = Readonly<Pick<MediaSource, 'sourceId' | 'label' | 'sourceKind' | 'locator' | 'trust'>> & {
  readonly sourceKind: 'generated-test';
  readonly trust: 'test-only';
};

// The phase field is part of canonical state and therefore changes snapshot identity.
export const ENGINE_SCHEMA_VERSION = 3 as const;

export type DateString = ISODate;

export type ScheduleUnit = 'day' | 'month';
export type EnginePhase = 'briefing' | 'agenda' | 'negotiation' | 'implementation' | 'media' | 'election' | 'complete';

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
  /** The media/campaign/election core is created lazily so legacy snapshots remain stable. */
  readonly mediaElection?: CanonicalMediaElectionState;
}

export interface CanonicalMediaPublication {
  readonly mediaId: string;
  readonly headline: string;
  readonly sourceLabel: string;
  readonly publishedOn: DateString;
  readonly publishedDayIndex: number;
  readonly provenance: SyntheticMediaProvenance;
}

export interface CanonicalPollPublication {
  readonly pollId: string;
  readonly subjectId: string;
  readonly share: number;
  readonly marginOfError: number;
  readonly sampleSize: number;
  readonly sourceLabel: string;
  readonly publishedOn: DateString;
  readonly publishedDayIndex: number;
  readonly simulatedTruth: 'simulated';
  readonly uncertainty: 'low' | 'medium' | 'high';
  readonly provenance: SyntheticMediaProvenance;
}

export interface CanonicalMediaContext {
  readonly status: 'resolved';
  readonly registryId: string;
  readonly asOf: DateString;
  readonly channelId: string;
  readonly agendaId: string;
  readonly source: SyntheticMediaProvenance;
  readonly effectiveReach: number;
  readonly agendaEffects: {
    readonly totalStrength: number;
    readonly uncertainty: 'low' | 'medium' | 'high' | 'unknown';
    readonly effectIds: readonly string[];
  };
}

export interface CanonicalElectionState {
  readonly status: 'idle' | 'started' | 'resolved';
  readonly rule?: ElectionRule;
  readonly candidates?: readonly ElectionCandidate[];
  readonly result?: ElectionResult;
  readonly winner?: 'player' | 'opponent' | 'coalition';
  readonly reason?: string;
  readonly causes?: readonly string[];
}

export interface CanonicalMediaElectionState {
  readonly campaign: CampaignState;
  /** Latent simulated preference is canonical truth and is never projected. */
  readonly latentPreferences: readonly { readonly candidateId: string; readonly score: number }[];
  readonly campaignImpact: number;
  readonly mediaContext: CanonicalMediaContext;
  readonly media: readonly CanonicalMediaPublication[];
  readonly polls: readonly CanonicalPollPublication[];
  readonly election: CanonicalElectionState;
  readonly usedIds: readonly string[];
  readonly eventLedger: readonly (MediaElectionEvent | ElectionEvent)[];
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
    }
  | { readonly type: 'open-media' }
  | { readonly type: 'publish-media'; readonly mediaId: string; readonly headline: string; readonly sourceLabel: string }
  | {
      readonly type: 'campaign-action';
      readonly actionId: string;
      readonly kind: CampaignAction['kind'];
      readonly cost: number;
      readonly influence: number;
    }
  | {
      readonly type: 'publish-poll';
      readonly pollId: string;
      readonly subjectId: string;
      readonly share: number;
      readonly marginOfError: number;
      readonly sampleSize: number;
      readonly sourceLabel: string;
    }
  | { readonly type: 'start-election' }
  | { readonly type: 'resolve-election' };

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
    }
  | MediaElectionEvent
  | ElectionEvent;

export type MediaElectionEvent =
  | { readonly type: 'media-published'; readonly mediaId: string; readonly publishedOn: DateString; readonly sourceLabel: string }
  | { readonly type: 'campaign-action-applied'; readonly actionId: string; readonly influence: number; readonly sequence: number }
  | { readonly type: 'poll-published'; readonly pollId: string; readonly publishedOn: DateString; readonly uncertainty: 'low' | 'medium' | 'high' }
  | { readonly type: 'election-started'; readonly ruleId: string; readonly candidateIds: readonly string[] }
  | { readonly type: 'election-resolved'; readonly winner: 'player' | 'opponent' | 'coalition'; readonly reason: string; readonly causes: readonly string[]; readonly tieBreakCount: number };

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
  readonly media?: readonly {
    readonly mediaId: string;
    readonly headline: string;
    readonly sourceLabel: string;
    readonly publishedOn: DateString;
    readonly provenance: SyntheticMediaProvenance;
  }[];
  readonly polls?: readonly {
    readonly pollId: string;
    readonly subjectId: string;
    readonly share: number;
    readonly marginOfError: number;
    readonly sampleSize: number;
    readonly sourceLabel: string;
    readonly publishedOn: DateString;
    readonly ageDays: number;
    readonly confidence: number;
    readonly simulatedTruth: 'simulated';
    readonly uncertainty: 'low' | 'medium' | 'high';
    readonly provenance: SyntheticMediaProvenance;
  }[];
  readonly campaign?: Readonly<{ readonly actionCount: number; readonly influence: number }>;
  readonly election?: Readonly<{
    readonly status: 'idle' | 'started' | 'resolved';
    readonly winner?: 'player' | 'opponent' | 'coalition';
    readonly reason?: string;
    readonly causes?: readonly string[];
    readonly totalVotes?: number;
    readonly totalSeats?: number;
    readonly seatsAllocated?: number;
    readonly results?: readonly { readonly candidateId: string; readonly label: string; readonly votes: number; readonly seats: number; readonly eligible: boolean }[];
    readonly tieBreaks?: number;
    readonly events?: readonly { readonly type: 'seat-tie-break'; readonly index: number; readonly candidateIds: readonly string[]; readonly selectedCandidateId: string }[];
  }>;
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

/**
 * K26-004 uses the media ecosystem's historical-channel contract as a shape,
 * not as a claim about a real channel. Every record is generated-test data,
 * carries fixture:// provenance, and is valid only for this fictional slice.
 */
const SYNTHETIC_MEDIA_REGISTRY = loadMediaRegistry({
  schemaVersion: 1,
  kind: 'media-registry',
  registryId: 'registry:k26-004-synthetic-media',
  dataCutoff: '2025-12-31',
  sources: [{
    sourceId: 'source:k26-004-synthetic-media',
    label: 'K26-004 generated-test media fixture',
    sourceKind: 'generated-test',
    locator: 'fixture://k26-004/synthetic-media',
    trust: 'test-only',
  }],
  // The ecosystem contract calls this discriminator historical-channel. This
  // fixture must never be projected or described as historical media.
  channels: [{
    schemaVersion: 1,
    kind: 'historical-channel',
    channelId: 'channel:k26-004-synthetic',
    medium: 'newspaper',
    name: 'Synthetic bulletin channel (fixture only)',
    validFrom: '2025-01-01',
    validTo: '2026-01-01',
    geography: 'national',
    accessPrerequisites: ['fictional-access'],
    sourceIds: ['source:k26-004-synthetic-media'],
  }],
  reachProfiles: [{
    schemaVersion: 1,
    kind: 'simulated-reach',
    reachId: 'reach:k26-004-synthetic',
    channelId: 'channel:k26-004-synthetic',
    validFrom: '2025-01-01',
    validTo: '2026-01-01',
    populationShare: 0.8,
    accessRate: 0.75,
    modelId: 'model:k26-004-synthetic-v1',
    uncertainty: 'medium',
  }],
  agendaEffects: [{
    schemaVersion: 1,
    kind: 'agenda-effect',
    effectId: 'effect:k26-004-synthetic-election',
    channelId: 'channel:k26-004-synthetic',
    agendaId: 'agenda:k26-004-synthetic-election',
    validFrom: '2025-01-01',
    validTo: '2026-01-01',
    direction: 'amplify',
    strength: 0.1,
    uncertainty: 'medium',
    sourceIds: ['source:k26-004-synthetic-media'],
  }],
});

const SYNTHETIC_MEDIA_CHANNEL_ID = 'channel:k26-004-synthetic';
const SYNTHETIC_MEDIA_AGENDA_ID = 'agenda:k26-004-synthetic-election';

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
      case 'open-media': {
        if (state.phase !== 'agenda') return rejectedApplication(state, ['INVALID_PHASE_TRANSITION: open-media requires agenda phase']);
        const mediaContext = resolveSyntheticMediaContext(state);
        if (mediaContext.status === 'unavailable') return rejectedApplication(state, [`MEDIA_UNAVAILABLE:${mediaContext.reason}`]);
        nextState = { ...state, phase: 'media', mediaElection: createMediaElectionState(state, mediaContext.context) };
        eventSequence = [{ type: 'phase-transition', from: state.phase, to: nextState.phase }];
        break;
      }
      case 'publish-media': {
        if (state.phase !== 'media') return rejectedApplication(state, ['INVALID_PHASE_TRANSITION: publish-media requires media phase']);
        const core = ensureMediaElectionState(state);
        if (core.usedIds.includes(command.mediaId)) return rejectedApplication(state, ['DUPLICATE_MEDIA: mediaId was already published']);
        const publication: CanonicalMediaPublication = {
          mediaId: command.mediaId,
          headline: command.headline,
          sourceLabel: syntheticSourceLabel(command.sourceLabel),
          publishedOn: state.date,
          publishedDayIndex: state.dayIndex,
          provenance: core.mediaContext.source,
        };
        const event: MediaElectionEvent = { type: 'media-published', mediaId: command.mediaId, publishedOn: state.date, sourceLabel: publication.sourceLabel };
        nextState = { ...state, mediaElection: { ...core, media: [...core.media, publication], usedIds: [...core.usedIds, command.mediaId], eventLedger: [...core.eventLedger, event] } };
        eventSequence = [event];
        break;
      }
      case 'campaign-action': {
        if (state.phase !== 'media') return rejectedApplication(state, ['INVALID_PHASE_TRANSITION: campaign-action requires media phase']);
        const core = ensureMediaElectionState(state);
        if (core.usedIds.includes(command.actionId)) return rejectedApplication(state, ['DUPLICATE_ACTION: actionId was already applied']);
        const action: CampaignAction = { actionId: command.actionId, kind: command.kind, cost: command.cost, influence: command.influence };
        const proposal = proposeCampaignAction(core.campaign, action);
        const campaign = commitCampaignProposal(proposal.state, proposal.proposal);
        const event: MediaElectionEvent = { type: 'campaign-action-applied', actionId: command.actionId, influence: command.influence, sequence: campaign.actionSequence };
        nextState = {
          ...state,
          mediaElection: {
            ...core,
            campaign,
            campaignImpact: core.campaignImpact + command.influence,
            usedIds: [...core.usedIds, command.actionId],
            eventLedger: [...core.eventLedger, event],
          },
        };
        eventSequence = [event];
        break;
      }
      case 'publish-poll': {
        if (state.phase !== 'media') return rejectedApplication(state, ['INVALID_PHASE_TRANSITION: publish-poll requires media phase']);
        const core = ensureMediaElectionState(state);
        if (core.usedIds.includes(command.pollId)) return rejectedApplication(state, ['DUPLICATE_POLL: pollId was already published']);
        const uncertainty = command.marginOfError <= 2 ? 'low' : command.marginOfError <= 5 ? 'medium' : 'high';
        const poll: CanonicalPollPublication = {
          pollId: command.pollId,
          subjectId: command.subjectId,
          share: command.share,
          marginOfError: command.marginOfError,
          sampleSize: command.sampleSize,
          sourceLabel: syntheticSourceLabel(command.sourceLabel),
          publishedOn: state.date,
          publishedDayIndex: state.dayIndex,
          simulatedTruth: 'simulated',
          uncertainty,
          provenance: core.mediaContext.source,
        };
        const event: MediaElectionEvent = { type: 'poll-published', pollId: command.pollId, publishedOn: state.date, uncertainty };
        nextState = { ...state, mediaElection: { ...core, polls: [...core.polls, poll], usedIds: [...core.usedIds, command.pollId], eventLedger: [...core.eventLedger, event] } };
        eventSequence = [event];
        break;
      }
      case 'start-election': {
        if (state.phase !== 'media') return rejectedApplication(state, ['INVALID_PHASE_TRANSITION: start-election requires media phase']);
        const core = ensureMediaElectionState(state);
        if (core.election.status !== 'idle') return rejectedApplication(state, ['DUPLICATE_ELECTION: election has already started']);
        const rule = syntheticElectionRule();
        const candidates = electionCandidates(core);
        const event: MediaElectionEvent = { type: 'election-started', ruleId: rule.ruleId, candidateIds: candidates.map((candidate) => candidate.candidateId) };
        nextState = { ...state, phase: 'election', mediaElection: { ...core, election: { status: 'started', rule, candidates }, eventLedger: [...core.eventLedger, event] } };
        eventSequence = [event];
        break;
      }
      case 'resolve-election': {
        if (state.phase !== 'election') return rejectedApplication(state, ['INVALID_PHASE_TRANSITION: resolve-election requires election phase']);
        const core = ensureMediaElectionState(state);
        if (core.election.status !== 'started' || core.election.rule === undefined || core.election.candidates === undefined) return rejectedApplication(state, ['INVALID_ELECTION_STATE: election has not started']);
        const result = runElection({
          electionId: 'election:synthetic-republic',
          date: state.date,
          rule: core.election.rule,
          candidates: electionCandidates(core),
          rng: seededElectionRng(state.seed),
        });
        const winner = determineWinner(result);
        const reason = winner === 'player'
          ? 'Synthetic rule: player campaign impact and latent preference produced the largest seat total.'
          : 'Synthetic rule: opponent or coalition preference exceeded player support under the election rule.';
        const causes = [
          `campaign-impact:${core.campaignImpact}`,
          `media-count:${core.media.length}`,
          `poll-count:${core.polls.length}`,
          winner === 'player' ? 'player-win:largest-seat-total' : 'defeat:largest-seat-total-belonged-to-another-candidate',
        ];
        const event: MediaElectionEvent = { type: 'election-resolved', winner, reason, causes, tieBreakCount: result.events.length };
        nextState = { ...state, phase: 'complete', mediaElection: { ...core, election: { status: 'resolved', rule: core.election.rule, candidates: core.election.candidates, result, winner, reason, causes }, eventLedger: [...core.eventLedger, ...result.events, event] } };
        eventSequence = [...result.events, event];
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
    ...(state.mediaElection === undefined ? {} : { mediaElection: state.mediaElection }),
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
  const mediaElection = state.mediaElection === undefined ? {} : projectMediaElection(state.mediaElection, state.dayIndex);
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
      ...mediaElection,
    });
  }
  return deepFreeze({ ...view, ...(state.phase === 'implementation' || state.phase === 'media' || state.phase === 'election' || state.phase === 'complete' ? { scenario } : {}), ...legislation, ...mediaElection });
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
  if (!['briefing', 'agenda', 'negotiation', 'implementation', 'media', 'election', 'complete'].includes(state.phase)) {
    errors.push('phase must be briefing, agenda, negotiation, implementation, media, election, or complete');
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
  if ((state.phase === 'media' || state.phase === 'election' || state.phase === 'complete') && state.mediaElection === undefined) {
    errors.push(`${state.phase} phase requires media/election state`);
  }
  if (state.mediaElection !== undefined && !['media', 'election', 'complete'].includes(state.phase)) {
    errors.push('media/election state is only valid in media, election, or complete phase');
  }
  if (state.mediaElection !== undefined) errors.push(...validateMediaElectionState(state.mediaElection, state.phase));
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
    case 'open-media':
      return hasExactKeys(command, ['type']) ? [] : ['open-media command must not contain a payload or additional fields'];
    case 'publish-media':
      return hasExactKeys(command, ['type', 'mediaId', 'headline', 'sourceLabel'])
        && nonEmpty(command.mediaId) && nonEmpty(command.headline) && nonEmpty(command.sourceLabel)
        ? [] : ['publish-media command is malformed'];
    case 'campaign-action':
      return hasExactKeys(command, ['type', 'actionId', 'kind', 'cost', 'influence'])
        && nonEmpty(command.actionId)
        && ['rally', 'canvass', 'media', 'policy', 'debate', 'fundraiser'].includes(command.kind)
        && Number.isSafeInteger(command.cost) && command.cost >= 0
        && Number.isSafeInteger(command.influence) && command.influence >= 0
        ? [] : ['campaign-action command is malformed'];
    case 'publish-poll':
      return hasExactKeys(command, ['type', 'pollId', 'subjectId', 'share', 'marginOfError', 'sampleSize', 'sourceLabel'])
        && nonEmpty(command.pollId) && nonEmpty(command.subjectId) && nonEmpty(command.sourceLabel)
        && Number.isFinite(command.share) && command.share >= 0 && command.share <= 100
        && Number.isFinite(command.marginOfError) && command.marginOfError >= 0
        && Number.isSafeInteger(command.sampleSize) && command.sampleSize > 0
        ? [] : ['publish-poll command is malformed'];
    case 'start-election':
    case 'resolve-election':
      return hasExactKeys(command, ['type']) ? [] : [`${command.type} command must not contain a payload or additional fields`];
    default: {
      const unsupported = command as unknown as { readonly type: string };
      return [`unsupported command type: ${unsupported.type}`];
    }
  }
}

type SyntheticMediaContextResolution =
  | { readonly status: 'resolved'; readonly context: CanonicalMediaContext }
  | { readonly status: 'unavailable'; readonly reason: string };

function resolveSyntheticMediaContext(state: CanonicalState): SyntheticMediaContextResolution {
  const selection = selectMediaPeriod(SYNTHETIC_MEDIA_REGISTRY, state.date);
  if (selection.status === 'unavailable') return { status: 'unavailable', reason: selection.reason };
  const access = getChannelAccess(selection, SYNTHETIC_MEDIA_CHANNEL_ID);
  if (access.status === 'unavailable') return { status: 'unavailable', reason: `CHANNEL_ACCESS_${access.reason}` };
  const agendaEffects = projectAgendaEffects(selection, SYNTHETIC_MEDIA_AGENDA_ID);
  if (agendaEffects.status === 'unavailable') return { status: 'unavailable', reason: `AGENDA_EFFECTS_${agendaEffects.reason}` };
  const source = selection.provenance.find((candidate) => candidate.sourceId === 'source:k26-004-synthetic-media');
  if (source === undefined) return { status: 'unavailable', reason: 'SOURCE_PROVENANCE_MISSING' };
  return {
    status: 'resolved',
    context: {
      status: 'resolved',
      registryId: SYNTHETIC_MEDIA_REGISTRY.registryId,
      asOf: selection.asOf as DateString,
      channelId: access.channelId,
      agendaId: agendaEffects.agendaId,
      source: source as SyntheticMediaProvenance,
      effectiveReach: access.effectiveReach,
      agendaEffects: {
        totalStrength: agendaEffects.totalStrength,
        uncertainty: agendaEffects.uncertainty,
        effectIds: agendaEffects.contributions.map((contribution) => contribution.effectId),
      },
    },
  };
}

function createMediaElectionState(state: CanonicalState, mediaContext: CanonicalMediaContext): CanonicalMediaElectionState {
  const campaign = beginCampaign({ campaignId: 'campaign:synthetic-republic', candidateId: 'candidate:player', budget: { available: 1000 }, period: 1, phase: 'campaign' });
  return {
    campaign,
    latentPreferences: [
      { candidateId: 'player', score: 42 + deterministicPreference(state.seed, 'player') },
      { candidateId: 'opponent', score: 38 + deterministicPreference(state.seed, 'opponent') },
      { candidateId: 'coalition', score: 20 + deterministicPreference(state.seed, 'coalition') },
    ],
    campaignImpact: 0,
    mediaContext,
    media: [],
    polls: [],
    election: { status: 'idle' },
    usedIds: [],
    eventLedger: [],
  };
}

function ensureMediaElectionState(state: CanonicalState): CanonicalMediaElectionState {
  if (state.mediaElection !== undefined) return state.mediaElection;
  const resolved = resolveSyntheticMediaContext(state);
  if (resolved.status === 'unavailable') throw new Error(`MEDIA_UNAVAILABLE:${resolved.reason}`);
  return createMediaElectionState(state, resolved.context);
}

function syntheticElectionRule(): ElectionRule {
  return {
    ruleId: 'rule:synthetic-republic-largest-remainder-v1',
    validFrom: '2025-01-01',
    allocation: 'largest-remainder',
    seatsToAllocate: 100,
    voteThreshold: 0.05,
    status: 'simulation',
  };
}

function electionCandidates(core: CanonicalMediaElectionState): readonly ElectionCandidate[] {
  return core.latentPreferences.map((preference) => ({
    candidateId: preference.candidateId,
    label: preference.candidateId === 'player' ? 'River Alliance (fictional)' : preference.candidateId === 'opponent' ? 'Harbor Forum (fictional)' : 'Orchard League (fictional)',
    votes: Math.max(0, Math.round(preference.score + (preference.candidateId === 'player' ? core.campaignImpact + core.mediaContext.agendaEffects.totalStrength : 0))),
  }));
}

function determineWinner(result: ElectionResult): 'player' | 'opponent' | 'coalition' {
  const ordered = [...result.results].sort((left, right) => right.seats - left.seats || right.votes - left.votes || left.candidateId.localeCompare(right.candidateId));
  const candidateId = ordered[0]?.candidateId;
  return candidateId === 'player' || candidateId === 'opponent' || candidateId === 'coalition' ? candidateId : 'opponent';
}

function seededElectionRng(seed: number): { readonly nextInt: (maxExclusive: number) => number } {
  let value = (seed ^ 0x9e3779b9) >>> 0;
  return { nextInt(maxExclusive) { value = Math.imul(value ^ (value >>> 16), 0x45d9f3b) >>> 0; return value % maxExclusive; } };
}

function deterministicPreference(seed: number, candidateId: string): number {
  let value = seed >>> 0;
  for (const character of candidateId) value = Math.imul(value ^ character.charCodeAt(0), 0x45d9f3b) >>> 0;
  return value % 11;
}

function projectMediaElection(core: CanonicalMediaElectionState, dayIndex: number): Pick<EngineViewModel, 'media' | 'polls' | 'campaign' | 'election'> {
  return {
    media: core.media.map(({ mediaId, headline, sourceLabel, publishedOn, provenance }) => ({ mediaId, headline, sourceLabel, publishedOn, provenance })),
    polls: core.polls.map((poll) => ({
      pollId: poll.pollId,
      subjectId: poll.subjectId,
      share: poll.share,
      marginOfError: poll.marginOfError,
      sampleSize: poll.sampleSize,
      sourceLabel: poll.sourceLabel,
      publishedOn: poll.publishedOn,
      ageDays: Math.max(0, dayIndex - poll.publishedDayIndex),
      confidence: Math.max(0, Math.min(1, poll.sampleSize / 1000)) * (poll.uncertainty === 'low' ? 1 : poll.uncertainty === 'medium' ? 0.75 : 0.5),
      simulatedTruth: 'simulated',
      uncertainty: poll.uncertainty,
      provenance: poll.provenance,
    })),
    campaign: { actionCount: core.campaign.actionSequence, influence: core.campaignImpact },
    election: {
      status: core.election.status,
      ...(core.election.winner === undefined ? {} : { winner: core.election.winner }),
      ...(core.election.reason === undefined ? {} : { reason: core.election.reason }),
      ...(core.election.causes === undefined ? {} : { causes: core.election.causes }),
      ...(core.election.result === undefined ? {} : {
        totalVotes: core.election.result.totalVotes,
        totalSeats: core.election.result.totalSeats,
        seatsAllocated: core.election.result.seatsAllocated,
        results: core.election.result.results.map(({ candidateId, label, votes, seats, eligible }) => ({ candidateId, label, votes, seats, eligible })),
        tieBreaks: core.election.result.events.length,
        events: core.election.result.events.map(({ type, index, candidateIds, selectedCandidateId }) => ({ type, index, candidateIds, selectedCandidateId })),
      }),
    },
  };
}

function validateMediaElectionState(core: CanonicalMediaElectionState, phase: EnginePhase): readonly string[] {
  const errors: string[] = [];
  if (!isPlainRecord(core.campaign) || core.campaign.candidateId !== 'candidate:player' || core.campaign.phase !== 'campaign' || !isPlainRecord(core.campaign.budget)) errors.push('mediaElection campaign is invalid');
  const latentIds = ['player', 'opponent', 'coalition'];
  if (!Array.isArray(core.latentPreferences) || core.latentPreferences.length !== latentIds.length || new Set(core.latentPreferences.map((preference) => preference.candidateId)).size !== latentIds.length || core.latentPreferences.some((preference) => !nonEmpty(preference.candidateId) || !Number.isFinite(preference.score) || preference.score < 0) || !latentIds.every((candidateId) => core.latentPreferences.some((preference) => preference.candidateId === candidateId))) errors.push('mediaElection latent preferences are invalid');
  if (!Number.isSafeInteger(core.campaignImpact) || core.campaignImpact < 0) errors.push('mediaElection campaign impact is invalid');
  const validContext = isPlainRecord(core.mediaContext)
    && core.mediaContext.status === 'resolved'
    && isPlainRecord(core.mediaContext.source)
    && core.mediaContext.source.sourceKind === 'generated-test'
    && core.mediaContext.source.trust === 'test-only'
    && typeof core.mediaContext.source.locator === 'string'
    && core.mediaContext.source.locator.startsWith('fixture://')
    && Number.isFinite(core.mediaContext.effectiveReach)
    && core.mediaContext.effectiveReach >= 0
    && isPlainRecord(core.mediaContext.agendaEffects)
    && Number.isFinite(core.mediaContext.agendaEffects.totalStrength);
  if (!validContext) errors.push('mediaElection media context is invalid');
  const validCollections = Array.isArray(core.media) && core.media.every(isPlainRecordValue)
    && Array.isArray(core.polls) && core.polls.every(isPlainRecordValue)
    && Array.isArray(core.usedIds) && core.usedIds.every((id) => typeof id === 'string')
    && Array.isArray(core.eventLedger) && core.eventLedger.every(isPlainRecordValue);
  if (!validCollections) errors.push('mediaElection collections are invalid');
  if (validCollections && (!Number.isSafeInteger(core.campaign.actionSequence) || core.campaign.actionSequence < 0)) errors.push('mediaElection campaign sequence is invalid');
  const actionIds = validCollections ? core.eventLedger.filter((event): event is Extract<MediaElectionEvent, { readonly type: 'campaign-action-applied' }> => event.type === 'campaign-action-applied').map((event) => event.actionId) : [];
  const allIds = validCollections ? [...core.media.map((publication) => publication.mediaId), ...core.polls.map((poll) => poll.pollId), ...actionIds] : [];
  if (validCollections && (new Set(core.usedIds).size !== core.usedIds.length || core.usedIds.length !== allIds.length || core.usedIds.some((id) => !allIds.includes(id)))) errors.push('mediaElection IDs are invalid');
  if (validCollections && core.campaign.actionSequence !== actionIds.length) errors.push('mediaElection campaign sequence does not match campaign events');
  if (new Set(allIds).size !== allIds.length) errors.push('mediaElection IDs are not unique');
  if (validCollections && core.media.some((publication) => !nonEmpty(publication.sourceLabel) || !isPlainRecord(publication.provenance) || publication.provenance.sourceKind !== 'generated-test' || publication.provenance.trust !== 'test-only' || typeof publication.provenance.locator !== 'string' || !publication.provenance.locator.startsWith('fixture://'))) errors.push('mediaElection media provenance is invalid');
  if (validCollections && core.polls.some((poll) => !Number.isFinite(poll.share) || poll.share < 0 || poll.share > 100 || !Number.isFinite(poll.marginOfError) || poll.marginOfError < 0 || !Number.isSafeInteger(poll.sampleSize) || poll.sampleSize <= 0 || poll.simulatedTruth !== 'simulated' || !isPlainRecord(poll.provenance) || poll.provenance.sourceKind !== 'generated-test' || poll.provenance.trust !== 'test-only' || typeof poll.provenance.locator !== 'string' || !poll.provenance.locator.startsWith('fixture://'))) errors.push('mediaElection poll publication is invalid');

  const election = core.election;
  if (!isPlainRecord(election)) {
    errors.push('mediaElection election state is invalid');
  } else {
    const status = election.status;
    if (!['idle', 'started', 'resolved'].includes(status as string)) errors.push('mediaElection election status is invalid');
    if (phase === 'media' && status !== 'idle') errors.push('media phase requires an idle election');
    if (phase === 'election' && status !== 'started') errors.push('election phase requires a started election');
    if (phase === 'complete' && status !== 'resolved') errors.push('complete phase requires a resolved election');
    const candidates = election.candidates;
    const candidateRecords = Array.isArray(candidates) && candidates.every(isPlainRecordValue);
    if (candidates !== undefined && (!candidateRecords || new Set(candidates.map((candidate) => candidate.candidateId)).size !== candidates.length || candidates.some((candidate) => !nonEmpty(candidate.candidateId) || !nonEmpty(candidate.label) || !Number.isSafeInteger(candidate.votes) || candidate.votes < 0) || !latentIds.every((candidateId) => candidates.some((candidate) => candidate.candidateId === candidateId)))) errors.push('mediaElection election candidates are invalid');
    if (status === 'started' && (!isPlainRecord(election.rule) || !Array.isArray(candidates) || candidates.length !== latentIds.length)) errors.push('started election requires a rule and all candidates');
    if (status === 'resolved' && (!isPlainRecord(election.rule) || !Array.isArray(candidates) || election.result === undefined || !nonEmpty(String(election.winner)) || !nonEmpty(String(election.reason)) || !Array.isArray(election.causes) || election.causes.length === 0)) errors.push('resolved election requires a result and explainable projection');
    if (election.result !== undefined && !isPlainRecord(election.result)) errors.push('mediaElection election result is invalid');
    const result = isPlainRecord(election.result) ? election.result as ElectionResult : undefined;
    if (result !== undefined) {
      const resultItems = Array.isArray(result.results) && result.results.every(isPlainRecordValue) ? result.results : [];
      const resultEvents = Array.isArray(result.events) && result.events.every(isPlainRecordValue) ? result.events : [];
      const resultIds = new Set(resultItems.map((candidate) => candidate.candidateId));
      const seats = resultItems.reduce((total, candidate) => total + candidate.seats, 0);
      const votes = resultItems.reduce((total, candidate) => total + candidate.votes, 0);
      const resultsValid = Number.isSafeInteger(result.totalVotes) && result.totalVotes >= 0
        && Number.isSafeInteger(result.totalSeats) && result.totalSeats > 0
        && Number.isSafeInteger(result.seatsAllocated) && result.seatsAllocated >= 0
        && resultItems.length === latentIds.length
        && resultIds.size === resultItems.length
        && resultItems.every((candidate) => nonEmpty(candidate.candidateId) && nonEmpty(candidate.label) && Number.isSafeInteger(candidate.votes) && candidate.votes >= 0 && Number.isSafeInteger(candidate.seats) && candidate.seats >= 0 && typeof candidate.eligible === 'boolean')
        && resultEvents.length === (Array.isArray(result.events) ? result.events.length : 0)
        && resultEvents.every((event) => Number.isSafeInteger(event.index) && event.index >= 0 && Array.isArray(event.candidateIds) && event.candidateIds.length > 0 && event.candidateIds.includes(event.selectedCandidateId));
      if (!resultsValid || result.totalVotes !== votes || result.seatsAllocated !== seats || result.totalSeats !== (isPlainRecord(election.rule) ? election.rule.seatsToAllocate : undefined) || seats > result.totalSeats || resultEvents.some((event) => !event.candidateIds.includes(event.selectedCandidateId))) errors.push('mediaElection election totals do not conserve');
      if (typeof election.winner === 'string' && !resultIds.has(election.winner)) errors.push('mediaElection winner is not in election results');
    }
  }
  return errors;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPlainRecordValue(value: unknown): boolean {
  return isPlainRecord(value);
}

function syntheticSourceLabel(label: string): string {
  return `${SYNTHETIC_MEDIA_REGISTRY.sources[0]?.label ?? 'generated-test'} (${SYNTHETIC_MEDIA_REGISTRY.sources[0]?.locator ?? 'fixture://k26-004'}) / ${label}`;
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
