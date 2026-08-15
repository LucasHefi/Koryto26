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

    const validationError = !isApplicationActionShape(action)
      ? { code: 'INVALID_COMMAND' as const, message: 'Invalid application action.' }
      : validateAction(action)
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

function cloneAndFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return Object.freeze(value.map((item) => cloneAndFreeze(item))) as T
  const clone = Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, cloneAndFreeze(nested)]))
  return Object.freeze(clone) as T
}

function readyResult(response: AppViewResponse) {
  const viewModel = cloneAndFreeze(response.viewModel)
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

function isApplicationActionShape(action: unknown): action is AppAction {
  if (action === null || typeof action !== 'object' || Array.isArray(action)) return false
  try {
    const prototype = Object.getPrototypeOf(action)
    if (prototype !== Object.prototype && prototype !== null) return false
  } catch {
    return false
  }
  return typeof readOwnDataValue(action, 'type') === 'string'
}

function validateAction(action: AppAction): ApplicationError | undefined {
  switch (action.type) {
    case 'open-agenda-requested':
      return hasExactOwnKeys(action, ['type']) ? undefined : invalidAction('Invalid open-agenda action.')
    case 'open-negotiation-requested':
      return hasExactOwnKeys(action, ['type']) ? undefined : invalidAction('Invalid open-negotiation action.')
    case 'make-offer-requested':
      if (!hasExactOwnKeys(action, ['type', 'offerId', 'actorId', 'subject', 'expiresOn'])) {
        return invalidAction('Invalid make-offer action.')
      }
      return [
        readOwnDataValue(action, 'offerId'),
        readOwnDataValue(action, 'actorId'),
        readOwnDataValue(action, 'subject'),
        readOwnDataValue(action, 'expiresOn'),
      ].every(isNonEmptyString)
        ? undefined
        : invalidAction('Offer fields must be non-empty.')
    case 'respond-to-offer-requested':
      if (!hasExactOwnKeys(action, ['type', 'offerId'])) return invalidAction('Invalid respond-to-offer action.')
      return isNonEmptyString(readOwnDataValue(action, 'offerId'))
        ? undefined
        : invalidAction('offerId must be non-empty.')
    case 'propose-legislation-requested': {
      if (!hasExactOwnKeys(action, ['type', 'proposalId', 'title', 'kind', 'institution', 'resources', 'implementationLagDays'])) return invalidAction('Invalid propose-legislation action.')
      const proposalId = readOwnDataValue(action, 'proposalId')
      const title = readOwnDataValue(action, 'title')
      const kind = readOwnDataValue(action, 'kind')
      const institution = readOwnDataValue(action, 'institution')
      const resources = readOwnDataValue(action, 'resources')
      const implementationLagDays = readOwnDataValue(action, 'implementationLagDays')
      return isNonEmptyString(proposalId)
        && isNonEmptyString(title)
        && (kind === 'ordinary' || kind === 'budget')
        && isNonEmptyString(institution)
        && typeof resources === 'number'
        && Number.isSafeInteger(resources)
        && resources >= 0
        && typeof implementationLagDays === 'number'
        && Number.isSafeInteger(implementationLagDays)
        && implementationLagDays > 0
        ? undefined
        : invalidAction('Legislation proposal fields are malformed.')
    }
    case 'advance-requested': {
      if (!hasExactOwnKeys(action, ['type', 'unit', 'amount'])) return invalidAction('Invalid advance action.')
      const unit = readOwnDataValue(action, 'unit')
      const amount = readOwnDataValue(action, 'amount')
      if (unit !== 'day' && unit !== 'month') {
        return invalidAction('Advance unit must be day or month.')
      }
      if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) {
        return invalidAction('Advance amount must be a positive safe integer.')
      }
      return undefined
    }
    case 'treasury-adjustment-requested': {
      if (!hasExactOwnKeys(action, ['type', 'delta'])) return invalidAction('Invalid treasury-adjustment action.')
      const delta = readOwnDataValue(action, 'delta')
      return typeof delta === 'number' && Number.isSafeInteger(delta)
        ? undefined
        : invalidAction('Treasury delta must be a safe integer.')
    }
    case 'pause-requested':
      if (!hasExactOwnKeys(action, ['type', 'paused'])) return invalidAction('Invalid pause action.')
      return typeof readOwnDataValue(action, 'paused') === 'boolean'
        ? undefined
        : invalidAction('Paused must be boolean.')
    default:
      return invalidAction('Unsupported application action.')
  }
}

function invalidAction(message: string): ApplicationError {
  return { code: 'INVALID_COMMAND', message }
}

function hasExactOwnKeys(value: object, expectedKeys: readonly string[]): boolean {
  try {
    const ownKeys = Reflect.ownKeys(value)
    return ownKeys.length === expectedKeys.length && expectedKeys.every((key) => ownKeys.includes(key))
  } catch {
    return false
  }
}

function readOwnDataValue(value: object, key: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    return descriptor !== undefined && Object.prototype.hasOwnProperty.call(descriptor, 'value')
      ? descriptor.value
      : undefined
  } catch {
    return undefined
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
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
