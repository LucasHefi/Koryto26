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
  readonly phase: 'briefing' | 'agenda' | 'negotiation' | 'implementation'
  readonly scenario?: ApplicationScenarioProjection
  readonly negotiation?: ApplicationNegotiationProjection
  readonly legislation?: ApplicationLegislationProjection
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
