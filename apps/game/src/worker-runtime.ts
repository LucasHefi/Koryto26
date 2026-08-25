import {
  createApplicationIntegration,
  createEngineWorkerTransport,
  createUnavailableWorkerTransport,
  createProjectionCoalescer,
  type ApplicationError,
  type ApplicationIntegration,
  type EngineWorkerTransport,
  type ProjectionSnapshot,
} from '../../../packages/app-integration/src/index.ts'
import type { WorkerBridgeTransport } from '../../../packages/worker-bridge/src/transport.ts'
import type { WorkerLike } from '../../../packages/worker-bridge/src/transport.ts'

export const GAME_RUNTIME_SEED = 260426 as const
export const GAME_RUNTIME_DATE = '2026-04-01' as const
export const GAME_RUNTIME_ISSUED_AT = '2026-08-13T00:00:00.000Z' as const

type WorkerRuntimeState =
  | { readonly status: 'idle' }
  | { readonly status: 'dispatching' }
  | { readonly status: 'ready'; readonly stateHash: string; readonly date: string }
  | { readonly status: 'error'; readonly code: ApplicationError['code']; readonly message: string }

export interface WorkerBackedRuntime {
  readonly openAgenda: () => Promise<boolean>
  readonly advanceDay: () => Promise<boolean>
  readonly getState: () => WorkerRuntimeState
  readonly subscribe: (listener: (state: WorkerRuntimeState) => void) => () => void
  readonly getProjection: () => ProjectionSnapshot | undefined
  readonly subscribeProjection: (listener: (snapshot: ProjectionSnapshot) => void) => () => void
  readonly receivedRequests: () => readonly unknown[]
  readonly close: () => void
}

export interface WorkerBackedRuntimeOptions {
  readonly seed?: number
  readonly initialDate?: string
  readonly issuedAt?: string
  /** Test-only transport seam; production uses createEngineWorkerTransport by default. */
  readonly transport?: WorkerBridgeTransport
}

function createDefaultTransport(seed: number, initialDate: string, issuedAt: string): WorkerBridgeTransport {
  const workerConstructor = (globalThis as unknown as { Worker?: new (url: URL, options?: { type: 'module' }) => WorkerLike }).Worker
  if (workerConstructor !== undefined) {
    try {
      return createEngineWorkerTransport({ seed, initialDate, issuedAt, worker: new workerConstructor(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }) })
    } catch {
      return createUnavailableWorkerTransport()
    }
  }
  return createUnavailableWorkerTransport()
}

/**
 * The narrow runtime boundary used by the game shell.
 *
 * It deliberately returns only worker-owned metadata (date/hash), never the
 * canonical engine state or the application view model. Agenda navigation is
 * gated on the successful response from the real application integration.
 */
export function createWorkerBackedRuntime(options: WorkerBackedRuntimeOptions = {}): WorkerBackedRuntime {
  const seed = options.seed ?? GAME_RUNTIME_SEED
  const initialDate = options.initialDate ?? GAME_RUNTIME_DATE
  const issuedAt = options.issuedAt ?? GAME_RUNTIME_ISSUED_AT
  const transport = options.transport ?? createDefaultTransport(seed, initialDate, issuedAt)
  const application: ApplicationIntegration = createApplicationIntegration({ transport, issuedAt, timeoutMs: 5000 })
  const listeners = new Set<(state: WorkerRuntimeState) => void>()
  let state: WorkerRuntimeState = { status: 'idle' }
  let closed = false
  let inFlightAgenda: Promise<boolean> | null = null
  let authoritativeProjection: ProjectionSnapshot | undefined
  const projectionStream = createProjectionCoalescer()

  const publish = (next: WorkerRuntimeState): void => {
    state = next
    for (const listener of listeners) listener(state)
  }

  const advanceDay = (): Promise<boolean> => {
      if (inFlightAgenda !== null) return inFlightAgenda

      const operation = (async (): Promise<boolean> => {
      if (closed) {
        publish({ status: 'error', code: 'APPLICATION_CLOSED', message: 'Integrace aplikace je uzavřená.' })
        return false
      }

      publish({ status: 'dispatching' })
      const result = await application.dispatchAction({ type: 'open-agenda-requested' })
      if (result.ok === false) {
        publish({ status: 'error', code: result.error.code, message: result.error.message })
        return false
      }
      if (result.value.projection !== undefined && (authoritativeProjection === undefined || result.value.projection.sequence > authoritativeProjection.sequence)) {
        authoritativeProjection = result.value.projection
        projectionStream.publish(authoritativeProjection)
      }

      if (result.value.viewModel.phase !== 'agenda') {
        publish({ status: 'error', code: 'REMOTE_ERROR', message: 'Worker did not confirm agenda phase.' })
        return false
      }
      publish({
        status: 'ready',
        stateHash: result.value.stateHash,
        date: result.value.viewModel.date,
      })
      return true
      })()
      const guardedOperation = operation.finally(() => {
        if (inFlightAgenda === guardedOperation) inFlightAgenda = null
      })
      inFlightAgenda = guardedOperation
      return guardedOperation
  }

  return {
    openAgenda: advanceDay,
    advanceDay,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getProjection: () => authoritativeProjection,
    subscribeProjection: (listener) => projectionStream.subscribe(listener),
    receivedRequests() {
      if ('receivedRequests' in transport && typeof transport.receivedRequests === 'function') {
        return transport.receivedRequests()
      }
      return []
    },
    close() {
      if (closed) return
      closed = true
      inFlightAgenda = null
      application.close()
      projectionStream.close()
      listeners.clear()
    },
  }
}

export type { WorkerRuntimeState }
export type { EngineWorkerTransport }
