import assert from 'node:assert/strict'
import test from 'node:test'

import { generateKeyPairSync } from 'node:crypto'
import {
  createRollbackPlan,
  signUpdatePayload,
  verifyUpdateManifest,
  type UpdatePayload,
} from '../src/index.ts'

const payload: UpdatePayload = {
  schemaVersion: 1,
  packageId: 'com.koryto26.game',
  channel: 'production',
  previousVersion: '0.1.0',
  nextVersion: '0.1.1',
  artifactSha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  artifactUrl: 'https://releases.example.invalid/koryto26-0.1.1.aab',
}

test('signed update manifests verify only against their exact canonical payload', () => {
  const keys = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const privateKey = keys.privateKey
  const publicKey = keys.publicKey
  const manifest = { payload, signatureBase64: signUpdatePayload(payload, privateKey) }

  assert.equal(verifyUpdateManifest(manifest, publicKey), true)
  assert.equal(verifyUpdateManifest({ ...manifest, payload: { ...payload, nextVersion: '0.1.2' } }, publicKey), false)
  assert.equal(verifyUpdateManifest(manifest, 'not-a-public-key'), false)
})

test('rollback plans require a different verified artifact and operator confirmation', () => {
  const plan = createRollbackPlan({
    packageId: 'com.koryto26.game',
    channel: 'production',
    activeVersion: '0.1.1',
    targetVersion: '0.1.0',
    targetArtifactSha256: payload.artifactSha256,
    reason: 'Recovery after failed startup smoke.',
  })
  assert.equal(plan.requiresOperatorConfirmation, true)
  assert.throws(() => createRollbackPlan({ ...plan, activeVersion: plan.targetVersion, targetVersion: plan.targetVersion }), /differ from/)
  assert.throws(() => createRollbackPlan({ ...plan, targetArtifactSha256: 'invalid' }), /SHA-256/)
})
