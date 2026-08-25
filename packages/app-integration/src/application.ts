import { WorkerBridgeClient, WorkerBridgeProtocolError, type SnapshotResponse } from '../../worker-bridge/src/client.ts'
import type { EngineCommand } from '../../worker-bridge/src/protocol.ts'
import { createCommandEnvelope } from './engine-worker.ts'
import type { AppAction, ApplicationDispatchResult, ApplicationError, ApplicationIntegration, ApplicationIntegrationOptions, ApplicationState, ApplicationViewModel } from './ports.ts'
import { parseProjectionSnapshot, type ProjectionSnapshot } from './projection.ts'
import { isTrustedAction } from './trusted-action.ts'

const DEFAULT_ISSUED_AT = '2026-08-13T00:00:00.000Z'
function freezeViewModel(value: ApplicationViewModel): ApplicationViewModel { return Object.freeze({ date: value.date, dayIndex: value.dayIndex, month: value.month, year: value.year, paused: value.paused, treasury: value.treasury }) }
function invalid(message: string, commandId?: string): ApplicationError { return { code: 'INVALID_COMMAND', message, ...(commandId === undefined ? {} : { commandId }) } }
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
    case 'synthetic-open-agenda':
    case 'synthetic-open-negotiation':
    case 'synthetic-approve-legislation':
    case 'synthetic-advance-time':
    case 'synthetic-implement':
    case 'synthetic-start-election':
      if (action.type === 'synthetic-advance-time') {
        if (!Number.isSafeInteger(action.days) || action.days <= 0) throw new Error('synthetic advance days must be positive.')
        return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: action.type, payload: { days: action.days } })
      }
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: action.type, payload: {} })
    case 'synthetic-make-offer':
      if (![action.offerId, action.actorId, action.subject].every((value) => typeof value === 'string' && value.length > 0)) throw new Error('synthetic offers require non-empty fields.')
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: action.type, payload: { offerId: action.offerId, actorId: action.actorId, subject: action.subject } })
    case 'synthetic-respond-offer':
      if (!['accepted', 'rejected', 'countered', 'deferred'].includes(action.outcome) || (action.outcome !== 'accepted' && (!action.reason || action.reason.trim() === ''))) throw new Error('synthetic response outcomes require a valid reason when not accepted.')
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: action.type, payload: { outcome: action.outcome, ...(action.reason === undefined ? {} : { reason: action.reason }) } })
    case 'synthetic-propose-legislation':
      if (!action.proposalId || !action.title) throw new Error('synthetic legislation requires an id and title.')
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: action.type, payload: { proposalId: action.proposalId, title: action.title } })
    case 'synthetic-publish-media':
      if (!action.mediaId || !action.headline) throw new Error('synthetic media requires an id and headline.')
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: action.type, payload: { mediaId: action.mediaId, headline: action.headline } })
    case 'synthetic-publish-poll':
      if (!action.pollId || !action.subjectId || !Number.isFinite(action.share) || !Number.isFinite(action.marginOfError)) throw new Error('synthetic poll fields are invalid.')
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: action.type, payload: { pollId: action.pollId, subjectId: action.subjectId, share: action.share, marginOfError: action.marginOfError } })
    case 'synthetic-resolve-election':
      if (action.votes.length !== 3) throw new Error('synthetic election requires three declared vote totals.')
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: action.type, payload: { votes: [...action.votes] } })
  }
}
function mapBridgeError(error: unknown, command: EngineCommand): ApplicationError {
  if (error instanceof WorkerBridgeProtocolError) return { code: error.code === 'REMOTE_ERROR' ? 'REMOTE_ERROR' : 'BRIDGE_PROTOCOL', message: error.message, commandId: command.commandId }
  return { code: 'BRIDGE_PROTOCOL', message: error instanceof Error ? error.message : 'Worker bridge request failed.', commandId: command.commandId }
}

function getAuthoritativeSequence(error: unknown, fallback: number): number {
  return error instanceof WorkerBridgeProtocolError && error.sequence !== undefined ? error.sequence : fallback
}

function assertProjectionActionCorrelation(projection: ProjectionSnapshot, action: AppAction): void {
  const event = projection.events?.[0]
  if (event === undefined) {
    if (action.type.startsWith('synthetic-')) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Synthetic worker response is missing its authoritative event.')
    return
  }
  if (!action.type.startsWith('synthetic-')) {
    if (event.type === 'synthetic-command' || event.type === 'synthetic-phase-transition') throw new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Legacy worker response contains synthetic event metadata.')
    return
  }
  const transitionTargets: Partial<Record<AppAction['type'], string>> = {
    'synthetic-open-agenda': 'agenda', 'synthetic-open-negotiation': 'negotiation', 'synthetic-approve-legislation': 'implementation',
     'synthetic-implement': 'media', 'synthetic-start-election': 'election', 'synthetic-resolve-election': 'complete',
  }
  if (action.type === 'synthetic-respond-offer' && (action.outcome === 'accepted' || action.outcome === 'rejected')) transitionTargets[action.type] = 'legislation'
  if (event.type === 'synthetic-phase-transition') {
    if (transitionTargets[action.type] !== event.toPhase) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker synthetic phase event does not match the dispatched action.')
  } else if (event.type === 'synthetic-command') {
    if (event.commandType !== action.type) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker synthetic command event does not match the dispatched action.')
  } else {
    throw new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker projection event is not synthetic metadata.')
  }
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
  const dispatchAction = async (action: unknown): Promise<ApplicationDispatchResult> => {
    if (closed) {
      const error: ApplicationError = { code: 'APPLICATION_CLOSED', message: 'Application integration is closed.' }
      const next = Object.freeze({ status: 'error', error, sequence: expectedSequence }) as Extract<ApplicationState, { status: 'error' }>
      publish(next); return { ok: false, error, state: next }
    }
    if (!isTrustedAction(action)) {
      const applicationError = invalid('Only trusted actions created by createTrustedAction may be dispatched.')
      const next = Object.freeze({ status: 'error', error: applicationError, sequence: expectedSequence }) as Extract<ApplicationState, { status: 'error' }>
      publish(next); return { ok: false, error: applicationError, state: next }
    }
    const commandId = `app-command-${nextCommandNumber++}`
    let command: EngineCommand
    try {
      command = mapAction(action, commandId, expectedSequence, issuedAt)
    } catch (error: unknown) {
      const applicationError = invalid(error instanceof Error ? error.message : 'Invalid command.', commandId)
      const next = Object.freeze({ status: 'error', error: applicationError, sequence: expectedSequence }) as Extract<ApplicationState, { status: 'error' }>
      publish(next); return { ok: false, error: applicationError, state: next }
    }
    const previousViewModel = state.status === 'ready' ? state.viewModel : undefined
    publish({ status: 'dispatching', commandId, sequence: expectedSequence + 1, ...(previousViewModel === undefined ? {} : { previousViewModel }) })
    let responseSequence: number | undefined
    try {
      const response: SnapshotResponse<ApplicationViewModel> = await client.sendCommand(command)
      responseSequence = response.sequence
      expectedSequence = response.sequence
      const viewModel = freezeViewModel(response.viewModel)
       let projection: ProjectionSnapshot | undefined
        if (response.projection === undefined) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker response is missing authoritative projection metadata.')
        {
         const parsedProjection = parseProjectionSnapshot(response.projection)
          if (!parsedProjection.ok) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', parsedProjection.error)
          projection = parsedProjection.value
          assertProjectionActionCorrelation(projection, action)
          if (projection.sequence !== response.sequence || projection.stateHash !== response.stateHash) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker response projection does not match its envelope.')
          if (viewModel.date !== projection.date || viewModel.dayIndex !== projection.dayIndex) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker response view model date does not match its projection.')
       }
      const readyState = Object.freeze({ status: 'ready', sequence: response.sequence, stateHash: response.stateHash, viewModel }) as Extract<ApplicationState, { status: 'ready' }>
      publish(readyState)
        return { ok: true, value: { requestId: response.requestId, sequence: response.sequence, stateHash: response.stateHash, viewModel, projection, state: readyState } }
    } catch (error: unknown) {
      const applicationError = mapBridgeError(error, command)
      const sequence = getAuthoritativeSequence(error, responseSequence ?? expectedSequence)
      expectedSequence = sequence
      const next = Object.freeze({ status: 'error', error: applicationError, sequence, ...(previousViewModel === undefined ? {} : { lastViewModel: previousViewModel }) }) as Extract<ApplicationState, { status: 'error' }>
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
