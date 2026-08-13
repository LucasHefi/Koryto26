export type ServiceWorkerUpdateState =
  | ReadyUpdateState
  | UpdateAvailableState
  | ActivatedUpdateState
  | ErrorUpdateState

export type ReadyUpdateState = {
  readonly status: 'ready'
  readonly activeVersion: string
}

export type UpdateAvailableState = {
  readonly status: 'update-available'
  readonly activeVersion: string
  readonly waitingVersion: string
  readonly saveConfirmed: boolean
}

export type ActivatedUpdateState = {
  readonly status: 'activated'
  readonly activeVersion: string
}

export type ErrorUpdateState = {
  readonly status: 'error'
  readonly activeVersion: string
  readonly waitingVersion?: string
  readonly saveConfirmed: boolean
  readonly message: string
}

export interface ServiceWorkerUpdateMachine {
  readonly getState: () => ServiceWorkerUpdateState
  readonly updateAvailable: (version: string) => void
  readonly confirmSave: () => void
  readonly activate: () => void
  readonly fail: (message: string) => void
}

/**
 * Framework-agnostic coordinator for the app's service-worker update boundary.
 * It records intent and safety conditions; a browser adapter owns actual SW
 * registration, message passing, and activation.
 */
export function createServiceWorkerUpdateMachine(
  activeVersion: string,
): ServiceWorkerUpdateMachine {
  let state: ServiceWorkerUpdateState = Object.freeze({
    status: 'ready',
    activeVersion,
  })

  const setState = (next: ServiceWorkerUpdateState): void => {
    state = Object.freeze(next)
  }

  return {
    getState: () => state,
    updateAvailable: (version) => {
      if (state.status === 'activated') {
        setState({
          status: 'update-available',
          activeVersion: state.activeVersion,
          waitingVersion: version,
          saveConfirmed: false,
        })
        return
      }

      setState({
        status: 'update-available',
        activeVersion: state.activeVersion,
        waitingVersion: version,
        saveConfirmed: false,
      })
    },
    confirmSave: () => {
      if (state.status !== 'update-available') {
        return
      }
      setState({ ...state, saveConfirmed: true })
    },
    activate: () => {
      if (state.status !== 'update-available' || !state.saveConfirmed) {
        return
      }
      setState({
        status: 'activated',
        activeVersion: state.waitingVersion,
      })
    },
    fail: (message) => {
      const activeVersionForError = state.activeVersion
      const waitingVersion = state.status === 'update-available' ? state.waitingVersion : undefined
      const saveConfirmed = state.status === 'update-available' ? state.saveConfirmed : false
      setState({
        status: 'error',
        activeVersion: activeVersionForError,
        ...(waitingVersion === undefined ? {} : { waitingVersion }),
        saveConfirmed,
        message,
      })
    },
  }
}
