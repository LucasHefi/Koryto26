import assert from 'node:assert/strict'
import test from 'node:test'
import { InMemorySaveRepository, SaveConflictError, type JsonValue } from '../../persistence/src/index.ts'
import { decodeExpandedSave, encodeExpandedSave, importExpandedSave, loadLatestExpandedSave, measureExpandedSave, saveExpandedReport } from '../src/expanded-save.ts'
import { runSimulation2 } from '../src/expanded-simulation.ts'

const identity = {
  campaignSchemaVersion: 3,
  engineVersion: 'expanded-3.0.0',
  rulePackVersion: 'fictional-republic-3.0.0',
  rulePackHash: 'sha256:a2d345bb255a0bbdedc9faade5ef48f8626b9f8e4fa340e65d6aeaf5e82fbef3' as const,
  scenarioPackId: 'fictional-expanded-3.0.0-mandate' as const,
  scenarioPackHash: 'sha256:25230537b7a1b28567c7037f19e6b589dd0715510643c7a266145fa7416e9a6a' as const,
}
const start = { type: 'expanded-action' as const, schemaVersion: 1 as const, rulesId: 'fictional-republic-3.0.0' as const, action: { kind: 'start' as const, mode: 'mandate' as const, scenarioId: 'fictional-expanded-3.0.0-mandate' as const } }
const choose = (intent: string, choice: string) => ({ type: 'expanded-action' as const, schemaVersion: 1 as const, rulesId: 'fictional-republic-3.0.0' as const, action: { kind: 'choose' as const, intent, choice } })
const report = runSimulation2({
  schemaVersion: 2,
  provenance: 'simulated',
  origin: { seed: 260426, initialDate: '1993-02-02', mode: 'mandate' },
  identity,
  actions: [start, choose('budget', 'balanced'), choose('vote', 'submit')],
})

test('payload3 encodes and cold-replays from the real origin', () => {
  const bytes = encodeExpandedSave(report)
  const loaded = decodeExpandedSave(bytes)
  assert.equal(loaded.payload.schemaVersion, 3)
  assert.equal(loaded.payload.kind, 'ExpandedGameState')
  assert.equal(loaded.payload.checkpoint, report.trace.at(-1)?.checkpoint)
  assert.equal(loaded.payload.gameDate, report.projection?.date)
  assert.equal(loaded.payload.phase, report.projection?.phase)
  assert.equal(loaded.payload.operationId, report.projection?.operationId)
  assert.deepEqual(loaded.plan.actions, report.plan.actions)
  assert.deepEqual(loaded.report, report)
})

test('save size reports both the actual encoded log and the 2048 action guard', () => {
  const size = measureExpandedSave(report)
  assert.equal(size.actionCount, 3)
  assert.equal(size.maxActions, 2048)
  assert.equal(size.withinEncodedLimit, true)
  assert.equal(size.encodedBytes, encodeExpandedSave(report).byteLength)
})

test('persistence commits through CAS and restores only replay-valid records', async () => {
  const repository = new InMemorySaveRepository<JsonValue, JsonValue>()
  const first = await saveExpandedReport(repository, report)
  const loaded = await loadLatestExpandedSave(repository)
  assert.equal(loaded?.payload.checkpoint, first.payload.checkpoint)
  assert.equal(loaded?.envelope?.checksum, first.checksum)

  const snapshot = await repository.readSnapshot()
  const second = await saveExpandedReport(repository, report, { revision: snapshot.revision, checksum: snapshot.checksum })
  assert.equal(second.revision, first.revision + 1)
  let stale = false
  try {
    await saveExpandedReport(repository, report, { revision: first.revision, checksum: first.checksum })
  } catch (error) {
    stale = error instanceof SaveConflictError
  }
  assert.equal(stale, true)
})

test('tampered import fails before CAS and preserves the previous save', async () => {
  const repository = new InMemorySaveRepository<JsonValue, JsonValue>()
  await saveExpandedReport(repository, report)
  const tampered = encodeExpandedSave(report)
  tampered[tampered.length - 1] = tampered[tampered.length - 1] === 0x20 ? 0x21 : 0x20
  let rejected = false
  try { await importExpandedSave(repository, tampered) } catch { rejected = true }
  assert.equal(rejected, true)
  const loaded = await loadLatestExpandedSave(repository)
  assert.equal(loaded?.payload.checkpoint, report.trace.at(-1)?.checkpoint)
})
