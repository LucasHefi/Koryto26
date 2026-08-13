import type { CacheResource, OfflineCacheDecision, CacheRequestPhase } from './cache-policy.ts'
import { getOfflineCacheDecision } from './cache-policy.ts'

export type OfflineShellBoundary = {
  readonly decideCache: (
    resource: CacheResource,
    phase: CacheRequestPhase,
  ) => OfflineCacheDecision
}

/**
 * The boundary an app-specific service-worker adapter consumes. No Cache API,
 * DOM, network, or service-worker globals are used in this package.
 */
export function createOfflineShellBoundary(): OfflineShellBoundary {
  return Object.freeze({
    decideCache: getOfflineCacheDecision,
  })
}
