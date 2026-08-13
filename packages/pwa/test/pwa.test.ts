import assert from 'node:assert/strict'
import test from 'node:test'

import {
  APP_SHELL_CACHE_POLICY,
  APP_SHELL_CACHE_NAME,
  ON_DEMAND_SCENARIO_CACHE_POLICY,
  SAVE_DATA_CACHE_POLICY,
  createPwaManifest,
  createOfflineShellBoundary,
  getOfflineCacheDecision,
  createServiceWorkerUpdateMachine,
  type PwaManifest,
} from '../src/index.ts'

const manifest: PwaManifest = {
  id: 'com.koryto26.game',
  name: 'Koryto 26',
  shortName: 'Koryto',
  startUrl: '/',
  display: 'standalone',
  themeColor: '#17202a',
  icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }],
}

test('typed PWA manifest preserves the app shell metadata contract', () => {
  assert.deepEqual(createPwaManifest(manifest), manifest)
})

test('app-shell cache policy is immutable and install-prefetched', () => {
  assert.equal(APP_SHELL_CACHE_NAME, 'koryto26-app-shell-v1')
  assert.equal(APP_SHELL_CACHE_POLICY.resourceKind, 'app-shell')
  assert.equal(APP_SHELL_CACHE_POLICY.prefetch, 'install')
  assert.equal(APP_SHELL_CACHE_POLICY.strategy, 'cache-first')
  assert.equal(APP_SHELL_CACHE_POLICY.immutable, true)
  assert.equal(Object.isFrozen(APP_SHELL_CACHE_POLICY), true)
  assert.throws(() => {
    ;(APP_SHELL_CACHE_POLICY as { strategy: string }).strategy = 'network-first'
  }, /read only|Cannot assign to read only property/i)
})

test('scenario resources are cached only on an explicit on-demand request', () => {
  const atInstall = getOfflineCacheDecision({
    kind: 'scenario',
    url: '/scenarios/intro.json',
  }, 'install')
  const onDemand = getOfflineCacheDecision({
    kind: 'scenario',
    url: '/scenarios/intro.json',
  }, 'on-demand')

  assert.equal(ON_DEMAND_SCENARIO_CACHE_POLICY.prefetch, 'on-demand')
  assert.equal(atInstall.cache, false)
  assert.equal(atInstall.reason, 'scenario-cache-is-on-demand')
  assert.equal(onDemand.cache, true)
  assert.equal(onDemand.storage, 'cache-storage')
  assert.equal(onDemand.policy, ON_DEMAND_SCENARIO_CACHE_POLICY)
})

test('save data is excluded from Cache Storage', () => {
  const decision = getOfflineCacheDecision({
    kind: 'save-data',
    saveId: 'save-42',
  }, 'on-demand')

  assert.equal(SAVE_DATA_CACHE_POLICY.storage, 'durable-save-storage')
  assert.equal(SAVE_DATA_CACHE_POLICY.cacheable, false)
  assert.equal(decision.cache, false)
  assert.equal(decision.storage, 'durable-save-storage')
  assert.equal(decision.reason, 'save-data-never-enters-cache-storage')
})

test('offline shell boundary delegates resource decisions without browser globals', () => {
  const boundary = createOfflineShellBoundary()
  const decision = boundary.decideCache({ kind: 'app-shell', url: '/index.html' }, 'install')

  assert.equal(decision.cache, true)
  assert.equal(decision.policy.resourceKind, 'app-shell')
})

test('update activation is safe only after save confirmation', () => {
  const machine = createServiceWorkerUpdateMachine('v1')

  assert.equal(machine.getState().status, 'ready')
  machine.updateAvailable('v2')
  assert.deepEqual(machine.getState(), {
    status: 'update-available',
    activeVersion: 'v1',
    waitingVersion: 'v2',
    saveConfirmed: false,
  })

  machine.activate()
  const stillWaiting = machine.getState()
  assert.equal(stillWaiting.status, 'update-available')
  if (stillWaiting.status === 'update-available') {
    assert.equal(stillWaiting.saveConfirmed, false)
  }

  machine.confirmSave()
  machine.activate()
  assert.deepEqual(machine.getState(), {
    status: 'activated',
    activeVersion: 'v2',
  })
})

test('update failures are represented without activating the waiting version', () => {
  const machine = createServiceWorkerUpdateMachine('v1')
  machine.updateAvailable('v2')
  machine.fail('waiting worker failed validation')

  const failed = machine.getState()
  assert.equal(failed.status, 'error')
  if (failed.status === 'error') {
    assert.equal(failed.activeVersion, 'v1')
    assert.equal(failed.waitingVersion, 'v2')
    assert.equal(failed.saveConfirmed, false)
    assert.equal(failed.message, 'waiting worker failed validation')
  }

  machine.activate()
  assert.equal(machine.getState().status, 'error')
})
