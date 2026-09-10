import assert from 'node:assert/strict'
import test from 'node:test'
import { createInitialGameState } from './game-model.ts'
import { BROWSER_SAVE_KEY, createSaveForUpdate } from './pwa-save.ts'
import { createPwaUpdateController } from './pwa-update.ts'

class FakeWorker extends EventTarget {
  public readonly scriptURL = 'https://example.test/sw-v2.js'
  public state: ServiceWorkerState = 'installed'
  public readonly messages: unknown[] = []

  public postMessage(message: unknown): void {
    this.messages.push(message)
  }
}

class FakeRegistration extends EventTarget {
  public waiting: ServiceWorker | null = null
  public installing: ServiceWorker | null = null
  public active: ServiceWorker | null = null
}

class FakeServiceWorkerContainer extends EventTarget {}

function registrationWithWaiting(worker: FakeWorker): {
  readonly registration: ServiceWorkerRegistration
  readonly container: ServiceWorkerContainer
  readonly worker: FakeWorker
} {
  const registration = new FakeRegistration()
  registration.waiting = worker as unknown as ServiceWorker
  return {
    registration: registration as unknown as ServiceWorkerRegistration,
    container: new FakeServiceWorkerContainer() as unknown as ServiceWorkerContainer,
    worker,
  }
}

test('waiting worker stays inactive until a real save promise resolves', async () => {
  const worker = new FakeWorker()
  const { registration, container } = registrationWithWaiting(worker)
  let resolveSave: (() => void) | undefined
  const save = new Promise<void>((resolve) => {
    resolveSave = resolve
  })
  const controller = createPwaUpdateController(registration, {
    serviceWorker: container,
    saveForUpdate: () => save,
  })

  assert.equal(controller.getState().status, 'available')
  const activation = controller.confirmAndActivate()
  assert.equal(controller.getState().status, 'saving')
  assert.deepEqual(worker.messages, [])

  resolveSave!()
  assert.equal(await activation, true)
  assert.deepEqual(worker.messages, [{ type: 'activate-after-save' }])
  assert.equal(controller.getState().status, 'activating')
})

test('failed save keeps the waiting worker inactive and exposes an error', async () => {
  const worker = new FakeWorker()
  const { registration, container } = registrationWithWaiting(worker)
  const controller = createPwaUpdateController(registration, {
    serviceWorker: container,
    saveForUpdate: async () => {
      throw new Error('save commit failed')
    },
  })

  assert.equal(await controller.confirmAndActivate(), false)
  assert.deepEqual(worker.messages, [])
  const state = controller.getState()
  assert.equal(state.status, 'error')
  if (state.status === 'error') assert.equal(state.message, 'save commit failed')
})

test('browser save adapter commits and validates a complete save envelope by read-back', async () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  }
  await createSaveForUpdate(() => createInitialGameState(), storage)()
  const serialized = values.get(BROWSER_SAVE_KEY)
  assert.notEqual(serialized, undefined)
  const envelope = JSON.parse(serialized!) as { readonly kind: string; readonly checksum: unknown }
  assert.equal(envelope.kind, 'SaveEnvelope')
  assert.equal(typeof envelope.checksum, 'string')
})

test('save for update rejects without an explicit storage or runtime adapter', async () => {
  let touched = false
  const implicitStorage = {
    getItem: () => {
      touched = true
      return null
    },
    setItem: () => {
      touched = true
    },
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: implicitStorage },
  })

  try {
    await assert.rejects(
      createSaveForUpdate(() => createInitialGameState())(),
      /explicit storage or runtime adapter/i,
    )
    assert.equal(touched, false)
  } finally {
    delete (globalThis as { window?: unknown }).window
  }
})
