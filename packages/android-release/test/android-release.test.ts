import assert from 'node:assert/strict'
import { chmod, mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  ANDROID_RELEASE_CONTRACT_VERSION,
  DEFAULT_REPORT_GENERATED_AT,
  DEFAULT_ANDROID_RELEASE_CONTRACT,
  inspectAndroidRelease,
  jarsignerOutputConfirmsSignature,
  readArtifactEvidence,
} from '../src/index.ts'

const makeTempRoot = () => mkdtemp(join(tmpdir(), 'koryto26-android-release-'))

test('default contract is typed, repository-relative, and fail-closed for release gates', () => {
  assert.equal(ANDROID_RELEASE_CONTRACT_VERSION, 1)
  assert.equal(DEFAULT_ANDROID_RELEASE_CONTRACT.packageId, 'com.koryto26.game')
  assert.equal(DEFAULT_ANDROID_RELEASE_CONTRACT.nativeProjectPath, 'packages/capacitor-shell/android')
  assert.equal(DEFAULT_ANDROID_RELEASE_CONTRACT.productionSigningRequired, true)
  assert.equal(DEFAULT_ANDROID_RELEASE_CONTRACT.storePublicationRequired, true)
  assert.equal(DEFAULT_ANDROID_RELEASE_CONTRACT.updaterEvidenceRequired, true)
  assert.ok(DEFAULT_ANDROID_RELEASE_CONTRACT.requiredCommands.some((command) => command.includes('assembleDebug')))
})

test('empty repository produces BLOCKED native/artifact gates and never claims an APK or AAB', async () => {
  const root = await makeTempRoot()
  const report = await inspectAndroidRelease(root)

  assert.equal(report.schemaVersion, 1)
  assert.equal(report.generatedAt, DEFAULT_REPORT_GENERATED_AT)
  assert.equal(report.summary.status, 'BLOCKED')
  assert.equal(report.claims.apk, false)
  assert.equal(report.claims.aab, false)
  assert.equal(report.claims.noArtifactClaim, true)
  assert.equal(report.gates.nativeInputs.status, 'BLOCKED')
  assert.equal(report.gates.apkArtifact.status, 'BLOCKED')
  assert.equal(report.gates.aabArtifact.status, 'BLOCKED')
  assert.equal(report.gates.devicePresence.status, 'OPEN')
  assert.equal(report.gates.signing.status, 'OPEN')
  assert.equal(report.gates.storePublication.status, 'OPEN')
  assert.equal(report.gates.updater.status, 'OPEN')
})

test('artifact evidence contains actual readback and cryptographic checksum fields', async () => {
  const root = await makeTempRoot()
  const artifactPath = join(root, 'app-debug.apk')
  await writeFile(artifactPath, new TextEncoder().encode('not-an-apk-but-a-real-file'))

  const evidence = await readArtifactEvidence(artifactPath, 'apk', root)

  assert.equal(evidence.exists, true)
  assert.equal(evidence.readBack, true)
  assert.equal(evidence.claimable, false)
  assert.equal(evidence.bytes, new TextEncoder().encode('not-an-apk-but-a-real-file').byteLength)
  assert.match(evidence.checksum.sha256!, /^[a-f0-9]{64}$/)
  assert.match(evidence.checksum.sha512!, /^[a-f0-9]{128}$/)
  assert.equal(evidence.path, 'app-debug.apk')
  assert.ok(evidence.failureReasons.some((reason) => reason.includes('ZIP/APK/AAB')))
})

test('jarsigner output must explicitly confirm a signed bundle', () => {
  assert.equal(jarsignerOutputConfirmsSignature('jar verified.'), true)
  assert.equal(jarsignerOutputConfirmsSignature('s = signature was verified\njar is unsigned.'), false)
  assert.equal(jarsignerOutputConfirmsSignature(''), false)
})

test('present native inputs remain blocked when no actual APK/AAB artifact is readable', async () => {
  const root = await makeTempRoot()
  await mkdir(join(root, 'apps/game/dist'), { recursive: true })
  await writeFile(join(root, 'apps/game/dist/index.html'), '<!doctype html>')
  await mkdir(join(root, 'packages/capacitor-shell/android/app/src/main'), { recursive: true })
  await writeFile(join(root, 'packages/capacitor-shell/android/settings.gradle'), 'rootProject.name = "shell"')
  await writeFile(join(root, 'packages/capacitor-shell/android/build.gradle'), 'plugins {}')
  await writeFile(join(root, 'packages/capacitor-shell/android/app/build.gradle'), 'plugins {}')
  await writeFile(join(root, 'packages/capacitor-shell/android/gradlew'), '#!/bin/sh\n')
  await mkdir(join(root, 'packages/capacitor-shell/android/gradle/wrapper'), { recursive: true })
  await writeFile(join(root, 'packages/capacitor-shell/android/gradle/wrapper/gradle-wrapper.jar'), 'test-only')
  await writeFile(join(root, 'packages/capacitor-shell/android/gradle/wrapper/gradle-wrapper.properties'), 'distributionUrl=test')
  await writeFile(join(root, 'packages/capacitor-shell/capacitor.config.ts'), 'packageId = "com.koryto26.game"')
  await writeFile(
    join(root, 'packages/capacitor-shell/android/app/src/main/AndroidManifest.xml'),
    '<manifest package="com.koryto26.game" />',
  )
  await chmod(join(root, 'packages/capacitor-shell/android/gradlew'), 0o755)

  const report = await inspectAndroidRelease(root)

  assert.equal(report.gates.nativeInputs.status, 'PASS')
  assert.equal(report.gates.apkArtifact.status, 'BLOCKED')
  assert.equal(report.gates.aabArtifact.status, 'BLOCKED')
  assert.equal(report.claims.apk, false)
  assert.equal(report.claims.aab, false)
  assert.equal(report.claims.noArtifactClaim, true)
})

test('modern Android package identity may be declared by Gradle instead of the manifest package attribute', async () => {
  const root = await makeTempRoot()
  await mkdir(join(root, 'apps/game/dist'), { recursive: true })
  await writeFile(join(root, 'apps/game/dist/index.html'), '<!doctype html>')
  await mkdir(join(root, 'packages/capacitor-shell/android/app/src/main'), { recursive: true })
  await writeFile(join(root, 'packages/capacitor-shell/android/settings.gradle'), 'rootProject.name = "shell"')
  await writeFile(join(root, 'packages/capacitor-shell/android/app/build.gradle'), 'android { defaultConfig { applicationId "com.koryto26.game" } }')
  await writeFile(join(root, 'packages/capacitor-shell/android/gradlew'), '#!/bin/sh\n')
  await mkdir(join(root, 'packages/capacitor-shell/android/gradle/wrapper'), { recursive: true })
  await writeFile(join(root, 'packages/capacitor-shell/android/gradle/wrapper/gradle-wrapper.jar'), 'test-only')
  await writeFile(join(root, 'packages/capacitor-shell/android/gradle/wrapper/gradle-wrapper.properties'), 'distributionUrl=test')
  await writeFile(join(root, 'packages/capacitor-shell/capacitor.config.ts'), 'appId: "com.koryto26.game"')
  await writeFile(join(root, 'packages/capacitor-shell/android/app/src/main/AndroidManifest.xml'), '<manifest />')
  await chmod(join(root, 'packages/capacitor-shell/android/gradlew'), 0o755)

  const report = await inspectAndroidRelease(root, { runHostProbes: false })

  assert.equal(report.gates.nativeInputs.status, 'PASS')
})
