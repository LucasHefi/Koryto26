import {
  WorkerBridgeClient,
  type SnapshotResponse,
} from '../../worker-bridge/src/index.ts'
import {
  createCommandEnvelope,
} from './engine-worker.ts'
import { createOpenAgendaCommand } from '../../worker-bridge/src/protocol.ts'
import type {
  AppAction,
  ApplicationDispatchResult,
  ApplicationError,
  ApplicationIntegration,
  ApplicationIntegrationOptions,
  ApplicationState,
  ApplicationViewModel,
  EngineWorkerTransport,
} from './ports.ts'

const DEFAULT_ISSUED_AT = '2026-08-13T00:00:00.000Z'

type AppViewResponse = SnapshotResponse<ApplicationViewModel>

/**
 * Compatibility adapter for the existing worker-bridge surface. The richer
 * headless vertical-slice adapter lives in createApp; this adapter deliberately
 * exposes only the worker projection and never canonical state.
 */
export function createApplicationIntegration(
  options: ApplicationIntegrationOptions,
): ApplicationIntegration {
  let state: ApplicationState = { status: 'idle' }
  let commandNumber = 0
  let closed = false
  const listeners = new Set<(next: ApplicationState) => void>()
  const client = new WorkerBridgeClient<ApplicationViewModel>(options.transport, {
    onProtocolError: (error) => {
      const applicationError: ApplicationError = {
        code: error.code === 'REMOTE_ERROR' ? 'REMOTE_ERROR' : 'BRIDGE_PROTOCOL',
        message: error.message,
        ...(error.requestId === undefined ? {} : { requestId: error.requestId }),
      }
      setError(applicationError)
    },
  })

  const dispatchAction = async (action: AppAction): Promise<ApplicationDispatchResult> => {
    if (closed) {
      const error: ApplicationError = { code: 'APPLICATION_CLOSED', message: 'Application integration is closed.' }
      setError(error)
      return { ok: false, error, state: errorState(error) }
    }

    const validationError = validateAction(action)
    if (validationError !== undefined) {
      setError(validationError)
      return { ok: false, error: validationError, state: errorState(validationError) }
    }

    commandNumber += 1
    const commandId = `app-command-${commandNumber}`
    const issuedAt = options.issuedAt ?? DEFAULT_ISSUED_AT
    const expectedSequence = commandNumber - 1
    const command = toWorkerCommand(action, commandId, issuedAt, expectedSequence)
    const previous = state.status === 'ready' ? state.viewModel : undefined
    setState({
      status: 'dispatching',
      commandId,
      sequence: commandNumber,
      ...(previous === undefined ? {} : { previousViewModel: previous }),
    })

    try {
      const response = await client.sendCommand(command)
      const ready = readyResult(response)
      setState(ready.state)
      return { ok: true, value: ready }
    } catch (cause: unknown) {
      const error: ApplicationError = {
        code: 'REMOTE_ERROR',
        message: cause instanceof Error ? cause.message : 'Worker command failed.',
        ...(cause instanceof Error && 'requestId' in cause && typeof cause.requestId === 'string' ? { requestId: cause.requestId } : {}),
        commandId,
      }
      setError(error)
      return { ok: false, error, state: errorState(error) }
    }
  }

  const integration: ApplicationIntegration = {
    dispatchAction,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close() {
      if (closed) return
      closed = true
      client.close()
    },
  }

  return integration

  function setState(next: ApplicationState): void {
    state = next
    for (const listener of listeners) listener(state)
  }

  function setError(error: ApplicationError): void {
    setState(errorState(error))
  }
}

function readyResult(response: AppViewResponse) {
  const viewModel = Object.freeze({ ...response.viewModel })
  const state: Extract<ApplicationState, { readonly status: 'ready' }> = {
    status: 'ready',
    sequence: response.sequence,
    stateHash: response.stateHash,
    viewModel,
  }
  return {
    requestId: response.requestId,
    sequence: response.sequence,
    stateHash: response.stateHash,
    viewModel,
    state,
  }
}

function errorState(error: ApplicationError): Extract<ApplicationState, { readonly status: 'error' }> {
  return { status: 'error', error, sequence: 0 }
}

function validateAction(action: AppAction): ApplicationError | undefined {
  if (action.type === 'open-agenda-requested') return undefined
  if (action.type === 'advance-requested') {
    if (!Number.isSafeInteger(action.amount) || action.amount <= 0) {
      return { code: 'INVALID_COMMAND', message: 'Advance amount must be a positive safe integer.' }
    }
    return undefined
  }
  if (action.type === 'treasury-adjustment-requested') {
    if (!Number.isSafeInteger(action.delta)) {
      return { code: 'INVALID_COMMAND', message: 'Treasury delta must be a safe integer.' }
    }
    return undefined
  }
  if (action.type === 'pause-requested') {
    if (typeof action.paused !== 'boolean') {
      return { code: 'INVALID_COMMAND', message: 'Paused must be boolean.' }
    }
    return undefined
  }
  return { code: 'INVALID_COMMAND', message: 'Unsupported application action.' }
}

function toWorkerCommand(
  action: AppAction,
  commandId: string,
  issuedAt: string,
  expectedSequence: number,
) {
  switch (action.type) {
    case 'open-agenda-requested':
      return createOpenAgendaCommand({
        commandId,
        idempotencyKey: commandId,
        issuedAt,
        expectedSequence,
      })
    case 'advance-requested':
      return createCommandEnvelope({
        commandId,
        idempotencyKey: commandId,
        issuedAt,
        expectedSequence,
        type: 'advance',
        payload: { unit: action.unit, amount: action.amount },
      })
    case 'treasury-adjustment-requested':
      return createCommandEnvelope({
        commandId,
        idempotencyKey: commandId,
        issuedAt,
        expectedSequence,
        type: 'adjust-treasury',
        payload: { delta: action.delta },
      })
    case 'pause-requested':
      return createCommandEnvelope({
        commandId,
        idempotencyKey: commandId,
        issuedAt,
        expectedSequence,
        type: 'set-paused',
        payload: { paused: action.paused },
      })
  }
}

export type { EngineWorkerTransport }
