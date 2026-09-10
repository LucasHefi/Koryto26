#!/usr/bin/env node
import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { loadVisualFixture, artifactPaths, snapshotArtifacts, assertFreshScreenshotArtifacts, assertArtifactFilenameSet } from './visual-contract.mjs'

const root = resolve(import.meta.dirname, '../..')
const fixturePath = resolve(root, 'tests/e2e/fixtures/visual.json')
const candidatePaths = ['docs/qa/e2e.md', 'tests/e2e/campaign-runner.mjs', 'tests/e2e/mandate-runner.mjs', 'tests/e2e/fixtures/visual.json', 'tests/e2e/run.mjs', 'tests/e2e/visual-contract.mjs']
const results = []
const args = new Set(process.argv.slice(2))
const visualRequested = !args.has('--no-visual')

function statusForExit(exitCode, allowOpen = false) {
  if (exitCode === 0) return 'PASS'
  if (exitCode === 2 && allowOpen) return 'OPEN'
  return 'FAIL'
}

function record(id, status, detail, extra = {}) {
  results.push({ id, status, detail, ...extra })
  console.log(`${status.padEnd(5)} ${id}: ${detail}`)
}

function currentBuildMarker() {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
  const diff = spawnSync('git', ['diff', '--binary', '--', ...candidatePaths], { cwd: root, encoding: 'utf8' })
  if (head.status !== 0 || diff.status !== 0) return null
  const diffHash = createHash('sha256').update(diff.stdout ?? '').digest('hex')
  return `run.mjs:apps/game:build:${head.stdout.trim()}:${diffHash}`
}

function runCommand(id, command, commandArgs, cwd = root, timeout = 300_000, allowOpen = false) {
  const result = spawnSync(command, commandArgs, {
    cwd,
    env: { ...process.env, CI: '1' },
    encoding: 'utf8',
    timeout,
    maxBuffer: 2 * 1024 * 1024,
  })
  const exitCode = result.error?.code === 'ETIMEDOUT' ? 124 : (result.status ?? 1)
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  const detail = `exit ${exitCode}; ${output.split('\n').slice(-3).join(' | ') || 'no output'}`
  record(id, statusForExit(exitCode, allowOpen), detail, { command: [command, ...commandArgs], exitCode })
  return { exitCode, output }
}

function runDeclaredScript(id, packagePath, script, declared) {
  const result = spawnSync('npm', ['run', script], {
    cwd: resolve(root, packagePath),
    env: { ...process.env, CI: '1' },
    encoding: 'utf8',
    timeout: 300_000,
    maxBuffer: 2 * 1024 * 1024,
  })
  const exitCode = result.error?.code === 'ETIMEDOUT' ? 124 : (result.status ?? 1)
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  const detail = `exit ${exitCode}; ${output.split('\n').slice(-3).join(' | ') || 'no output'}; declared=${declared}`
  record(id, statusForExit(exitCode), detail, { command: ['npm', 'run', script], exitCode })
  return { exitCode, output }
}

function discoverManifests() {
  const paths = [resolve(root, 'package.json')]
  for (const group of ['apps', 'packages', 'tests']) {
    const groupRoot = resolve(root, group)
    if (!existsSync(groupRoot)) continue
    for (const entry of readdirSync(groupRoot)) {
      const directory = join(groupRoot, entry)
      if (statSync(directory).isDirectory() && existsSync(join(directory, 'package.json'))) paths.push(join(directory, 'package.json'))
    }
  }
  return paths.map((path) => ({ path, data: JSON.parse(readFileSync(path, 'utf8')) }))
}

function packageCommand(manifests, packagePath, script) {
  const manifest = manifests.find(({ path }) => path === resolve(root, packagePath, 'package.json'))
  if (!manifest) {
    record(`discover:${packagePath}`, 'OPEN', 'package manifest not found')
    return null
  }
  const declared = manifest.data.scripts?.[script]
  if (typeof declared !== 'string' || declared.trim() === '') {
    record(`discover:${packagePath}:${script}`, 'OPEN', 'required package command is not declared')
    return null
  }
  console.log(`DISCOVER ${packagePath} :: ${script} = ${declared}`)
  return { manifest, declared }
}

function commandRequirement(manifests, id, packagePath, script) {
  const command = packageCommand(manifests, packagePath, script)
  if (!command) return
  runDeclaredScript(id, packagePath, script, command.declared)
}

function commandExists(command) {
  const result = spawnSync('sh', ['-lc', `command -v ${JSON.stringify(command)}`], { encoding: 'utf8' })
  return result.status === 0
}

function browserRunnerAvailable() {
  if (process.env.KORYTO_E2E_PLAYWRIGHT_MODULE) return process.env.KORYTO_E2E_PLAYWRIGHT_MODULE
  if (process.env.KORYTO_E2E_BROWSER_BIN) return process.env.KORYTO_E2E_BROWSER_BIN
  const candidates = [
    resolve(root, 'node_modules/.bin/playwright'),
    resolve(root, 'node_modules/.bin/cypress'),
  ]
  for (const candidate of candidates) {
    try { accessSync(candidate, constants.X_OK); return candidate } catch {}
  }
  if (commandExists('playwright')) return 'playwright'
  return null
}

function runBrowser() {
  const runner = browserRunnerAvailable()
  const artifacts = artifactPaths(loadVisualFixture(fixturePath), root)
  const before = snapshotArtifacts(artifacts)
  const startedAt = Date.now()
  if (!runner) {
    record('browser-e2e', 'OPEN', 'no Playwright/Cypress runner is installed; Firefox alone is not an automation runner')
    if (visualRequested) record('screenshot-artifact-integrity', 'OPEN', 'screenshot attempt not made because browser runner is unavailable')
    return
  }
  const build = packageCommand(discoverManifests(), 'apps/game', 'build')
  if (!build) {
    record('apps/game:build', 'FAIL', 'browser provenance build is not declared')
    return
  }
  const buildResult = runCommand('apps/game:build', process.execPath, ['tools/release/web-artifact.mjs', 'build'])
  if (buildResult.exitCode !== 0) return
  const buildMarker = currentBuildMarker()
  if (!buildMarker) {
    record('browser-provenance', 'FAIL', 'cannot derive a verified current-candidate build marker')
    return
  }
  process.env.KORYTO_E2E_BUILD_MARKER = buildMarker
  const compatibility = runCommand('browser-e2e:compatibility', process.execPath, ['--experimental-strip-types', 'tests/e2e/campaign-runner.mjs'], root, 300_000, true)
  const probe = compatibility.exitCode === 2 ? compatibility : runCommand('browser-e2e:mandate', process.execPath, ['--experimental-strip-types', 'tests/e2e/mandate-runner.mjs', ...(visualRequested ? ['--visual'] : [])], root, 600_000, true)
  if (visualRequested) {
    try {
      assertFreshScreenshotArtifacts(artifacts, before, startedAt)
      assertArtifactFilenameSet(artifacts)
      record('screenshot-artifact-integrity', 'PASS', `fresh PNG artifacts validated: ${artifacts.length}`)
    } catch (error) {
      const browserCapabilityOpen = probe.exitCode === 2 && probe.output.split(/\r?\n/).some((line) => line.trim() === 'KORYTO_BROWSER_CAPABILITY_OPEN=1') && !probe.output.split(/\r?\n/).some((line) => line.trim() === 'KORYTO_BROWSER_STARTED=1')
      record('screenshot-artifact-integrity', browserCapabilityOpen ? 'OPEN' : 'FAIL', error instanceof Error ? error.message : String(error))
    }
  }
}

function runDeviceGate() {
  if (process.env.KORYTO_E2E_DEVICE_COMMAND) {
    const result = runCommand('device-e2e', 'sh', ['-lc', process.env.KORYTO_E2E_DEVICE_COMMAND])
    if (result.exitCode === 0) {
      const evidence = ['device', 'foreground', 'flow'].filter((kind) => new RegExp(`KORYTO_DEVICE_${kind.toUpperCase()}=\\S+`).test(result.output))
      record('device-evidence', evidence.length === 3 ? 'PASS' : 'FAIL', evidence.length === 3
        ? 'trusted override printed device, foreground, and flow evidence; PASS is command-execution evidence only'
        : 'trusted override must print KORYTO_DEVICE_DEVICE=, KORYTO_DEVICE_FOREGROUND=, and KORYTO_DEVICE_FLOW= evidence')
    }
    return
  }
  if (!commandExists('adb')) {
    record('device-e2e', 'OPEN', 'adb is unavailable and no device command was declared')
    return
  }
  const devices = spawnSync('adb', ['devices'], { cwd: root, encoding: 'utf8' })
  if (devices.error || devices.status !== 0) {
    if (['EACCES', 'ENOENT', 'EPERM'].includes(devices.error?.code)) {
      record('device-e2e', 'OPEN', `adb cannot be executed in this environment: ${devices.error.message}`)
      return
    }
    record('device-e2e', 'FAIL', `adb devices failed with exit ${devices.status ?? 'unknown'}${devices.error ? `: ${devices.error.message}` : ''}`)
    return
  }
  const connected = (devices.stdout ?? '').split('\n').some((line) => /\tdevice$/.test(line))
  record('device-e2e', 'OPEN', connected
    ? 'an adb device is present, but no declared device E2E command/APK flow exists'
    : 'no adb device/emulator is connected and no device command was declared')
}

console.log(`Koryto26 E2E harness root=${root}`)
console.log(`visualRequested=${visualRequested}`)

try {
  const fixture = loadVisualFixture(fixturePath)
  record('visual-fixture-contract', 'PASS', `declares ${fixture.artifacts.length} artifact(s) with positive dimensions`)
} catch (error) {
  record('visual-fixture-contract', 'FAIL', error instanceof Error ? error.message : String(error))
}

const manifests = discoverManifests()
record('package-command-discovery', 'PASS', `discovered ${manifests.length} package manifest(s)`)

for (const [packagePath, script] of [
  ['apps/game', 'test'],
  ['packages/shared', 'test'],
  ['packages/rng', 'test'],
  ['packages/scheduler', 'test'],
  ['packages/replay', 'test'],
  ['packages/engine-core', 'test'],
  ['packages/worker-bridge', 'test'],
  ['packages/persistence', 'test'],
  ['packages/save-io', 'test'],
  ['packages/pwa', 'test'],
]) commandRequirement(manifests, `${packagePath}:${script}`, packagePath, script)

runCommand('contract-probe', process.execPath, ['--experimental-strip-types', 'tests/e2e/probe.mjs'])
runBrowser()
runDeviceGate()

const counts = results.reduce((summary, result) => {
  summary[result.status] = (summary[result.status] ?? 0) + 1
  return summary
}, {})
const overall = counts.FAIL > 0 ? 'FAIL' : (counts.OPEN > 0 || counts.PARTIAL > 0 ? 'OPEN' : 'PASS')
const exitCode = overall === 'FAIL' ? 1 : (overall === 'OPEN' ? 2 : 0)
console.log(`SUMMARY ${overall} PASS=${counts.PASS ?? 0} PARTIAL=${counts.PARTIAL ?? 0} OPEN=${counts.OPEN ?? 0} FAIL=${counts.FAIL ?? 0} EXIT=${exitCode}`)
process.exitCode = exitCode
