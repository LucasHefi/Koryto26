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

  const dispatchAction = async (action: AppAction): Promise<ApplicationDispatchResult> => {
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

    commandNumber += 1
    const commandId = `app-command-${commandNumber}`
    const issuedAt = options.issuedAt ?? DEFAULT_ISSUED_AT
    const expectedSequence = commandNumber - 1
    let command: EngineCommand
    try {
      command = toWorkerCommand(validatedAction, commandId, issuedAt, expectedSequence)
    } catch {
      const error: ApplicationError = { code: 'INVALID_COMMAND', message: 'Unsupported application action.', commandId }
      setError(error)
      return { ok: false, error, state: errorState(error, state) }
    }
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
        code: cause instanceof ApplicationBoundaryError || (cause instanceof WorkerBridgeProtocolError && cause.code !== 'REMOTE_ERROR') ? 'BRIDGE_PROTOCOL' : 'REMOTE_ERROR',
        message: cause instanceof Error ? cause.message : 'Worker command failed.',
        ...(cause instanceof Error && 'requestId' in cause && typeof cause.requestId === 'string' ? { requestId: cause.requestId } : {}),
        commandId,
      }
       const authoritative = cause instanceof WorkerBridgeProtocolError ? cause.sequence : undefined
       setError(error, authoritative)
       return { ok: false, error, state: errorState(error, state, authoritative) }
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

function readyResult(response: AppViewResponse) {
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
    if (projection.sequence !== response.sequence || projection.stateHash !== response.stateHash) {
      throw new ApplicationBoundaryError('Worker response projection does not match its envelope.')
    }
    if (viewModel.date !== projection.date || viewModel.dayIndex !== projection.dayIndex) {
      throw new ApplicationBoundaryError('Worker response view model date does not match its projection.')
    }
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

function validateAction(action: AppAction): AppAction | ApplicationError {
  if (action === null || typeof action !== 'object' || Array.isArray(action)) return { code: 'INVALID_COMMAND', message: 'Unsupported application action.' }
  const record = action as unknown as Record<string, unknown>
  try {
    const prototype = Object.getPrototypeOf(record)
    if (prototype !== Object.prototype && prototype !== null) return { code: 'INVALID_COMMAND', message: 'Unsupported application action shape.' }
     const keys = Reflect.ownKeys(record)
    const own = (key: string): unknown => {
      const descriptor = Object.getOwnPropertyDescriptor(record, key)
      return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined
    }
    const type = own('type')
    const syntheticTypes = ['synthetic-open-agenda', 'synthetic-open-negotiation', 'synthetic-make-offer', 'synthetic-respond-offer', 'synthetic-propose-legislation', 'synthetic-approve-legislation', 'synthetic-advance-time', 'synthetic-implement', 'synthetic-publish-media', 'synthetic-publish-poll', 'synthetic-start-election', 'synthetic-resolve-election']
    if (typeof type !== 'string' || (!['advance-requested', 'treasury-adjustment-requested', 'pause-requested'].includes(type) && !syntheticTypes.includes(type))) return { code: 'INVALID_COMMAND', message: 'Unsupported application action.' }
    const syntheticAllowed: Record<string, readonly string[]> = {
      'synthetic-open-agenda': ['type'], 'synthetic-open-negotiation': ['type'], 'synthetic-make-offer': ['type', 'offerId', 'actorId', 'subject'], 'synthetic-respond-offer': ['type', 'outcome'], 'synthetic-propose-legislation': ['type', 'proposalId', 'title'], 'synthetic-approve-legislation': ['type'], 'synthetic-advance-time': ['type', 'days'], 'synthetic-implement': ['type'], 'synthetic-publish-media': ['type', 'mediaId', 'headline'], 'synthetic-publish-poll': ['type', 'pollId', 'subjectId', 'share', 'marginOfError'], 'synthetic-start-election': ['type'], 'synthetic-resolve-election': ['type', 'votes'],
    }
    let allowed = syntheticTypes.includes(type) ? syntheticAllowed[type]! : type === 'advance-requested' ? ['type', 'unit', 'amount'] : type === 'treasury-adjustment-requested' ? ['type', 'delta'] : ['type', 'paused']
    if (type === 'synthetic-respond-offer' && Object.prototype.hasOwnProperty.call(record, 'reason')) allowed = [...allowed, 'reason']
    if (keys.length !== allowed.length || keys.some((key) => typeof key !== 'string' || !allowed.includes(key))) return { code: 'INVALID_COMMAND', message: 'Unsupported application action shape.' }
    if (allowed.some((key) => { const descriptor = Object.getOwnPropertyDescriptor(record, key); return descriptor === undefined || !('value' in descriptor) })) return { code: 'INVALID_COMMAND', message: 'Application action fields must be own data properties.' }
    if (syntheticTypes.includes(type)) {
      const value = (key: string) => own(key)
      const nonEmpty = (key: string) => typeof value(key) === 'string' && (value(key) as string).length > 0
      if (type === 'synthetic-make-offer' && !['offerId', 'actorId', 'subject'].every(nonEmpty)) return { code: 'INVALID_COMMAND', message: 'Synthetic offer fields must be non-empty.' }
      if (type === 'synthetic-propose-legislation' && !['proposalId', 'title'].every(nonEmpty)) return { code: 'INVALID_COMMAND', message: 'Synthetic legislation fields must be non-empty.' }
      if (type === 'synthetic-publish-media' && !['mediaId', 'headline'].every(nonEmpty)) return { code: 'INVALID_COMMAND', message: 'Synthetic media fields must be non-empty.' }
      if (type === 'synthetic-publish-poll' && (!nonEmpty('pollId') || !nonEmpty('subjectId') || typeof value('share') !== 'number' || !Number.isFinite(value('share')) || (value('share') as number) < 0 || (value('share') as number) > 100 || typeof value('marginOfError') !== 'number' || !Number.isFinite(value('marginOfError')) || (value('marginOfError') as number) < 0)) return { code: 'INVALID_COMMAND', message: 'Synthetic poll fields are invalid.' }
      if (type === 'synthetic-advance-time' && (!Number.isSafeInteger(value('days')) || (value('days') as number) <= 0)) return { code: 'INVALID_COMMAND', message: 'Synthetic advance days must be positive.' }
      if (type === 'synthetic-respond-offer' && (!['accepted', 'rejected', 'countered', 'deferred'].includes(value('outcome') as string) || (value('outcome') !== 'accepted' && (typeof value('reason') !== 'string' || (value('reason') as string).trim() === '')))) return { code: 'INVALID_COMMAND', message: 'Synthetic response outcome is invalid.' }
      if (type === 'synthetic-resolve-election') {
        const votes = value('votes')
        if (!Array.isArray(votes) || Object.getPrototypeOf(votes) !== Array.prototype || votes.length !== 3 || Reflect.ownKeys(votes).length !== 4 || [0, 1, 2].some((index) => { const descriptor = Object.getOwnPropertyDescriptor(votes, String(index)); return descriptor === undefined || !('value' in descriptor) || !Number.isSafeInteger(descriptor.value) || (descriptor.value as number) < 0 }) || (votes as number[]).reduce((sum, vote) => sum + vote, 0) !== 100) return { code: 'INVALID_COMMAND', message: 'Synthetic election votes must conserve 100 declared votes.' }
      }
      try { (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(record) } catch { return { code: 'INVALID_COMMAND', message: 'Unsupported application action shape.' } }
      const sanitized: Record<string, unknown> = {}
      for (const key of allowed) sanitized[key] = own(key)
      if (type === 'synthetic-resolve-election') sanitized.votes = [...(sanitized.votes as readonly number[])]
      return Object.freeze(sanitized) as unknown as AppAction
    }
    if (type === 'advance-requested') {
      const unit = own('unit')
      const amount = own('amount')
      if (unit !== 'day' && unit !== 'month') return { code: 'INVALID_COMMAND', message: 'Advance unit must be day or month.' }
      if (!Number.isSafeInteger(amount) || (amount as number) <= 0) {
        return { code: 'INVALID_COMMAND', message: 'Advance amount must be a positive safe integer.' }
      }
      try { (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(record) } catch { return { code: 'INVALID_COMMAND', message: 'Unsupported application action shape.' } }
      return Object.freeze({ type: type as 'advance-requested', unit, amount: amount as number })
    }
    if (type === 'treasury-adjustment-requested') {
      const delta = own('delta')
      if (!Number.isSafeInteger(delta)) {
        return { code: 'INVALID_COMMAND', message: 'Treasury delta must be a safe integer.' }
      }
      try { (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(record) } catch { return { code: 'INVALID_COMMAND', message: 'Unsupported application action shape.' } }
      return Object.freeze({ type: type as 'treasury-adjustment-requested', delta: delta as number })
    }
    const paused = own('paused')
    if (typeof paused !== 'boolean') {
      return { code: 'INVALID_COMMAND', message: 'Paused must be boolean.' }
    }
    try { (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(record) } catch { return { code: 'INVALID_COMMAND', message: 'Unsupported application action shape.' } }
    return Object.freeze({ type: type as 'pause-requested', paused })
  } catch {
    return { code: 'INVALID_COMMAND', message: 'Unsupported application action shape.' }
  }
}

function toWorkerCommand(
  action: AppAction,
  commandId: string,
  issuedAt: string,
  expectedSequence: number,
): EngineCommand {
  if (action.type.startsWith('synthetic-')) {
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
