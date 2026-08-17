import { applyCommand, createInitialState, createSnapshot, toViewModel, type CanonicalState, type EngineCommand as DomainCommand } from '../../../packages/engine-core/src/index.ts'
import { createErrorEnvelope, createViewModelEnvelope, parseWorkerBridgeRequest, type JsonObject, type WorkerBridgeResponse } from '../../../packages/worker-bridge/src/protocol.ts'
import { projectCanonicalState, type ProjectionSnapshot } from '../../../packages/app-integration/src/projection.ts'

export interface EngineWorkerHandler {
  readonly handle: (message: unknown) => WorkerBridgeResponse | undefined
}

function toDomain(type: string, payload: Record<string, unknown>): DomainCommand {
  if (type === 'advance') return { type: 'advance', unit: payload.unit as 'day' | 'month', amount: payload.amount as number }
  if (type === 'adjust-treasury') return { type: 'adjust-treasury', delta: payload.delta as number }
  if (type === 'set-paused') return { type: 'set-paused', paused: payload.paused as boolean }
  if (type === 'record-fiscal-period') return { type: 'record-fiscal-period', taxRevenue: payload.taxRevenue as number, spending: payload.spending as number, debtChange: payload.debtChange as number }
  return { type } as never
}

interface EngineWorkerInit {
  readonly kind: 'EngineWorkerInit'
  readonly seed: number
  readonly initialDate: string
}

function isEngineWorkerInit(message: unknown): EngineWorkerInit | undefined {
  try {
    if (typeof message !== 'object' || message === null || Array.isArray(message)) return undefined
    const record = message as Record<string, unknown>
    const prototype = Object.getPrototypeOf(record)
    if (prototype !== Object.prototype && prototype !== null) return undefined
    const keys = Reflect.ownKeys(record)
    if (keys.length !== 3 || keys.some((key) => typeof key !== 'string' || !['kind', 'seed', 'initialDate'].includes(key))) return undefined
    const descriptors = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(record, key)]))
    if ([...descriptors.values()].some((descriptor) => descriptor === undefined || !('value' in descriptor))) return undefined
    const kind = descriptors.get('kind')?.value
    const seed = descriptors.get('seed')?.value
    const initialDate = descriptors.get('initialDate')?.value
    if (kind !== 'EngineWorkerInit' || typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0 || typeof initialDate !== 'string') return undefined
    const date = new Date(`${initialDate}T00:00:00.000Z`)
    if (date.toISOString().slice(0, 10) !== initialDate) return undefined
    return { kind, seed, initialDate }
  } catch {
    return undefined
  }
}

export function createEngineWorkerHandler(seed: number, initialDate: string): EngineWorkerHandler {
  let state: CanonicalState = createInitialState(seed, initialDate)
  let lastSequence = 0
  let projection: ProjectionSnapshot | undefined
  const idempotencyKeys = new Set<string>()
  return {
    handle(message) {
      const parsed = parseWorkerBridgeRequest(message)
      if (parsed.ok === false) return undefined
      const request = parsed.value
      if (request.sequence !== lastSequence + 1 || request.command.expectedSequence !== lastSequence || idempotencyKeys.has(request.command.idempotencyKey)) {
        return createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'OUT_OF_ORDER', message: 'Request sequence or idempotency key was already consumed.' } })
      }
      const result = applyCommand(state, toDomain(request.command.type, request.command.payload))
      if (!result.accepted) {
        lastSequence = request.sequence
        idempotencyKeys.add(request.command.idempotencyKey)
        return createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'COMMAND_REJECTED', message: result.errors.join('; ') } })
      }
      state = result.state
      lastSequence = request.sequence
      idempotencyKeys.add(request.command.idempotencyKey)
      const snapshot = createSnapshot(state)
      projection = projectCanonicalState(state, request.sequence, snapshot.hash, projection, result.events[0])
      return createViewModelEnvelope({ requestId: request.requestId, sequence: request.sequence, stateHash: snapshot.hash, viewModel: Object.freeze({ ...toViewModel(state) }) as unknown as JsonObject, projection: projection as unknown as JsonObject })
    },
  }
}

export function createEngineWorkerBootstrap(seed: number, initialDate: string): EngineWorkerHandler {
  let active = createEngineWorkerHandler(seed, initialDate)
  return { handle(message) {
    const init = isEngineWorkerInit(message)
    if (init !== undefined) {
      active = createEngineWorkerHandler(init.seed, init.initialDate)
      return undefined
    }
    return active.handle(message)
  } }
}

const workerGlobal = globalThis as unknown as { onmessage?: (event: { readonly data: unknown }) => void; postMessage?: (message: unknown) => void; document?: unknown }
if (typeof workerGlobal.postMessage === 'function' && typeof workerGlobal.document === 'undefined') {
  const handler = createEngineWorkerBootstrap(260426, '2026-04-01')
  workerGlobal.onmessage = (event) => {
    const response = handler.handle(event.data)
    if (response !== undefined) workerGlobal.postMessage?.(response)
  }
}
