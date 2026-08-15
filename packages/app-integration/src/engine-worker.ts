import { createErrorEnvelope, parseWorkerBridgeRequest, type EngineCommand, type EngineCommandInput, type EngineCommandRequest, type EngineCommandRequestInput, type JsonObject, type WorkerBridgeResponse } from '../../worker-bridge/src/protocol.ts'
import { applyCommand, createInitialState, createSnapshot, toViewModel, type CanonicalState, type EngineCommand as DomainCommand } from '../../engine-core/src/index.ts'
import type { EngineWorkerOptions, EngineWorkerTransport } from './ports.ts'
function commandToDomain(command: EngineCommand): DomainCommand | undefined {
  switch (command.type) {
    case 'advance':
      return (command.payload.unit === 'day' || command.payload.unit === 'month')
        && typeof command.payload.amount === 'number'
        && Number.isSafeInteger(command.payload.amount)
        ? { type: 'advance', unit: command.payload.unit, amount: command.payload.amount }
        : undefined
    case 'adjust-treasury':
      return typeof command.payload.delta === 'number' && Number.isSafeInteger(command.payload.delta)
        ? { type: 'adjust-treasury', delta: command.payload.delta }
        : undefined
    case 'set-paused':
      return typeof command.payload.paused === 'boolean'
        ? { type: 'set-paused', paused: command.payload.paused }
        : undefined
    case 'open-agenda': return { type: 'open-agenda' }
    case 'open-negotiation': return { type: 'open-negotiation' }
    case 'make-offer':
      return typeof command.payload.offerId === 'string' && typeof command.payload.actorId === 'string' && typeof command.payload.subject === 'string' && typeof command.payload.expiresOn === 'string'
        ? { type: 'make-offer', offerId: command.payload.offerId, actorId: command.payload.actorId, subject: command.payload.subject, expiresOn: command.payload.expiresOn }
        : undefined
    case 'respond-to-offer':
      return typeof command.payload.offerId === 'string' ? { type: 'respond-to-offer', offerId: command.payload.offerId } : undefined
    default: return undefined
  }
}
export function createEngineWorkerTransport(options: EngineWorkerOptions): EngineWorkerTransport {
  let state = createInitialState(options.seed, options.initialDate ?? '2025-01-01')
  const requests: EngineCommandRequest[] = []
  const listeners = new Set<(message: unknown) => void>()
  // Ledger invariant: nextTransportSequence is the only admissible request
  // sequence, nextCommandExpectedSequence is the expectedSequence on that
  // request, and identity sets contain every accepted request (including
  // domain-rejected requests, which consume their transport sequence).
  let nextTransportSequence = 1
  let nextCommandExpectedSequence = 0
  const requestIds = new Set<string>()
  const commandIds = new Set<string>()
  const idempotencyKeys = new Set<string>()
  const emit = (response: WorkerBridgeResponse): void => {
    for (const listener of listeners) listener(response)
  }
  const respond = (request: EngineCommandRequest): void => {
    const domainCommand = commandToDomain(request.command)
    const result = domainCommand === undefined
      ? { accepted: false, state, errors: ['INVALID_COMMAND: unsupported or malformed command payload'] }
      : applyCommand(state, domainCommand)
    if (!result.accepted) {
      emit(createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'COMMAND_REJECTED', message: result.errors.join('; ') } }))
      return
    }
    state = result.state
    const response: WorkerBridgeResponse = { protocolVersion: 1, kind: 'ViewModelEnvelope', requestId: request.requestId, sequence: request.sequence, stateHash: createSnapshot(state).hash, viewModel: toViewModel(state) as unknown as JsonObject }
    emit(response)
  }
  return {
    postMessage(message) {
      const parsed = parseWorkerBridgeRequest(message)
      if (parsed.ok === false) {
        const candidate = typeof message === 'object' && message !== null ? message as unknown as Record<string, unknown> : {}
        const requestId = typeof candidate.requestId === 'string' && candidate.requestId.length > 0 ? candidate.requestId : 'invalid-request'
        const sequence = typeof candidate.sequence === 'number' && Number.isSafeInteger(candidate.sequence) && candidate.sequence > 0 ? candidate.sequence : 1
        emit(createErrorEnvelope({ requestId, sequence, error: { code: parsed.error.code, message: parsed.error.message } }))
        return
      }
      const request = parsed.value
      const duplicate = requestIds.has(request.requestId)
        || request.command.commandId !== '' && commandIds.has(request.command.commandId)
        || idempotencyKeys.has(request.command.idempotencyKey)
        || requests.some((candidate) => candidate.sequence === request.sequence)
      if (duplicate) {
        emit(createErrorEnvelope({
          requestId: request.requestId,
          sequence: request.sequence,
          error: { code: 'DUPLICATE_REQUEST', message: 'The worker already received this request identity.' },
        }))
        return
      }
      if (request.sequence !== nextTransportSequence) {
        emit(createErrorEnvelope({
          requestId: request.requestId,
          sequence: request.sequence,
          error: { code: 'OUT_OF_ORDER', message: `Expected transport sequence ${nextTransportSequence}, received ${request.sequence}.` },
        }))
        return
      }
      if (request.command.expectedSequence !== nextCommandExpectedSequence) {
        emit(createErrorEnvelope({
          requestId: request.requestId,
          sequence: request.sequence,
          error: { code: 'OUT_OF_ORDER', message: `Expected command expectedSequence ${nextCommandExpectedSequence}, received ${request.command.expectedSequence}.` },
        }))
        return
      }
      requestIds.add(request.requestId)
      commandIds.add(request.command.commandId)
      idempotencyKeys.add(request.command.idempotencyKey)
      requests.push(request)
      nextTransportSequence += 1
      nextCommandExpectedSequence += 1
      respond(request)
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    receivedRequests() { return requests.slice() },
  }
}
export function createCommandEnvelope(input: EngineCommandInput): EngineCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input } as EngineCommand
}
export function createInitialWorkerRequest(input: EngineCommandRequestInput): EngineCommandRequest { return { protocolVersion: 1, kind: 'EngineCommandRequest', ...input } }
export type { CanonicalState }
