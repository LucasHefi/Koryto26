import { WorkerBridgeClient, WorkerBridgeProtocolError, type SnapshotResponse } from '../../worker-bridge/src/client.ts'
import type { EngineCommand } from '../../worker-bridge/src/protocol.ts'
import { createCommandEnvelope } from './engine-worker.ts'
import type { AppAction, ApplicationDispatchResult, ApplicationError, ApplicationIntegration, ApplicationIntegrationOptions, ApplicationState, ApplicationViewModel } from './ports.ts'
import { parseProjectionSnapshot, type ProjectionSnapshot } from './projection.ts'

const DEFAULT_ISSUED_AT = '2026-08-13T00:00:00.000Z'
function freezeViewModel(value: ApplicationViewModel): ApplicationViewModel { return Object.freeze({ date: value.date, dayIndex: value.dayIndex, month: value.month, year: value.year, paused: value.paused, treasury: value.treasury }) }
function invalid(message: string, commandId: string): ApplicationError { return { code: 'INVALID_COMMAND', message, commandId } }
function validateActionBoundary(action: unknown): asserts action is AppAction {
  if (action === null || typeof action !== 'object' || Array.isArray(action)) throw new Error('Unsupported application action.')
  const record = action as Record<string, unknown>
  const prototype = Object.getPrototypeOf(record)
  if (prototype !== Object.prototype && prototype !== null) throw new Error('Unsupported application action shape.')
  const keys = Reflect.ownKeys(record)
  const typeDescriptor = Object.getOwnPropertyDescriptor(record, 'type')
  if (typeDescriptor === undefined || !('value' in typeDescriptor) || typeof typeDescriptor.value !== 'string') throw new Error('Unsupported application action.')
  const allowed: Record<string, readonly string[]> = {
    'advance-requested': ['type', 'unit', 'amount'], 'treasury-adjustment-requested': ['type', 'delta'], 'pause-requested': ['type', 'paused'],
    'synthetic-open-agenda': ['type'], 'synthetic-open-negotiation': ['type'], 'synthetic-make-offer': ['type', 'offerId', 'actorId', 'subject'],
    'synthetic-respond-offer': ['type', 'outcome', 'reason'], 'synthetic-propose-legislation': ['type', 'proposalId', 'title'],
    'synthetic-approve-legislation': ['type'], 'synthetic-advance-time': ['type', 'days'], 'synthetic-implement': ['type'],
    'synthetic-publish-media': ['type', 'mediaId', 'headline'], 'synthetic-publish-poll': ['type', 'pollId', 'subjectId', 'share', 'marginOfError'],
    'synthetic-start-election': ['type'], 'synthetic-resolve-election': ['type', 'votes'],
  }
  const expected = allowed[typeDescriptor.value]
  if (expected === undefined || (typeDescriptor.value === 'synthetic-respond-offer' && (keys.length !== 2 && keys.length !== 3) || typeDescriptor.value !== 'synthetic-respond-offer' && keys.length !== expected.length) || keys.some((key) => typeof key !== 'string' || !expected.includes(key))) throw new Error('Unsupported application action shape.')
  for (const key of keys) { const descriptor = Object.getOwnPropertyDescriptor(record, key); if (descriptor === undefined || !('value' in descriptor)) throw new Error('Application action fields must be own data properties.') }
  try { (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(record) } catch { throw new Error('Unsupported application action shape.') }
}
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
    try { validateActionBoundary(action); command = mapAction(action, commandId, expectedSequence, issuedAt) } catch (error: unknown) {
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
       let projection: ProjectionSnapshot | undefined
        if (response.projection === undefined) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker response is missing authoritative projection metadata.')
        {
         const parsedProjection = parseProjectionSnapshot(response.projection)
         if (!parsedProjection.ok) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', parsedProjection.error)
         projection = parsedProjection.value
          if (projection.sequence !== response.sequence || projection.stateHash !== response.stateHash) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker response projection does not match its envelope.')
          if (viewModel.date !== projection.date || viewModel.dayIndex !== projection.dayIndex) throw new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker response view model date does not match its projection.')
       }
      const readyState = Object.freeze({ status: 'ready', sequence: response.sequence, stateHash: response.stateHash, viewModel }) as Extract<ApplicationState, { status: 'ready' }>
      publish(readyState)
        return { ok: true, value: { requestId: response.requestId, sequence: response.sequence, stateHash: response.stateHash, viewModel, projection, state: readyState } }
    } catch (error: unknown) {
      const applicationError = mapBridgeError(error, command)
      const sequence = getAuthoritativeSequence(error, expectedSequence)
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
