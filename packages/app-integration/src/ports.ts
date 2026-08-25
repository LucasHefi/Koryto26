import type { EngineCommand, EngineCommandRequest } from '../../worker-bridge/src/protocol.ts'
import type { JsonObject } from '../../worker-bridge/src/protocol.ts'
import type { LegislationKind, LegislationPhase, LegislationPipelineEvent, MajorityKind } from '../../legislation/src/index.ts'
import type { WorkerBridgeTransport } from '../../worker-bridge/src/transport.ts'

export type AppAction =
  | { readonly type: 'open-agenda-requested' }
  | { readonly type: 'open-negotiation-requested' }
  | { readonly type: 'make-offer-requested'; readonly offerId: string; readonly actorId: string; readonly subject: string; readonly expiresOn: string }
  | { readonly type: 'respond-to-offer-requested'; readonly offerId: string }
  | {
      readonly type: 'propose-legislation-requested'
      readonly proposalId: string
      readonly title: string
      readonly kind: LegislationKind
      readonly institution: string
      readonly resources: number
      readonly implementationLagDays: number
    }
  | { readonly type: 'advance-requested'; readonly unit: 'day' | 'month'; readonly amount: number }
  | { readonly type: 'treasury-adjustment-requested'; readonly delta: number }
  | { readonly type: 'pause-requested'; readonly paused: boolean }
  | { readonly type: 'open-media-requested' }
  | { readonly type: 'publish-media-requested'; readonly mediaId: string; readonly headline: string; readonly sourceLabel: string }
  | { readonly type: 'campaign-action-requested'; readonly actionId: string; readonly kind: 'rally' | 'canvass' | 'media' | 'policy' | 'debate' | 'fundraiser'; readonly cost: number; readonly influence: number }
  | { readonly type: 'record-poll-requested'; readonly pollId: string; readonly subjectId: string; readonly share: number; readonly marginOfError: number; readonly sampleSize: number; readonly sourceLabel: string }
  | { readonly type: 'start-election-requested' }
  | { readonly type: 'resolve-election-requested' }

export type ApplicationScenarioProjection = Readonly<{
  readonly scenarioId: string
  readonly title: string
  readonly role: string
  readonly totalSeats: number
  readonly parties: readonly Readonly<{ readonly partyId: string; readonly label: string; readonly seats: number }>[]
}>

export type ApplicationNegotiationProjection = Readonly<{
  readonly status: 'idle' | 'open' | 'offered' | 'accepted' | 'rejected' | 'countered' | 'deferred'
  readonly offer?: Readonly<{ readonly offerId: string; readonly actorId: string; readonly subject: string; readonly expiresOn: string }>
  readonly resolution?: Readonly<{ readonly offerId: string; readonly outcome: Exclude<ApplicationNegotiationProjection['status'], 'idle' | 'open' | 'offered'>; readonly reason: string; readonly supportEffect: number }>
}>

export type ApplicationLegislationEvent = JsonObject & Readonly<{
  readonly sequence: number
  readonly type: LegislationPipelineEvent['type']
  readonly proposalId: string
  readonly title: string
  readonly kind: LegislationKind
  readonly phase: LegislationPhase | 'enacted'
  readonly rulePackId: string
  readonly majority?: MajorityKind
}>

export type ApplicationLegislationProjection = Readonly<{
  readonly proposalId: string
  readonly title: string
  readonly kind: LegislationKind
  readonly events: readonly ApplicationLegislationEvent[]
  readonly implementation: Readonly<{
    readonly institution: string
    readonly resources: number
    readonly approvedOn: string
    readonly dueDate: string
    readonly lagDays: number
    readonly status: 'planned' | 'in_progress' | 'delayed' | 'partial' | 'complete' | 'blocked'
    readonly effectiveOn?: string
    readonly reason?: string
    readonly uncertainty?: Readonly<{ readonly kind: 'synthetic-bounded'; readonly minDays: number; readonly maxDays: number }>
  }>
}>

export type ApplicationViewModel = Readonly<{
  readonly date: string
  readonly dayIndex: number
  readonly month: number
  readonly year: number
  readonly paused: boolean
  readonly treasury: number
  readonly phase: 'briefing' | 'agenda' | 'negotiation' | 'implementation' | 'media' | 'election' | 'complete'
  readonly scenario?: ApplicationScenarioProjection
  readonly negotiation?: ApplicationNegotiationProjection
  readonly legislation?: ApplicationLegislationProjection
  readonly media?: readonly Readonly<{ readonly mediaId: string; readonly headline: string; readonly sourceLabel: string; readonly publishedOn: string; readonly provenance: Readonly<{ readonly sourceId: string; readonly label: string; readonly sourceKind: 'generated-test'; readonly locator: string; readonly trust: 'test-only' }> }>[]
  readonly polls?: readonly Readonly<{ readonly pollId: string; readonly subjectId: string; readonly share: number; readonly marginOfError: number; readonly sampleSize: number; readonly sourceLabel: string; readonly publishedOn: string; readonly ageDays: number; readonly confidence: number; readonly simulatedTruth: 'simulated'; readonly uncertainty: 'low' | 'medium' | 'high'; readonly provenance: Readonly<{ readonly sourceId: string; readonly label: string; readonly sourceKind: 'generated-test'; readonly locator: string; readonly trust: 'test-only' }> }>[]
  readonly campaign?: Readonly<{ readonly actionCount: number; readonly influence: number }>
  readonly election?: Readonly<{ readonly status: 'idle' | 'started' | 'resolved'; readonly winner?: 'player' | 'opponent' | 'coalition'; readonly reason?: string; readonly causes?: readonly string[]; readonly totalVotes?: number; readonly totalSeats?: number; readonly seatsAllocated?: number; readonly results?: readonly Readonly<{ readonly candidateId: string; readonly label: string; readonly votes: number; readonly seats: number; readonly eligible: boolean }>[]; readonly tieBreaks?: number; readonly events?: readonly Readonly<{ readonly type: 'seat-tie-break'; readonly index: number; readonly candidateIds: readonly string[]; readonly selectedCandidateId: string }>[] }>
}>

export type ApplicationErrorCode = 'INVALID_COMMAND' | 'BRIDGE_PROTOCOL' | 'REMOTE_ERROR' | 'APPLICATION_CLOSED'
export interface ApplicationError {
  readonly code: ApplicationErrorCode
  readonly message: string
  readonly requestId?: string
  readonly commandId?: string
}

export type ApplicationState =
  | { readonly status: 'idle' }
  | { readonly status: 'dispatching'; readonly commandId: string; readonly sequence: number; readonly previousViewModel?: ApplicationViewModel }
  | { readonly status: 'ready'; readonly sequence: number; readonly stateHash: string; readonly viewModel: ApplicationViewModel }
  | { readonly status: 'error'; readonly error: ApplicationError; readonly sequence: number; readonly lastViewModel?: ApplicationViewModel }

export interface ApplicationReadyResult {
  readonly requestId: string
  readonly sequence: number
  readonly stateHash: string
  readonly viewModel: ApplicationViewModel
  readonly state: Extract<ApplicationState, { readonly status: 'ready' }>
}
export type ApplicationDispatchResult =
  | { readonly ok: true; readonly value: ApplicationReadyResult }
  | { readonly ok: false; readonly error: ApplicationError; readonly state: Extract<ApplicationState, { readonly status: 'error' }> }

export interface ApplicationCommandPort { readonly dispatchAction: (action: AppAction) => Promise<ApplicationDispatchResult> }
export interface ApplicationViewModelPort {
  readonly getState: () => ApplicationState
  readonly subscribe: (listener: (state: ApplicationState) => void) => () => void
}
export interface ApplicationIntegration extends ApplicationCommandPort, ApplicationViewModelPort { readonly close: () => void }

export interface EngineWorkerOptions { readonly seed: number; readonly initialDate?: string; readonly issuedAt?: string }
export interface ApplicationIntegrationOptions { readonly transport: WorkerBridgeTransport; readonly issuedAt?: string }
export interface EngineWorkerTransport extends WorkerBridgeTransport { readonly receivedRequests: () => readonly EngineCommandRequest[] }
export type WorkerEngineCommand = EngineCommand
