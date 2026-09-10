import { createEngineWorkerHandler } from './engine-worker-handler.ts'
import { createEngineCommand, createErrorEnvelope, parseWorkerBridgeRequest, type EngineCommand, type EngineCommandRequest, type EngineCommandRequestInput, type JsonObject } from '../../worker-bridge/src/protocol.ts'
import { createMessagePortTransport } from '../../worker-bridge/src/transport.ts'
import type { CanonicalState } from '../../engine-core/src/index.ts'
import type { EngineWorkerOptions, EngineWorkerTransport } from './ports.ts'

function asJsonObject(value: Record<string, unknown>): JsonObject { return value as JsonObject }

export function createEngineWorkerTransport(options: EngineWorkerOptions): EngineWorkerTransport {
  if (options.worker !== undefined) {
    const transport = createMessagePortTransport(options.worker)
    options.worker.postMessage({ kind: 'EngineWorkerInit', seed: options.seed, initialDate: options.initialDate ?? '2025-01-01' })
    return { ...transport, receivedRequests: () => [] }
  }
  const handler = createEngineWorkerHandler(options.seed, options.initialDate ?? '2025-01-01')
  const requests: EngineCommandRequest[] = []
  const listeners = new Set<(message: unknown) => void>()
  return {
    postMessage(message) {
      const parsed = parseWorkerBridgeRequest(message)
      if (parsed.ok === false) return
      requests.push(parsed.value)
      const response = handler.handle(parsed.value)
      if (response !== undefined) for (const listener of listeners) listener(response)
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
