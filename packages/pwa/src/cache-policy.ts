export type CacheStoragePolicy = {
  readonly storage: 'cache-storage' | 'durable-save-storage' | 'none'
  readonly cacheable: boolean
  readonly prefetch: 'install' | 'on-demand' | 'never'
  readonly strategy: 'cache-first' | 'network-first' | 'none'
  readonly immutable: boolean
  readonly resourceKind: 'app-shell' | 'scenario' | 'save-data'
}

/** Version changes intentionally require an explicit shell contract update. */
export const APP_SHELL_CACHE_NAME = 'koryto26-app-shell-v1'

/** Static shell files only; this policy must not be broadened by a SW adapter. */
export const APP_SHELL_CACHE_POLICY: Readonly<CacheStoragePolicy> = Object.freeze({
  storage: 'cache-storage',
  cacheable: true,
  prefetch: 'install',
  strategy: 'cache-first',
  immutable: true,
  resourceKind: 'app-shell',
})

/** Scenario payloads opt in explicitly and never become part of install precache. */
export const ON_DEMAND_SCENARIO_CACHE_POLICY: Readonly<CacheStoragePolicy> = Object.freeze({
  storage: 'cache-storage',
  cacheable: true,
  prefetch: 'on-demand',
  strategy: 'network-first',
  immutable: false,
  resourceKind: 'scenario',
})

/** Save data belongs to durable application storage, never Cache Storage. */
export const SAVE_DATA_CACHE_POLICY: Readonly<CacheStoragePolicy> = Object.freeze({
  storage: 'durable-save-storage',
  cacheable: false,
  prefetch: 'never',
  strategy: 'none',
  immutable: false,
  resourceKind: 'save-data',
})

export type CacheResource =
  | { readonly kind: 'app-shell'; readonly url: string }
  | { readonly kind: 'scenario'; readonly url: string }
  | { readonly kind: 'save-data'; readonly saveId: string }

export type CacheRequestPhase = 'install' | 'on-demand'

export type OfflineCacheDecision = {
  readonly cache: boolean
  readonly policy: Readonly<CacheStoragePolicy>
  readonly storage: CacheStoragePolicy['storage']
  readonly reason:
    | 'app-shell-is-install-prefetched'
    | 'scenario-cache-is-on-demand'
    | 'scenario-cache-requested-on-demand'
    | 'save-data-never-enters-cache-storage'
}

export function getOfflineCacheDecision(
  resource: CacheResource,
  phase: CacheRequestPhase,
): OfflineCacheDecision {
  if (resource.kind === 'app-shell') {
    return {
      cache: phase === 'install',
      policy: APP_SHELL_CACHE_POLICY,
      storage: APP_SHELL_CACHE_POLICY.storage,
      reason: 'app-shell-is-install-prefetched',
    }
  }

  if (resource.kind === 'scenario') {
    const onDemand = phase === 'on-demand'
    return {
      cache: onDemand,
      policy: ON_DEMAND_SCENARIO_CACHE_POLICY,
      storage: ON_DEMAND_SCENARIO_CACHE_POLICY.storage,
      reason: onDemand ? 'scenario-cache-requested-on-demand' : 'scenario-cache-is-on-demand',
    }
  }

  return {
    cache: false,
    policy: SAVE_DATA_CACHE_POLICY,
    storage: SAVE_DATA_CACHE_POLICY.storage,
    reason: 'save-data-never-enters-cache-storage',
  }
}
