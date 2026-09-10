import { createEngineWorkerHandler, type EngineWorkerHandler } from '../../../packages/app-integration/src/engine-worker-handler.ts'

// Keep existing browser imports compatible while sharing one canonical implementation.
export { createEngineWorkerHandler, type EngineWorkerHandler } from '../../../packages/app-integration/src/engine-worker-handler.ts'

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
  const handler = createEngineWorkerBootstrap(260426, '1993-02-02')
  workerGlobal.onmessage = (event) => {
    const response = handler.handle(event.data)
    if (response !== undefined) workerGlobal.postMessage?.(response)
  }
}
