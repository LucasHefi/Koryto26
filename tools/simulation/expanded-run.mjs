#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXPANDED_PROFILES } from '../../packages/engine-core/src/expanded/index.ts'
import { parseSimulationPlan2, runSimulation2 } from '../../packages/app-integration/src/expanded-simulation.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const SOURCE_FILES = [
  'packages/app-integration/src/expanded-simulation.ts',
  'packages/engine-core/src/expanded/command.ts',
  'packages/engine-core/src/expanded/public.ts',
  'packages/engine-core/src/expanded/state.ts',
]
const HELP = `Koryto26 expanded simulation CLI

Usage:
  node --experimental-strip-types tools/simulation/expanded-run.mjs [options]
  node --experimental-strip-types tools/simulation/expanded-run.mjs --plan plan.json

Options:
  --plan <path>             replay one complete SimulationPlan2 JSON file
  --mode <mode>             mandate, crisis, career or sandbox (default: mandate)
  --seed <integer>          non-negative deterministic seed (default: 260426)
  --initial-date <date>     YYYY-MM-DD origin (default: 1993-02-02)
  --help                    show this help

The output is JSON. It contains only accepted public trace entries and never a
canonical state. API provenance is simulated and the source is unavailable;
the CLI adds a recorded source fingerprint for the wrapper input.`

function fail(message) {
  console.error(`expanded simulation: ${message}`)
  process.exitCode = 2
}

function valueAfter(argv, index, option) {
  const value = argv[index + 1]
  if (value === undefined || value.startsWith('--')) throw new TypeError(`${option} requires a value.`)
  return value
}

function parseArgs(argv) {
  const options = { mode: 'mandate', seed: 260426, initialDate: '1993-02-02', planPath: undefined }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') return { help: true }
    if (arg === '--plan') { options.planPath = valueAfter(argv, index, arg); index += 1; continue }
    if (arg === '--mode') { options.mode = valueAfter(argv, index, arg); index += 1; continue }
    if (arg === '--seed') {
      const raw = valueAfter(argv, index, arg); index += 1
      if (!/^\d+$/.test(raw)) throw new TypeError('--seed must be a non-negative integer.')
      options.seed = Number(raw)
      if (!Number.isSafeInteger(options.seed)) throw new TypeError('--seed is outside the safe integer range.')
      continue
    }
    if (arg === '--initial-date') { options.initialDate = valueAfter(argv, index, arg); index += 1; continue }
    throw new TypeError(`Unknown option ${arg}.`)
  }
  return options
}

function loadPlan(options) {
  if (options.planPath !== undefined) {
    const path = resolve(process.cwd(), options.planPath)
    let size
    try { size = statSync(path).size } catch { throw new TypeError(`Plan file is not readable: ${options.planPath}`) }
    if (!Number.isSafeInteger(size) || size > 1_048_576) throw new TypeError('Plan file exceeds the 1 MiB input budget.')
    let text
    try { text = readFileSync(path, 'utf8') } catch { throw new TypeError(`Plan file is not readable: ${options.planPath}`) }
    try { return parseSimulationPlan2(JSON.parse(text)) } catch (error) { throw new TypeError(error instanceof Error ? error.message : 'Plan JSON is invalid.') }
  }
  if (!['mandate', 'crisis', 'career', 'sandbox'].includes(options.mode)) throw new TypeError('--mode must be mandate, crisis, career or sandbox.')
  const profile = EXPANDED_PROFILES.find((entry) => entry.scenarioPack.content.mode === options.mode)
  if (profile === undefined) throw new TypeError('The requested expanded profile is unavailable.')
  const start = { type: 'expanded-action', schemaVersion: 1, rulesId: profile.identity.rulePackVersion, action: { kind: 'start', mode: options.mode, scenarioId: profile.identity.scenarioPackId } }
  return parseSimulationPlan2({ schemaVersion: 2, provenance: 'simulated', origin: { seed: options.seed, initialDate: options.initialDate, mode: options.mode }, identity: profile.identity, actions: [start] })
}

function recordedFingerprint() {
  const hash = createHash('sha256')
  for (const relative of SOURCE_FILES) hash.update(relative).update('\0').update(readFileSync(resolve(ROOT, relative)))
  return `sha256:${hash.digest('hex')}`
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2))
    if (options.help === true) { console.log(HELP); process.exit(0) }
    const report = runSimulation2(loadPlan(options))
    console.log(JSON.stringify({ ...report, cli: { wrapper: 'tools/simulation/expanded-run.mjs', recordedFingerprint: recordedFingerprint() } }))
  } catch (error) {
    fail(error instanceof Error ? error.message : 'Invalid CLI input.')
  }
}

export { HELP, loadPlan, parseArgs, recordedFingerprint }
