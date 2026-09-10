import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import capacitorConfig from '../capacitor.config.ts'

import {
  DEFAULT_CAPACITOR_SHELL_CONFIG,
  DEFAULT_WEB_DIST_PATH,
  REQUIRED_PACKAGE_ID,
  createCapacitorGenerationContract,
  resolveWebDistPath,
  validateCapacitorShellConfig,
  type CapacitorShellConfig,
} from '../src/index.ts'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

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

test('generated native project matches the typed Android packaging contract', () => {
  assert.equal(capacitorConfig.appId, REQUIRED_PACKAGE_ID)
  assert.equal(capacitorConfig.webDir, DEFAULT_WEB_DIST_PATH)

  const variables = readFileSync(resolve(packageRoot, 'android/variables.gradle'), 'utf8')
  const appBuild = readFileSync(resolve(packageRoot, 'android/app/build.gradle'), 'utf8')
  const manifest = readFileSync(resolve(packageRoot, 'android/app/src/main/AndroidManifest.xml'), 'utf8')
  const launcher = readFileSync(resolve(packageRoot, 'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml'), 'utf8')
  const launcherBackground = readFileSync(resolve(packageRoot, 'android/app/src/main/res/values/ic_launcher_background.xml'), 'utf8')
  const styles = readFileSync(resolve(packageRoot, 'android/app/src/main/res/values/styles.xml'), 'utf8')
  assert.match(variables, /minSdkVersion = 26/)
  assert.match(variables, /targetSdkVersion = 35/)
  assert.match(variables, /compileSdkVersion = 35/)
  assert.match(appBuild, /applicationId "com\.koryto26\.game"/)
  assert.match(appBuild, /versionName "0\.1\.0"/)
  assert.match(manifest, /android:allowBackup="false"/)
  assert.doesNotMatch(manifest, /android\.permission\.INTERNET/)
  assert.match(launcher, /@drawable\/ic_launcher_foreground_brand/)
  assert.match(launcherBackground, /#D7F77E/)
  assert.match(styles, /windowSplashScreenAnimatedIcon">@drawable\/splash_mark/)
})
