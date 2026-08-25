import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const pass = []

async function check(name, fn) {
  await fn()
  pass.push(name)
}

const checks = []
const schedule = (name, fn) => checks.push(check(name, fn))

const shellIndex = readFileSync(resolve(root, 'apps/game/index.html'), 'utf8')
const shellEntry = readFileSync(resolve(root, 'apps/game/src/main.tsx'), 'utf8')
schedule('game shell source contract', () => {
  assert.equal(shellIndex.includes('<div id="root"></div>'), true)
  assert.equal(shellIndex.includes('name="viewport" content="width=device-width, initial-scale=1.0"'), true)
  assert.match(shellEntry, /<div className="app-shell">/)
  assert.match(shellEntry, /<div className="shell-layout">/)
  assert.match(shellEntry, /<main className="app-content" id="main-content" aria-labelledby="current-view-heading">/)
  assert.match(shellEntry, /<h1 id="briefing-heading">/)
  assert.match(shellEntry, /<button type="button" className="button button-primary"/)
})

const { SeededRng } = await import('../../packages/rng/src/index.ts')
schedule('rng deterministic stream', () => {
  const first = new SeededRng('e2e-seed').deriveStream('gameplay')
  const second = new SeededRng('e2e-seed').deriveStream('gameplay')
  assert.deepEqual([first.nextUint32(), first.nextUint32(), first.nextUint32()], [second.nextUint32(), second.nextUint32(), second.nextUint32()])
})

const { createScheduler } = await import('../../packages/scheduler/src/index.ts')
schedule('scheduler deterministic ordering', () => {
  const scheduler = createScheduler([
    { id: 'daily', cadence: { kind: 'daily' } },
    { id: 'weekly', cadence: { kind: 'weekly', weekday: 1 }, after: ['daily'] },
  ])
  const first = scheduler.batch({ from: '2025-01-01', to: '2025-01-10' })
  const second = scheduler.batch({ from: '2025-01-01', to: '2025-01-10' })
  assert.deepEqual(first, second)
  assert.deepEqual(first.filter((event) => event.systemId === 'weekly').map((event) => event.date), ['2025-01-06'])
})

const { createInitialState, applyCommand, createSnapshot } = await import('../../packages/engine-core/src/index.ts')
schedule('engine snapshot deterministic replay', () => {
  const commands = [
    { type: 'advance', unit: 'day', amount: 3 },
    { type: 'adjust-treasury', delta: 125 },
    { type: 'set-paused', paused: true },
  ]
  function run() {
    let state = createInitialState(38, '2025-01-01')
    for (const command of commands) {
      const result = applyCommand(state, command)
      assert.equal(result.accepted, true)
      state = result.state
    }
    return createSnapshot(state)
  }
  assert.deepEqual(run(), run())
})

const { canonicalStringify } = await import('../../packages/replay/src/index.ts')
schedule('replay canonical JSON', () => {
  assert.equal(
    canonicalStringify({ z: 3, nested: { b: true, a: 'x' }, a: [null, 2] }),
    '{"a":[null,2],"nested":{"a":"x","b":true},"z":3}',
  )
})

const { serializeDeterministic } = await import('../../packages/shared/dist/index.js')
schedule('shared deterministic serialization artifact', () => {
  const first = serializeDeterministic({ z: 3, nested: { b: true, a: 'x' }, a: [null, 2] })
  const second = serializeDeterministic({ a: [null, 2], nested: { a: 'x', b: true }, z: 3 })
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  if (first.ok && second.ok) assert.equal(first.value, second.value)
})

const { encodeSave, decodeSave, SaveFormatError } = await import('../../packages/save-io/src/index.ts')
schedule('save codec round trip and tamper rejection', () => {
  const document = { format: 'koryto-save', formatVersion: 1, payload: { date: '2025-01-01', treasury: 125 } }
  const bytes = encodeSave(document)
  assert.deepEqual(decodeSave(bytes).payload, document.payload)
  const tamperedText = new TextDecoder().decode(bytes).replace('"treasury":125', '"treasury":126')
  assert.throws(() => decodeSave(new TextEncoder().encode(tamperedText)), (error) => error instanceof SaveFormatError && error.code === 'CHECKSUM_MISMATCH')
})

const { createSaveEnvelope, parseSaveEnvelope, InMemorySaveRepository, loadLatestValidSave } = await import('../../packages/persistence/src/index.ts')
schedule('persistence save load boundary', async () => {
  const older = createSaveEnvelope({ engineVersion: 'e2e', scenarioPackHash: 'scenario', rulePackVersion: 'rules', gameDate: '2025-01-01', rootSeed: 'seed', snapshot: { marker: 'older' }, commands: [] })
  const newer = createSaveEnvelope({ engineVersion: 'e2e', scenarioPackHash: 'scenario', rulePackVersion: 'rules', gameDate: '2025-01-02', rootSeed: 'seed', snapshot: { marker: 'newer' }, commands: [] })
  const repository = new InMemorySaveRepository()
  await repository.replace(older)
  await repository.appendRaw({ ...newer, checksum: 'fnv1a64:0000000000000000' })
  const loaded = await loadLatestValidSave(repository)
  assert.equal(parseSaveEnvelope(loaded).ok, true)
  assert.deepEqual(loaded?.snapshot, { marker: 'older' })
})

const { createServiceWorkerUpdateMachine, getOfflineCacheDecision, SAVE_DATA_CACHE_POLICY, APP_SHELL_CACHE_POLICY } = await import('../../packages/pwa/src/index.ts')
schedule('pwa update state and offline cache policy', () => {
  const machine = createServiceWorkerUpdateMachine('v1')
  machine.updateAvailable('v2')
  machine.activate()
  assert.equal(machine.getState().status, 'update-available')
  machine.confirmSave()
  machine.activate()
  assert.deepEqual(machine.getState(), { status: 'activated', activeVersion: 'v2' })
  assert.equal(getOfflineCacheDecision({ kind: 'app-shell', url: '/' }, 'install').policy, APP_SHELL_CACHE_POLICY)
  const saveDecision = getOfflineCacheDecision({ kind: 'save-data', saveId: 'e2e' }, 'on-demand')
  assert.equal(saveDecision.cache, false)
  assert.equal(saveDecision.policy, SAVE_DATA_CACHE_POLICY)
})

await Promise.all(checks)
console.log(`PROBE_PASS ${pass.length}`)
for (const name of pass) console.log(`PASS ${name}`)
