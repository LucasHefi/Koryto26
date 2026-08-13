#!/usr/bin/env node
import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { loadVisualFixture, artifactPaths, snapshotArtifacts, assertFreshScreenshotArtifacts } from './visual-contract.mjs'

const root = resolve(import.meta.dirname, '../..')
const fixturePath = resolve(root, 'tests/e2e/fixtures/visual.json')
const results = []
const args = new Set(process.argv.slice(2))
const visualRequested = !args.has('--no-visual')

function statusForExit(exitCode) {
  if (exitCode === 0) return 'PASS'
  if (exitCode === 2) return 'OPEN'
  return 'FAIL'
}

function record(id, status, detail, extra = {}) {
  results.push({ id, status, detail, ...extra })
  console.log(`${status.padEnd(5)} ${id}: ${detail}`)
}

function runCommand(id, command, commandArgs, cwd = root, timeout = 300_000) {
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
  record(id, statusForExit(exitCode), detail, { command: [command, ...commandArgs], exitCode })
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
    if (visualRequested) record('visual-regression', 'OPEN', 'screenshot attempt not made because browser runner is unavailable')
    return
  }
  const probe = runCommand('browser-e2e', process.execPath, ['tests/e2e/browser-runner.mjs', ...(visualRequested ? ['--visual'] : [])])
  if (visualRequested) {
    try {
      assertFreshScreenshotArtifacts(artifacts, before, startedAt)
      record('visual-regression', 'PASS', `fresh PNG artifacts validated: ${artifacts.length}`)
    } catch (error) {
      record('visual-regression', probe.exitCode === 2 ? 'OPEN' : 'FAIL', error instanceof Error ? error.message : String(error))
    }
  }
}

function runDeviceGate() {
  if (process.env.KORYTO_E2E_DEVICE_COMMAND) {
    runCommand('device-e2e', 'sh', ['-lc', process.env.KORYTO_E2E_DEVICE_COMMAND])
    return
  }
  if (!commandExists('adb')) {
    record('device-e2e', 'OPEN', 'adb is unavailable and no device command was declared')
    return
  }
  const devices = spawnSync('adb', ['devices'], { cwd: root, encoding: 'utf8' })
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
