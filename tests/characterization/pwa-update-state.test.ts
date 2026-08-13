import assert from 'node:assert/strict'
import test from 'node:test'

import {
  APP_SHELL_CACHE_POLICY,
  createServiceWorkerUpdateMachine,
  getOfflineCacheDecision,
} from '../../packages/pwa/src/index.ts'

test('PWA update state remains on the active version until save confirmation', () => {
  const machine = createServiceWorkerUpdateMachine('v1')
  assert.deepEqual(machine.getState(), { status: 'ready', activeVersion: 'v1' })

  machine.updateAvailable('v2')
  assert.deepEqual(machine.getState(), {
    status: 'update-available',
    activeVersion: 'v1',
    waitingVersion: 'v2',
    saveConfirmed: false,
  })

  machine.activate()
  assert.deepEqual(machine.getState(), {
    status: 'update-available',
    activeVersion: 'v1',
    waitingVersion: 'v2',
    saveConfirmed: false,
  })

  machine.confirmSave()
  machine.activate()
  assert.deepEqual(machine.getState(), { status: 'activated', activeVersion: 'v2' })
})

test('PWA update failure preserves the active version and blocks activation', () => {
  const machine = createServiceWorkerUpdateMachine('v1')
  machine.updateAvailable('v2')
  machine.fail('waiting worker failed validation')

  assert.deepEqual(machine.getState(), {
    status: 'error',
    activeVersion: 'v1',
    waitingVersion: 'v2',
    saveConfirmed: false,
    message: 'waiting worker failed validation',
  })

  machine.activate()
  assert.equal(machine.getState().status, 'error')
})

test('PWA pure contract keeps app shell install-prefetched and cache policy frozen', () => {
  assert.equal(APP_SHELL_CACHE_POLICY.resourceKind, 'app-shell')
  assert.equal(APP_SHELL_CACHE_POLICY.prefetch, 'install')
  assert.equal(APP_SHELL_CACHE_POLICY.immutable, true)
  assert.equal(Object.isFrozen(APP_SHELL_CACHE_POLICY), true)

  const atInstall = getOfflineCacheDecision({ kind: 'app-shell', url: '/index.html' }, 'install')
  const onDemand = getOfflineCacheDecision({ kind: 'app-shell', url: '/index.html' }, 'on-demand')
  assert.equal(atInstall.cache, true)
  assert.equal(onDemand.cache, false)
})
