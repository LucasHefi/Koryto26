export type PwaUpdateState =
  | { readonly status: 'ready' }
  | { readonly status: 'available'; readonly waitingVersion: string }
  | { readonly status: 'saving'; readonly waitingVersion: string }
  | { readonly status: 'activating'; readonly waitingVersion: string }
  | { readonly status: 'activated'; readonly activeVersion: string }
  | { readonly status: 'error'; readonly message: string }

export interface PwaUpdateController {
  readonly getState: () => PwaUpdateState
  readonly subscribe: (listener: (state: PwaUpdateState) => void) => () => void
  readonly confirmAndActivate: () => Promise<boolean>
  readonly dispose: () => void
}

export interface PwaUpdateControllerOptions {
  readonly serviceWorker: ServiceWorkerContainer
  readonly saveForUpdate: () => Promise<void>
}

function waitingVersion(worker: ServiceWorker): string {
  return worker.scriptURL
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Uložení před aktualizací se nepodařilo.'
}

export function createPwaUpdateController(
  registration: ServiceWorkerRegistration,
  options: PwaUpdateControllerOptions,
): PwaUpdateController {
  const listeners = new Set<(state: PwaUpdateState) => void>()
  let state: PwaUpdateState = registration.waiting === null
    ? { status: 'ready' }
    : { status: 'available', waitingVersion: waitingVersion(registration.waiting) }

  const publish = (next: PwaUpdateState): void => {
    state = next
    listeners.forEach((listener) => listener(state))
  }

  const onControllerChange = (): void => {
    const active = registration.active
    publish(active === null
      ? { status: 'activated', activeVersion: 'unknown' }
      : { status: 'activated', activeVersion: active.scriptURL })
  }
  options.serviceWorker.addEventListener('controllerchange', onControllerChange)

  const onUpdateFound = (): void => {
    const installing = registration.installing
    if (installing === null) return
    const onStateChange = (): void => {
      if (installing.state === 'installed' && registration.waiting !== null) {
        publish({ status: 'available', waitingVersion: waitingVersion(registration.waiting) })
      }
    }
    installing.addEventListener('statechange', onStateChange)
    if (installing.state === 'installed') onStateChange()
  }
  registration.addEventListener('updatefound', onUpdateFound)

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      listener(state)
      return () => listeners.delete(listener)
    },
    confirmAndActivate: async () => {
      if (state.status !== 'available') return false
      const waiting = registration.waiting
      if (waiting === null) {
        publish({ status: 'error', message: 'Čekající aktualizace už není dostupná.' })
        return false
      }
      const version = state.waitingVersion
      publish({ status: 'saving', waitingVersion: version })
      try {
        await options.saveForUpdate()
        waiting.postMessage({ type: 'activate-after-save' })
        publish({ status: 'activating', waitingVersion: version })
        return true
      } catch (error) {
        publish({ status: 'error', message: errorMessage(error) })
        return false
      }
    },
    dispose: () => {
      options.serviceWorker.removeEventListener('controllerchange', onControllerChange)
      registration.removeEventListener('updatefound', onUpdateFound)
      listeners.clear()
    },
  }
}

export async function registerPwaServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) {
    console.warn('Koryto26 PWA: Service Worker API is unavailable; offline shell remains inactive.')
    return null
  }

  try {
    return await navigator.serviceWorker.register('./sw.js', { scope: './' })
  } catch (error) {
    console.error('Koryto26 PWA: service worker registration failed.', error)
    return null
  }
}
