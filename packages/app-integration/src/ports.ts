import type { EngineCommand, EngineCommandRequest } from '../../worker-bridge/src/protocol.ts'
import type { WorkerBridgeTransport, WorkerLike } from '../../worker-bridge/src/transport.ts'
import type { ProjectionSnapshot } from './projection.ts'

export type AppAction =
  | { readonly type: 'advance-requested'; readonly unit: 'day' | 'month'; readonly amount: number }
  | { readonly type: 'treasury-adjustment-requested'; readonly delta: number }
  | { readonly type: 'pause-requested'; readonly paused: boolean }

export type ApplicationViewModel = Readonly<{
  readonly date: string
  readonly dayIndex: number
  readonly month: number
  readonly year: number
  readonly paused: boolean
  readonly treasury: number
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
  readonly projection: ProjectionSnapshot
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

export interface EngineWorkerOptions { readonly seed: number; readonly initialDate?: string; readonly issuedAt?: string; readonly worker?: WorkerLike }
export interface ApplicationIntegrationOptions { readonly transport: WorkerBridgeTransport; readonly issuedAt?: string; readonly timeoutMs?: number; readonly onTiming?: (timing: { readonly requestId: string; readonly sequence: number; readonly responseMs: number }) => void; readonly now?: () => number }
export interface EngineWorkerTransport extends WorkerBridgeTransport { readonly receivedRequests: () => readonly EngineCommandRequest[] }
export type WorkerEngineCommand = EngineCommand
