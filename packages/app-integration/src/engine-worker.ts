import { createEngineCommand, createErrorEnvelope, createViewModelEnvelope, parseWorkerBridgeRequest, type EngineCommand, type EngineCommandRequest, type EngineCommandRequestInput, type JsonObject, type WorkerBridgeResponse } from '../../worker-bridge/src/protocol.ts'
import { createMessagePortTransport } from '../../worker-bridge/src/transport.ts'
import { applyCommand, createInitialState, createSnapshot, toViewModel, type CanonicalState, type EngineCommand as DomainCommand } from '../../engine-core/src/index.ts'
import type { EngineWorkerOptions, EngineWorkerTransport } from './ports.ts'
import { projectCanonicalState } from './projection.ts'
function asJsonObject(value: Record<string, unknown>): JsonObject { return value as JsonObject }
function commandToDomain(command: EngineCommand): DomainCommand {
  switch (command.type) {
    case 'advance': return { type: 'advance', unit: command.payload.unit as 'day' | 'month', amount: command.payload.amount as number }
    case 'adjust-treasury': return { type: 'adjust-treasury', delta: command.payload.delta as number }
    case 'set-paused': return { type: 'set-paused', paused: command.payload.paused as boolean }
    case 'record-fiscal-period': return { type: 'record-fiscal-period', taxRevenue: command.payload.taxRevenue as number, spending: command.payload.spending as number, debtChange: command.payload.debtChange as number }
    default: return { type: command.type } as never
  }
}
export function createEngineWorkerTransport(options: EngineWorkerOptions): EngineWorkerTransport {
  if (options.worker !== undefined) {
    const transport = createMessagePortTransport(options.worker)
    options.worker.postMessage({ kind: 'EngineWorkerInit', seed: options.seed, initialDate: options.initialDate ?? '2025-01-01' })
    return { ...transport, receivedRequests: () => [] }
  }
  let state = createInitialState(options.seed, options.initialDate ?? '2025-01-01')
  const requests: EngineCommandRequest[] = []
  const listeners = new Set<(message: unknown) => void>()
  let lastSequence = 0
  const idempotencyKeys = new Set<string>()
  let projection = undefined as ReturnType<typeof projectCanonicalState> | undefined
  const respond = (request: EngineCommandRequest): void => {
    if (request.sequence !== lastSequence + 1 || request.command.expectedSequence !== lastSequence || idempotencyKeys.has(request.command.idempotencyKey)) {
      const response = createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'OUT_OF_ORDER', message: 'Request sequence or idempotency key was already consumed.' } })
      for (const listener of listeners) listener(response)
      return
    }
    const result = applyCommand(state, commandToDomain(request.command))
    if (!result.accepted) {
      lastSequence = request.sequence
      idempotencyKeys.add(request.command.idempotencyKey)
      const response: WorkerBridgeResponse = { protocolVersion: 1, kind: 'ErrorEnvelope', requestId: request.requestId, sequence: request.sequence, error: { code: 'COMMAND_REJECTED', message: result.errors.join('; ') } }
      for (const listener of listeners) listener(response)
      return
    }
    state = result.state
    lastSequence = request.sequence
    idempotencyKeys.add(request.command.idempotencyKey)
    const snapshot = createSnapshot(state)
    projection = projectCanonicalState(state, request.sequence, snapshot.hash, projection, result.events[0])
    const response: WorkerBridgeResponse = createViewModelEnvelope({ requestId: request.requestId, sequence: request.sequence, stateHash: snapshot.hash, viewModel: { ...toViewModel(state) } as unknown as JsonObject, projection: projection as unknown as JsonObject })
    for (const listener of listeners) listener(response)
  }
  return {
    postMessage(message) {
      const parsed = parseWorkerBridgeRequest(message)
      if (parsed.ok === false) return
      requests.push(parsed.value); respond(parsed.value)
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    receivedRequests() { return requests.slice() },
  }
}
export function createUnavailableWorkerTransport(): EngineWorkerTransport {
  const listeners = new Set<(message: unknown) => void>()
  const requests: EngineCommandRequest[] = []
  return { postMessage(message) { requests.push(message); for (const listener of listeners) listener(createErrorEnvelope({ requestId: message.requestId, sequence: message.sequence, error: { code: 'WORKER_UNAVAILABLE', message: 'A real Worker is unavailable; no in-process simulation was started.' } })) }, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) }, receivedRequests: () => requests.slice() }
}
export function createCommandEnvelope(input: { readonly commandId: string; readonly idempotencyKey: string; readonly issuedAt: string; readonly expectedSequence: number; readonly type: string; readonly payload: Record<string, unknown> }): EngineCommand {
  return createEngineCommand({ commandId: input.commandId, idempotencyKey: input.idempotencyKey, issuedAt: input.issuedAt, expectedSequence: input.expectedSequence, type: input.type, payload: asJsonObject(input.payload) })
}
export function createInitialWorkerRequest(input: EngineCommandRequestInput): EngineCommandRequest { return { protocolVersion: 1, kind: 'EngineCommandRequest', ...input } }
export type { CanonicalState }
