import type { EngineCommand, EngineCommandRequest } from '../../worker-bridge/src/protocol.ts'
import type { WorkerBridgeTransport, WorkerLike } from '../../worker-bridge/src/transport.ts'
import type { ProjectionSnapshot } from './projection.ts'
import type { CampaignAction } from '../../engine-core/src/game-campaign.ts'

export type AppActionType =
  | 'campaign-action'
  | 'advance-requested' | 'treasury-adjustment-requested' | 'pause-requested'
  | 'synthetic-open-agenda' | 'synthetic-open-negotiation' | 'synthetic-make-offer' | 'synthetic-respond-offer'
  | 'synthetic-propose-legislation' | 'synthetic-approve-legislation' | 'synthetic-advance-time' | 'synthetic-implement'
  | 'synthetic-publish-media' | 'synthetic-publish-poll' | 'synthetic-start-election' | 'synthetic-resolve-election'

type TrustedActionBrand = { readonly __trustedAction: unique symbol }
export type AppAction = TrustedActionBrand & (
  | CampaignAction
  | { readonly type: 'advance-requested'; readonly unit: 'day' | 'month'; readonly amount: number }
  | { readonly type: 'treasury-adjustment-requested'; readonly delta: number }
  | { readonly type: 'pause-requested'; readonly paused: boolean }
  | { readonly type: 'synthetic-open-agenda' }
  | { readonly type: 'synthetic-open-negotiation' }
  | { readonly type: 'synthetic-make-offer'; readonly offerId: string; readonly actorId: string; readonly subject: string }
  | { readonly type: 'synthetic-respond-offer'; readonly outcome: 'accepted' | 'rejected' | 'countered' | 'deferred'; readonly reason?: string }
  | { readonly type: 'synthetic-propose-legislation'; readonly proposalId: string; readonly title: string }
  | { readonly type: 'synthetic-approve-legislation' }
  | { readonly type: 'synthetic-advance-time'; readonly days: number }
  | { readonly type: 'synthetic-implement' }
  | { readonly type: 'synthetic-publish-media'; readonly mediaId: string; readonly headline: string }
  | { readonly type: 'synthetic-publish-poll'; readonly pollId: string; readonly subjectId: string; readonly share: number; readonly marginOfError: number }
  | { readonly type: 'synthetic-start-election' }
  | { readonly type: 'synthetic-resolve-election'; readonly votes: readonly [number, number, number] }
)

export type ApplicationViewModel = Readonly<{
  readonly date: string
  readonly dayIndex: number
  readonly month: number
  readonly year: number
  readonly paused: boolean
  readonly treasury: number
}>

export type ApplicationErrorCode = 'INVALID_COMMAND' | 'BRIDGE_PROTOCOL' | 'REMOTE_ERROR' | 'APPLICATION_CLOSED' | 'OPERATION_INDETERMINATE'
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
  readonly projection: ProjectionSnapshot
  readonly state: Extract<ApplicationState, { readonly status: 'ready' }>
}
export type ApplicationDispatchResult =
  | { readonly ok: true; readonly value: ApplicationReadyResult }
  | { readonly ok: false; readonly error: ApplicationError; readonly state: Extract<ApplicationState, { readonly status: 'error' }> }

export interface ApplicationCommandPort { readonly dispatchAction: (action: unknown) => Promise<ApplicationDispatchResult> }
export interface ApplicationViewModelPort {
  readonly getState: () => ApplicationState
  readonly subscribe: (listener: (state: ApplicationState) => void) => () => void
}
export interface ApplicationIntegration extends ApplicationCommandPort, ApplicationViewModelPort { readonly close: () => void }

export interface EngineWorkerOptions { readonly seed: number; readonly initialDate?: string; readonly issuedAt?: string; readonly worker?: WorkerLike }
export interface ApplicationIntegrationOptions { readonly transport: WorkerBridgeTransport; readonly issuedAt?: string; readonly timeoutMs?: number; readonly onTiming?: (timing: { readonly requestId: string; readonly sequence: number; readonly responseMs: number }) => void; readonly now?: () => number }
export interface EngineWorkerTransport extends WorkerBridgeTransport { readonly receivedRequests: () => readonly EngineCommandRequest[] }
export type WorkerEngineCommand = EngineCommand
