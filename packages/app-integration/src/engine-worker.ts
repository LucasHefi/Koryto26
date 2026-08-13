import { createEngineCommand, type EngineCommand, type EngineCommandRequest, type EngineCommandRequestInput, type JsonObject, type WorkerBridgeResponse } from '../../worker-bridge/src/protocol.ts'
import { applyCommand, createInitialState, createSnapshot, toViewModel, type CanonicalState, type EngineCommand as DomainCommand } from '../../engine-core/src/index.ts'
import type { EngineWorkerOptions, EngineWorkerTransport } from './ports.ts'
function asJsonObject(value: Record<string, unknown>): JsonObject { return value as JsonObject }
function commandToDomain(command: EngineCommand): DomainCommand {
  switch (command.type) {
    case 'advance': return { type: 'advance', unit: command.payload.unit as 'day' | 'month', amount: command.payload.amount as number }
    case 'adjust-treasury': return { type: 'adjust-treasury', delta: command.payload.delta as number }
    case 'set-paused': return { type: 'set-paused', paused: command.payload.paused as boolean }
    default: return { type: command.type } as never
  }
}
export function createEngineWorkerTransport(options: EngineWorkerOptions): EngineWorkerTransport {
  let state = createInitialState(options.seed, options.initialDate ?? '2025-01-01')
  const requests: EngineCommandRequest[] = []
  const listeners = new Set<(message: unknown) => void>()
  const respond = (request: EngineCommandRequest): void => {
    const result = applyCommand(state, commandToDomain(request.command))
    if (!result.accepted) {
      const response: WorkerBridgeResponse = { protocolVersion: 1, kind: 'ErrorEnvelope', requestId: request.requestId, sequence: request.sequence, error: { code: 'COMMAND_REJECTED', message: result.errors.join('; ') } }
      for (const listener of listeners) listener(response)
      return
    }
    state = result.state
    const response: WorkerBridgeResponse = { protocolVersion: 1, kind: 'ViewModelEnvelope', requestId: request.requestId, sequence: request.sequence, stateHash: createSnapshot(state).hash, viewModel: toViewModel(state) as unknown as JsonObject }
    for (const listener of listeners) listener(response)
  }
  return {
    postMessage(message) { requests.push(message); respond(message) },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    receivedRequests() { return requests.slice() },
  }
}
export function createCommandEnvelope(input: { readonly commandId: string; readonly idempotencyKey: string; readonly issuedAt: string; readonly expectedSequence: number; readonly type: string; readonly payload: Record<string, unknown> }): EngineCommand {
  return createEngineCommand({ commandId: input.commandId, idempotencyKey: input.idempotencyKey, issuedAt: input.issuedAt, expectedSequence: input.expectedSequence, type: input.type, payload: asJsonObject(input.payload) })
}
export function createInitialWorkerRequest(input: EngineCommandRequestInput): EngineCommandRequest { return { protocolVersion: 1, kind: 'EngineCommandRequest', ...input } }
export type { CanonicalState }
