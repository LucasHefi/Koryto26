import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_CAPACITOR_SHELL_CONFIG,
  createCapacitorGenerationContract,
  resolveWebDistPath,
  validateCapacitorShellConfig,
  type CapacitorShellConfig,
} from '../src/index.ts'

test('default web dist input is a relative path from the package boundary', () => {
  assert.equal(DEFAULT_CAPACITOR_SHELL_CONFIG.webDistPath, '../../apps/game/dist')
  assert.equal(resolveWebDistPath('/repo/packages/capacitor-shell', DEFAULT_CAPACITOR_SHELL_CONFIG.webDistPath), '/repo/apps/game/dist')
  assert.equal(validateCapacitorShellConfig(DEFAULT_CAPACITOR_SHELL_CONFIG).ok, true)
})

test('absolute web dist paths are rejected at the boundary', () => {
  const invalid = {
    ...DEFAULT_CAPACITOR_SHELL_CONFIG,
    webDistPath: '/tmp/game-dist',
  } satisfies CapacitorShellConfig

  const result = validateCapacitorShellConfig(invalid)
  assert.equal(result.ok, false)
  if (result.ok === false) {
    assert.equal(result.error.code, 'web-dist-path-must-be-relative')
  }
})

test('generation contract is explicitly debug-only and makes no production signing claim', () => {
  const contract = createCapacitorGenerationContract(DEFAULT_CAPACITOR_SHELL_CONFIG)

  assert.equal(contract.kind, 'capacitor-android-shell-contract')
  assert.equal(contract.buildProfile, 'debug')
  assert.equal(contract.signingBoundary, 'debug-keystore-only')
  assert.equal(contract.productionSigning, false)
  assert.doesNotMatch(JSON.stringify(contract), /release signing|production signing|upload key/i)
  assert.equal('releaseSigning' in contract, false)
})
