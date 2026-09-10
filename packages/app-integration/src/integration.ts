import {
  WorkerBridgeClient,
  WorkerBridgeProtocolError,
  type SnapshotResponse,
  type EngineCommand,
} from '../../worker-bridge/src/index.ts'
import {
  createCommandEnvelope,
} from './engine-worker.ts'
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
import { parseProjectionSnapshot, type ProjectionSnapshot } from './projection.ts'
import { isTrustedAction } from './trusted-action.ts'
import { isTrustedExpandedAction, matchesExpandedAction, matchesExpandedViewModel, matchesExpandedContinuity, type TrustedExpandedAction } from './expanded-action.ts'
import type { ExpandedProjection } from '../../engine-core/src/expanded/public.ts'

type DispatchAction = AppAction | TrustedExpandedAction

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
  let expectedSequence = 0
  let nextSequence = 0
  let closed = false
  let indeterminate: { readonly actionKey: string; readonly command: EngineCommand } | undefined
  let lastAcceptedExpanded: ExpandedProjection | undefined
  const listeners = new Set<(next: ApplicationState) => void>()
  const client = new WorkerBridgeClient<ApplicationViewModel>(options.transport, {
    timeoutMs: options.timeoutMs,
    onTiming: options.onTiming,
    now: options.now,
    onProtocolError: (error) => {
      const applicationError: ApplicationError = {
        code: error.code === 'REMOTE_ERROR' ? 'REMOTE_ERROR' : 'BRIDGE_PROTOCOL',
        message: error.message,
        ...(error.requestId === undefined ? {} : { requestId: error.requestId }),
      }
       setError(applicationError, error.sequence)
    },
  })

  const dispatchAction = async (action: unknown): Promise<ApplicationDispatchResult> => {
    if (closed) {
      const error: ApplicationError = { code: 'APPLICATION_CLOSED', message: 'Application integration is closed.' }
      setError(error)
       return { ok: false, error, state: errorState(error, state) }
    }

    const validatedAction = validateAction(action)
    if ('code' in validatedAction) {
      setError(validatedAction)
       return { ok: false, error: validatedAction, state: errorState(validatedAction, state) }
    }

    const actionKey = JSON.stringify(validatedAction)
    if (indeterminate !== undefined && indeterminate.actionKey !== actionKey) {
      const error: ApplicationError = { code: 'OPERATION_INDETERMINATE', message: 'A previous operation is indeterminate and must be reconciled before another action is dispatched.' }
      setError(error, state.status === 'ready' || state.status === 'error' ? state.sequence : 0)
      return { ok: false, error, state: errorState(error, state, state.status === 'ready' || state.status === 'error' ? state.sequence : 0) }
    }
    commandNumber += indeterminate === undefined ? 1 : 0
    const commandId = indeterminate?.command.commandId ?? `app-command-${commandNumber}`
    const issuedAt = options.issuedAt ?? DEFAULT_ISSUED_AT
    const commandExpectedSequence = indeterminate?.command.expectedSequence ?? nextSequence
    if (indeterminate === undefined) nextSequence += 1
    let command: EngineCommand
    try {
      command = indeterminate?.command ?? toWorkerCommand(validatedAction, commandId, issuedAt, commandExpectedSequence)
    } catch {
      const error: ApplicationError = { code: 'INVALID_COMMAND', message: 'Unsupported application action.', commandId }
      setError(error)
      return { ok: false, error, state: errorState(error, state) }
    }
    const previous = state.status === 'ready' ? state.viewModel : state.status === 'error' ? state.lastViewModel : undefined
    setState({
      status: 'dispatching',
      commandId,
       sequence: command.expectedSequence + 1,
      ...(previous === undefined ? {} : { previousViewModel: previous }),
    })

    let responseSequence: number | undefined
    try {
       const response = await client.sendCommand(command)
       responseSequence = response.sequence
       expectedSequence = response.sequence
       nextSequence = Math.max(nextSequence, response.sequence)
      const ready = readyResult(response, validatedAction, lastAcceptedExpanded)
      indeterminate = undefined
      if (ready.projection.expanded !== undefined) lastAcceptedExpanded = ready.projection.expanded
      setState(ready.state)
      return { ok: true, value: ready }
    } catch (cause: unknown) {
      const error: ApplicationError = {
         code: cause instanceof WorkerBridgeProtocolError && (cause.code === 'TIMEOUT' || cause.code === 'OPERATION_INDETERMINATE') ? 'OPERATION_INDETERMINATE' : cause instanceof ApplicationBoundaryError || (cause instanceof WorkerBridgeProtocolError && cause.code !== 'REMOTE_ERROR') ? 'BRIDGE_PROTOCOL' : 'REMOTE_ERROR',
        message: cause instanceof Error ? cause.message : 'Worker command failed.',
        ...(cause instanceof Error && 'requestId' in cause && typeof cause.requestId === 'string' ? { requestId: cause.requestId } : {}),
        commandId,
      }
       const nonConsuming = cause instanceof WorkerBridgeProtocolError && ((cause.remoteCode === 'INVALID_COMMAND' || cause.remoteCode === 'OUT_OF_ORDER' || cause.remoteCode === 'DUPLICATE_REQUEST' || cause.code === 'OPERATION_INDETERMINATE') && cause.details?.sequenceConsumed === false)
       const authoritative = cause instanceof WorkerBridgeProtocolError ? cause.sequence : responseSequence
        const effectiveSequence = nonConsuming ? expectedSequence : cause instanceof WorkerBridgeProtocolError && cause.code === 'TIMEOUT' && state.status === 'dispatching' ? Math.max(0, state.sequence - 1) : authoritative
        if (nonConsuming) {
          nextSequence = expectedSequence
        } else if (!(cause instanceof WorkerBridgeProtocolError && cause.code === 'TIMEOUT') && authoritative !== undefined) {
         expectedSequence = authoritative
         nextSequence = Math.max(nextSequence, authoritative)
       }
        if (cause instanceof WorkerBridgeProtocolError && cause.code === 'TIMEOUT') indeterminate = { actionKey, command }
        else if (indeterminate?.command.commandId === command.commandId) indeterminate = undefined
         setError(error, effectiveSequence)
        return { ok: false, error, state: errorState(error, state, effectiveSequence) }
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

  function setError(error: ApplicationError, authoritativeSequence?: number): void {
    setState(errorState(error, state, authoritativeSequence))
  }
}

class ApplicationBoundaryError extends Error {
  readonly name = 'ApplicationBoundaryError'
}

function assertProjectionActionCorrelation(projection: ProjectionSnapshot, action: DispatchAction): void {
  const event = projection.events?.[0]
  if (action.type === 'expanded-action') {
    if (projection.expanded === undefined || event?.type !== 'expanded-command' || !matchesExpandedAction(event.command, action)) throw new ApplicationBoundaryError('Expanded response does not match the complete dispatched command.')
    return
  }
  if (projection.expanded !== undefined || event?.type === 'expanded-command') throw new ApplicationBoundaryError('Expanded response does not match the dispatched action.')
  if (action.type === 'campaign-action') {
    if (projection.campaign === undefined || event?.type !== 'campaign-command' || event.intent !== action.intent || event.choice !== action.choice) throw new ApplicationBoundaryError('Campaign response does not match the dispatched intent.')
    return
  }
  if (projection.campaign !== undefined || event?.type === 'campaign-command') throw new ApplicationBoundaryError('Campaign response does not match the dispatched intent.')
  if (event === undefined) {
    if (action.type.startsWith('synthetic-')) throw new ApplicationBoundaryError('Synthetic worker response is missing its authoritative event.')
    return
  }
  if (!action.type.startsWith('synthetic-')) {
    if (event.type === 'synthetic-command' || event.type === 'synthetic-phase-transition') throw new ApplicationBoundaryError('Legacy worker response contains synthetic event metadata.')
    return
  }
  const targets: Partial<Record<AppAction['type'], string>> = {
     'synthetic-open-agenda': 'agenda', 'synthetic-open-negotiation': 'negotiation', 'synthetic-approve-legislation': 'implementation',
     'synthetic-implement': 'media', 'synthetic-start-election': 'election', 'synthetic-resolve-election': 'complete',
  }
  if (action.type === 'synthetic-respond-offer' && (action.outcome === 'accepted' || action.outcome === 'rejected')) targets[action.type] = 'legislation'
  if (event.type === 'synthetic-phase-transition') {
    if (targets[action.type] !== event.toPhase) throw new ApplicationBoundaryError('Worker synthetic phase event does not match the dispatched action.')
  } else if (event.type === 'synthetic-command') {
    if (event.commandType !== action.type) throw new ApplicationBoundaryError('Worker synthetic command event does not match the dispatched action.')
  } else throw new ApplicationBoundaryError('Worker projection event is not synthetic metadata.')
}

function readyResult(response: AppViewResponse, action: DispatchAction, previousExpanded: ExpandedProjection | undefined) {
  let viewModel: ApplicationViewModel
  try {
    viewModel = parseApplicationViewModel(response.viewModel)
  } catch (error) {
    viewModel = parseLegacyWorkerViewModel(response.viewModel, error)
  }
  let projection: ProjectionSnapshot | undefined
  if (response.projection === undefined) {
    throw new ApplicationBoundaryError('Worker response is missing authoritative projection metadata.')
  }
  {
    const parsedProjection = parseProjectionSnapshot(response.projection)
    if (!parsedProjection.ok) throw new ApplicationBoundaryError(parsedProjection.error)
    projection = parsedProjection.value
    assertProjectionActionCorrelation(projection, action)
    if (projection.expanded !== undefined && !matchesExpandedViewModel(response.viewModel, projection.expanded)) throw new ApplicationBoundaryError('Expanded response view model does not match its public projection.')
    if (projection.sequence !== response.sequence || projection.stateHash !== response.stateHash) {
      throw new ApplicationBoundaryError('Worker response projection does not match its envelope.')
    }
    if (viewModel.date !== projection.date || viewModel.dayIndex !== projection.dayIndex) {
      throw new ApplicationBoundaryError('Worker response view model date does not match its projection.')
    }
    if (projection.expanded !== undefined) {
      if (action.type !== 'expanded-action' || !matchesExpandedContinuity(previousExpanded, projection.expanded, action)) throw new ApplicationBoundaryError('Expanded response does not continue the last accepted public state.')
    } else if (previousExpanded !== undefined) throw new ApplicationBoundaryError('An expanded runtime cannot publish another domain branch.')
  }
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
    projection,
    state,
  }
}

function parseLegacyWorkerViewModel(input: unknown, original: unknown): ApplicationViewModel {
  if (!isPlainRecord(input)) throw original
  const keys = Reflect.ownKeys(input)
  const legacyKeys = ['date', 'phase', 'treasury', 'deficit', 'parties', 'decision', 'timeline']
  if (keys.length !== legacyKeys.length || keys.some((key) => typeof key !== 'string' || !legacyKeys.includes(key))) throw original
  const date = readData(input, 'date')
  const phase = readData(input, 'phase')
  const treasury = readData(input, 'treasury')
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || typeof phase !== 'string' || typeof treasury !== 'number' || !Number.isFinite(treasury)) throw original
  const parsed = new Date(`${date}T00:00:00.000Z`)
  if (parsed.toISOString().slice(0, 10) !== date) throw original
  return Object.freeze({ date, dayIndex: 0, month: parsed.getUTCMonth() + 1, year: parsed.getUTCFullYear(), paused: false, treasury })
}

const APPLICATION_VIEW_MODEL_KEYS = [
  'date', 'dayIndex', 'month', 'year', 'paused', 'treasury',
  'sequence', 'tick', 'stateHash', 'kpis', 'deltas', 'changedDomains', 'uncertainty', 'provenance',
] as const

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function readData(record: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key)
  if (descriptor === undefined || !('value' in descriptor)) throw new ApplicationBoundaryError(`Application view model field ${key} is not an own data property.`)
  return descriptor.value
}

function parseApplicationViewModel(input: unknown): ApplicationViewModel {
  try {
    if (!isPlainRecord(input)) throw new ApplicationBoundaryError('Application view model must be a plain object.')
    const keys = Reflect.ownKeys(input)
    if (keys.length !== APPLICATION_VIEW_MODEL_KEYS.length && keys.length !== 6) throw new ApplicationBoundaryError('Application view model contains unknown fields.')
    if (keys.some((key) => typeof key !== 'string' || !APPLICATION_VIEW_MODEL_KEYS.includes(key as typeof APPLICATION_VIEW_MODEL_KEYS[number]))) throw new ApplicationBoundaryError('Application view model contains unknown fields.')
    const required = ['date', 'dayIndex', 'month', 'year', 'paused', 'treasury'] as const
    if (required.some((key) => !Object.prototype.hasOwnProperty.call(input, key))) throw new ApplicationBoundaryError('Application view model is missing a required field.')
    for (const key of keys) readData(input, key as string)
    const date = readData(input, 'date')
    const dayIndex = readData(input, 'dayIndex')
    const month = readData(input, 'month')
    const year = readData(input, 'year')
    const paused = readData(input, 'paused')
    const treasury = readData(input, 'treasury')
    const parsedDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && (() => {
      const parsed = new Date(`${date}T00:00:00.000Z`)
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    })()
    const validDayIndex = typeof dayIndex === 'number' && Number.isSafeInteger(dayIndex) && dayIndex >= 0
    const validMonth = typeof month === 'number' && Number.isSafeInteger(month) && month >= 1 && month <= 12
    const validYear = typeof year === 'number' && Number.isSafeInteger(year) && year >= 0
    if (!parsedDate || !validDayIndex || !validMonth || !validYear || typeof paused !== 'boolean' || typeof treasury !== 'number' || !Number.isFinite(treasury)) {
      throw new ApplicationBoundaryError('Application view model contains an invalid field.')
    }
    const optional = ['sequence', 'tick', 'stateHash', 'kpis', 'deltas', 'changedDomains', 'uncertainty', 'provenance'] as const
    for (const key of optional) {
      if (!Object.prototype.hasOwnProperty.call(input, key)) continue
      const value = readData(input, key)
      if ((key === 'sequence' || key === 'tick') && (!Number.isSafeInteger(value) || (value as number) < 0)) throw new ApplicationBoundaryError('Application view model contains invalid projection metadata.')
      if (key === 'stateHash' && typeof value !== 'string') throw new ApplicationBoundaryError('Application view model contains invalid projection metadata.')
      if ((key === 'kpis' || key === 'deltas') && !isPlainRecord(value)) throw new ApplicationBoundaryError('Application view model contains invalid projection metadata.')
      if (key === 'changedDomains' && (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))) throw new ApplicationBoundaryError('Application view model contains invalid projection metadata.')
      if (key === 'uncertainty' && value !== 'known' && value !== 'uncertain' && value !== 'unavailable') throw new ApplicationBoundaryError('Application view model contains invalid projection metadata.')
      if (key === 'provenance' && value !== 'simulated' && value !== 'derived') throw new ApplicationBoundaryError('Application view model contains invalid projection metadata.')
    }
    return Object.freeze({ date, dayIndex: dayIndex as number, month: month as number, year: year as number, paused, treasury })
  } catch (error) {
    if (error instanceof ApplicationBoundaryError) throw error
    throw new ApplicationBoundaryError('Application view model could not be inspected safely.')
  }
}

function errorState(error: ApplicationError, previous: ApplicationState = { status: 'idle' }, authoritativeSequence?: number): Extract<ApplicationState, { readonly status: 'error' }> {
  const authoritative = authoritativeSequence ?? (previous.status === 'ready' || previous.status === 'error' ? previous.sequence : previous.status === 'dispatching' ? Math.max(0, previous.sequence - 1) : 0)
  const lastViewModel = previous.status === 'ready' ? previous.viewModel : previous.status === 'error' ? previous.lastViewModel : previous.status === 'dispatching' ? previous.previousViewModel : undefined
  return { status: 'error', error, sequence: authoritative, ...(lastViewModel === undefined ? {} : { lastViewModel }) }
}

function validateAction(action: unknown): DispatchAction | ApplicationError {
  return isTrustedAction(action) || isTrustedExpandedAction(action) ? action : { code: 'INVALID_COMMAND', message: 'Only actions created by a supported trusted factory may be dispatched.' }
}

function toWorkerCommand(
  action: DispatchAction,
  commandId: string,
  issuedAt: string,
  expectedSequence: number,
): EngineCommand {
  if (action.type === 'expanded-action') return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: action.type, payload: { schemaVersion: action.schemaVersion, rulesId: action.rulesId, action: action.action } })
  if (action.type === 'campaign-action' || action.type.startsWith('synthetic-')) {
    const synthetic = action as unknown as Record<string, unknown>
    const payload = Object.fromEntries(Object.keys(synthetic).filter((key) => key !== 'type').map((key) => [key, synthetic[key]]))
    return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: action.type, payload })
  }
  switch (action.type) {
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
  throw new Error('Unsupported application action.')
}

export type { EngineWorkerTransport }
