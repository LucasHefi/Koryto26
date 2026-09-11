import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const cli = resolve(root, 'tools/simulation/expanded-run.mjs')
const nodeArgs = ['--experimental-strip-types', cli]

function run(args) {
  return spawnSync(process.execPath, [...nodeArgs, ...args], { cwd: root, encoding: 'utf8' })
}

test('expanded CLI help exposes v3 provenance, bounded replay and save boundary language', () => {
  const result = run(['--help'])
  assert.equal(result.status, 0)
  assert.match(result.stdout, /SimulationPlan2/)
  assert.match(result.stdout, /canonical state/)
})

test('expanded CLI emits paused public report with recorded wrapper fingerprint', () => {
  const result = run(['--mode', 'crisis', '--seed', '17', '--initial-date', '1993-02-02'])
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.schemaVersion, 2)
  assert.equal(report.provenance, 'simulated')
  assert.equal(report.source, 'unavailable')
  assert.equal(report.status, 'paused')
  assert.equal(report.origin.seed, 17)
  assert.equal(report.trace.length, 1)
  assert.match(report.cli.recordedFingerprint, /^sha256:[0-9a-f]{64}$/)
  assert.equal(JSON.stringify(report).includes('canonicalState'), false)
})

test('expanded CLI rejects malformed options before starting a simulation', () => {
  const result = run(['--seed', 'not-a-number'])
  assert.equal(result.status, 2)
  assert.match(result.stderr, /--seed must be a non-negative integer/)
  assert.equal(result.stdout, '')
})
