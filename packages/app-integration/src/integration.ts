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

    if (!isApplicationActionShape(action)) {
      const error = invalidAction('Invalid application action.')
      setError(error)
      return { ok: false, error, state: errorState(error) }
    }

    const validation = validateAction(action)
    if ('code' in validation) {
      setError(validation)
      return { ok: false, error: validation, state: errorState(validation) }
    }

    commandNumber += 1
    const commandId = `app-command-${commandNumber}`
    const issuedAt = options.issuedAt ?? DEFAULT_ISSUED_AT
    const expectedSequence = commandNumber - 1
    const command = toWorkerCommand(validation, commandId, issuedAt, expectedSequence)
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

function isApplicationActionShape(action: unknown): action is object {
  if (action === null || typeof action !== 'object' || Array.isArray(action)) return false
  try {
    const prototype = Object.getPrototypeOf(action)
    if (prototype !== Object.prototype && prototype !== null) return false
  } catch {
    return false
  }
  return typeof readOwnDataValue(action, 'type') === 'string'
}

function validateAction(action: object): AppAction | ApplicationError {
  const type = readOwnDataValue(action, 'type')
  if (typeof type !== 'string') return invalidAction('Invalid application action.')

  switch (type) {
    case 'open-agenda-requested':
      return hasExactOwnKeys(action, ['type'])
        ? { type: 'open-agenda-requested' }
        : invalidAction('Invalid open-agenda action.')
    case 'open-negotiation-requested':
      return hasExactOwnKeys(action, ['type'])
        ? { type: 'open-negotiation-requested' }
        : invalidAction('Invalid open-negotiation action.')
    case 'make-offer-requested': {
      const values = readExactOwnDataValues(action, ['type', 'offerId', 'actorId', 'subject', 'expiresOn'])
      if (values === undefined) return invalidAction('Invalid make-offer action.')
      return [values.offerId, values.actorId, values.subject, values.expiresOn].every(isNonEmptyString)
        ? {
          type: 'make-offer-requested',
          offerId: values.offerId as string,
          actorId: values.actorId as string,
          subject: values.subject as string,
          expiresOn: values.expiresOn as string,
        }
        : invalidAction('Offer fields must be non-empty.')
    }
    case 'respond-to-offer-requested': {
      const values = readExactOwnDataValues(action, ['type', 'offerId'])
      if (values === undefined) return invalidAction('Invalid respond-to-offer action.')
      return isNonEmptyString(values.offerId)
        ? { type: 'respond-to-offer-requested', offerId: values.offerId }
        : invalidAction('offerId must be non-empty.')
    }
    case 'propose-legislation-requested': {
      const values = readExactOwnDataValues(action, ['type', 'proposalId', 'title', 'kind', 'institution', 'resources', 'implementationLagDays'])
      if (values === undefined) return invalidAction('Invalid propose-legislation action.')
      const { proposalId, title, kind, institution, resources, implementationLagDays } = values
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
        ? {
          type: 'propose-legislation-requested',
          proposalId,
          title,
          kind,
          institution,
          resources,
          implementationLagDays,
        } as AppAction
        : invalidAction('Legislation proposal fields are malformed.')
    }
    case 'advance-requested': {
      const values = readExactOwnDataValues(action, ['type', 'unit', 'amount'])
      if (values === undefined) return invalidAction('Invalid advance action.')
      const { unit, amount } = values
      if (unit !== 'day' && unit !== 'month') {
        return invalidAction('Advance unit must be day or month.')
      }
      if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) {
        return invalidAction('Advance amount must be a positive safe integer.')
      }
      return { type: 'advance-requested', unit, amount }
    }
    case 'treasury-adjustment-requested': {
      const values = readExactOwnDataValues(action, ['type', 'delta'])
      if (values === undefined) return invalidAction('Invalid treasury-adjustment action.')
      const { delta } = values
      return typeof delta === 'number' && Number.isSafeInteger(delta)
        ? { type: 'treasury-adjustment-requested', delta }
        : invalidAction('Treasury delta must be a safe integer.')
    }
    case 'pause-requested': {
      const values = readExactOwnDataValues(action, ['type', 'paused'])
      if (values === undefined) return invalidAction('Invalid pause action.')
      return typeof values.paused === 'boolean'
        ? { type: 'pause-requested', paused: values.paused }
        : invalidAction('Paused must be boolean.')
    }
    case 'open-media-requested':
    case 'start-election-requested':
    case 'resolve-election-requested':
      return hasExactOwnKeys(action, ['type']) ? { type } as AppAction : invalidAction('Invalid empty media/election action.')
    case 'publish-media-requested': {
      const values = readExactOwnDataValues(action, ['type', 'mediaId', 'headline', 'sourceLabel'])
      if (values === undefined) return invalidAction('Invalid media publication action.')
      return [values.mediaId, values.headline, values.sourceLabel].every(isNonEmptyString)
        ? {
          type: 'publish-media-requested',
          mediaId: values.mediaId as string,
          headline: values.headline as string,
          sourceLabel: values.sourceLabel as string,
        }
        : invalidAction('Media publication fields must be non-empty.')
    }
    case 'campaign-action-requested': {
      const values = readExactOwnDataValues(action, ['type', 'actionId', 'kind', 'cost', 'influence'])
      if (values === undefined) return invalidAction('Invalid campaign action.')
      const { actionId, kind, cost, influence } = values
      return isNonEmptyString(actionId)
        && typeof kind === 'string' && ['rally', 'canvass', 'media', 'policy', 'debate', 'fundraiser'].includes(kind)
        && typeof cost === 'number' && Number.isSafeInteger(cost) && cost >= 0
        && typeof influence === 'number' && Number.isSafeInteger(influence) && influence >= 0
        ? { type: 'campaign-action-requested', actionId, kind, cost, influence } as AppAction
        : invalidAction('Campaign action fields are malformed.')
    }
    case 'record-poll-requested': {
      const values = readExactOwnDataValues(action, ['type', 'pollId', 'subjectId', 'share', 'marginOfError', 'sampleSize', 'sourceLabel'])
      if (values === undefined) return invalidAction('Invalid poll action.')
      const { pollId, subjectId, share, marginOfError, sampleSize, sourceLabel } = values
      return isNonEmptyString(pollId)
        && isNonEmptyString(subjectId)
        && isNonEmptyString(sourceLabel)
        && typeof share === 'number' && Number.isFinite(share) && share >= 0 && share <= 100
        && typeof marginOfError === 'number' && Number.isFinite(marginOfError) && marginOfError >= 0
        && typeof sampleSize === 'number' && Number.isSafeInteger(sampleSize) && sampleSize > 0
        ? { type: 'record-poll-requested', pollId, subjectId, share, marginOfError, sampleSize, sourceLabel } as AppAction
        : invalidAction('Poll fields are malformed.')
    }
    default:
      return invalidAction('Unsupported application action.')
  }
}

function invalidAction(message: string): ApplicationError {
  return { code: 'INVALID_COMMAND', message }
}

function hasExactOwnKeys(value: object, expectedKeys: readonly string[]): boolean {
  try {
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return false
    if (prototype === Object.prototype && hasEnumerableOwnKeys(prototype)) return false
    const ownKeys = Reflect.ownKeys(value)
    if (ownKeys.length !== expectedKeys.length || !expectedKeys.every((key) => ownKeys.includes(key))) return false
    return expectedKeys.every((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      return isDataDescriptor(descriptor) && canReadOwnDataProperty(value, key)
    })
  } catch {
    return false
  }
}

function readExactOwnDataValues(value: object, expectedKeys: readonly string[]): Record<string, unknown> | undefined {
  if (!hasExactOwnKeys(value, expectedKeys)) return undefined
  try {
    const values = Object.create(null) as Record<string, unknown>
    for (const key of expectedKeys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (!isDataDescriptor(descriptor)) return undefined
      values[key] = descriptor.value
    }
    return values
  } catch {
    return undefined
  }
}

function hasEnumerableOwnKeys(value: object): boolean {
  const ownKeys = Reflect.ownKeys(value)
  return ownKeys.some((key) => Object.getOwnPropertyDescriptor(value, key)?.enumerable === true)
}

function isDataDescriptor(descriptor: PropertyDescriptor | undefined): descriptor is PropertyDescriptor & { readonly value: unknown } {
  return descriptor !== undefined && Reflect.ownKeys(descriptor).includes('value')
}

function canReadOwnDataProperty(value: object, key: string): boolean {
  try {
    Reflect.get(value, key)
    return true
  } catch {
    return false
  }
}

function readOwnDataValue(value: object, key: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    return isDataDescriptor(descriptor)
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
    case 'open-media-requested':
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'open-media', payload: {} })
    case 'publish-media-requested':
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'publish-media', payload: { mediaId: action.mediaId, headline: action.headline, sourceLabel: action.sourceLabel } })
    case 'campaign-action-requested':
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'campaign-action', payload: { actionId: action.actionId, kind: action.kind, cost: action.cost, influence: action.influence } })
    case 'record-poll-requested':
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'publish-poll', payload: { pollId: action.pollId, subjectId: action.subjectId, share: action.share, marginOfError: action.marginOfError, sampleSize: action.sampleSize, sourceLabel: action.sourceLabel } })
    case 'start-election-requested':
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'start-election', payload: {} })
    case 'resolve-election-requested':
      return createCommandEnvelope({ commandId, idempotencyKey: commandId, issuedAt, expectedSequence, type: 'resolve-election', payload: {} })
  }
}

export type { EngineWorkerTransport }
