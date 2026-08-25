import { WorkerBridgeClient, WorkerBridgeProtocolError, type SnapshotResponse } from '../../worker-bridge/src/client.ts'
import type { EngineCommand } from '../../worker-bridge/src/protocol.ts'
import { createCommandEnvelope } from './engine-worker.ts'
import type { AppAction, ApplicationDispatchResult, ApplicationError, ApplicationIntegration, ApplicationIntegrationOptions, ApplicationState, ApplicationViewModel } from './ports.ts'
import { parseProjectionSnapshot } from './projection.ts'

const DEFAULT_ISSUED_AT = '2026-08-13T00:00:00.000Z'
function freezeViewModel(value: ApplicationViewModel): ApplicationViewModel { return Object.freeze({ date: value.date, dayIndex: value.dayIndex, month: value.month, year: value.year, paused: value.paused, treasury: value.treasury }) }
function invalid(message: string, commandId: string): ApplicationError { return { code: 'INVALID_COMMAND', message, commandId } }
function mapAction(action: AppAction, commandId: string, expectedSequence: number, issuedAt: string): EngineCommand {
  switch (action.type) {
    case 'advance-requested':
      if ((action.unit !== 'day' && action.unit !== 'month') || !Number.isSafeInteger(action.amount) || action.amount <= 0) throw new Error('advance-requested requires a positive day or month amount.')
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'advance', payload: { unit: action.unit, amount: action.amount } })
    case 'treasury-adjustment-requested':
      if (!Number.isSafeInteger(action.delta)) throw new Error('treasury-adjustment-requested.delta must be a safe integer.')
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'adjust-treasury', payload: { delta: action.delta } })
    case 'pause-requested':
      if (typeof action.paused !== 'boolean') throw new Error('pause-requested.paused must be boolean.')
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'set-paused', payload: { paused: action.paused } })
    case 'open-agenda-requested':
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'open-agenda', payload: {} })
    case 'open-negotiation-requested':
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'open-negotiation', payload: {} })
    case 'make-offer-requested':
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'make-offer', payload: { offerId: action.offerId, actorId: action.actorId, subject: action.subject, expiresOn: action.expiresOn } })
    case 'respond-to-offer-requested':
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'respond-to-offer', payload: { offerId: action.offerId } })
    case 'propose-legislation-requested':
      return createCommandEnvelope({
        commandId,
        idempotencyKey: commandId,
        issuedAt,
        expectedSequence,
        type: 'propose-legislation',
        payload: {
          proposalId: action.proposalId,
          title: action.title,
          kind: action.kind,
          institution: action.institution,
          resources: action.resources,
          implementationLagDays: action.implementationLagDays,
        },
      })
  }
  return action as never
}
function mapBridgeError(error: unknown, command: EngineCommand): ApplicationError {
  if (error instanceof WorkerBridgeProtocolError) return { code: error.code === 'REMOTE_ERROR' ? 'REMOTE_ERROR' : 'BRIDGE_PROTOCOL', message: error.message, commandId: command.commandId }
  return { code: 'BRIDGE_PROTOCOL', message: error instanceof Error ? error.message : 'Worker bridge request failed.', commandId: command.commandId }
}

export function createApplicationIntegration(options: ApplicationIntegrationOptions): ApplicationIntegration {
  const client = new WorkerBridgeClient<ApplicationViewModel>(options.transport)
  const listeners = new Set<(state: ApplicationState) => void>()
  const issuedAt = options.issuedAt ?? DEFAULT_ISSUED_AT
  let nextCommandNumber = 1
  let expectedSequence = 0
  let state: ApplicationState = Object.freeze({ status: 'idle' })
  let closed = false
  const publish = (next: ApplicationState): void => { state = Object.freeze(next); for (const listener of listeners) listener(state) }
  const dispatchAction = async (action: AppAction): Promise<ApplicationDispatchResult> => {
    if (closed) {
      const error: ApplicationError = { code: 'APPLICATION_CLOSED', message: 'Application integration is closed.' }
      const next = Object.freeze({ status: 'error', error, sequence: expectedSequence }) as Extract<ApplicationState, { status: 'error' }>
      publish(next); return { ok: false, error, state: next }
    }
    const commandId = `app-command-${nextCommandNumber++}`
    let command: EngineCommand
    try { command = mapAction(action, commandId, expectedSequence, issuedAt) } catch (error: unknown) {
      const applicationError = invalid(error instanceof Error ? error.message : 'Invalid command.', commandId)
      const next = Object.freeze({ status: 'error', error: applicationError, sequence: expectedSequence }) as Extract<ApplicationState, { status: 'error' }>
      publish(next); return { ok: false, error: applicationError, state: next }
    }
    const previousViewModel = state.status === 'ready' ? state.viewModel : undefined
    publish({ status: 'dispatching', commandId, sequence: expectedSequence + 1, ...(previousViewModel === undefined ? {} : { previousViewModel }) })
    try {
      const response: SnapshotResponse<ApplicationViewModel> = await client.sendCommand(command)
      expectedSequence = response.sequence
      const viewModel = freezeViewModel(response.viewModel)
      if (response.projection === undefined) throw new Error('Accepted worker snapshot omitted projection metadata.')
       const parsedProjection = parseProjectionSnapshot(response.projection)
       if (!parsedProjection.ok) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', parsedProjection.error)
       const projection = parsedProjection.value
      const readyState = Object.freeze({ status: 'ready', sequence: response.sequence, stateHash: response.stateHash, viewModel }) as Extract<ApplicationState, { status: 'ready' }>
      publish(readyState)
      return { ok: true, value: { requestId: response.requestId, sequence: response.sequence, stateHash: response.stateHash, viewModel, projection, state: readyState } }
    } catch (error: unknown) {
      const applicationError = mapBridgeError(error, command)
      const next = Object.freeze({ status: 'error', error: applicationError, sequence: expectedSequence, ...(previousViewModel === undefined ? {} : { lastViewModel: previousViewModel }) }) as Extract<ApplicationState, { status: 'error' }>
      publish(next); return { ok: false, error: applicationError, state: next }
    }
  }
  return {
    dispatchAction,
    getState: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    close() { if (closed) return; closed = true; client.close(); listeners.clear() },
  }
}
