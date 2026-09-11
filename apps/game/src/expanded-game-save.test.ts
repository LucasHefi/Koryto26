import assert from 'node:assert/strict'
import test from 'node:test'
import { InMemorySaveRepository, type JsonValue } from '../../../packages/persistence/src/index.ts'
import { runSimulation2 } from '../../../packages/app-integration/src/index.ts'
import { ExpandedGameSaveRuntime } from './expanded-game-save.ts'

const identity = {
  campaignSchemaVersion: 3,
  engineVersion: 'expanded-3.0.0',
  rulePackVersion: 'fictional-republic-3.0.0',
  rulePackHash: 'sha256:a2d345bb255a0bbdedc9faade5ef48f8626b9f8e4fa340e65d6aeaf5e82fbef3' as const,
  scenarioPackId: 'fictional-expanded-3.0.0-crisis' as const,
  scenarioPackHash: 'sha256:5730108189b56f507ce10b000c6ec5c4eccbfd0d82422bdc0f02332420616431' as const,
}
const start = { type: 'expanded-action' as const, schemaVersion: 1 as const, rulesId: 'fictional-republic-3.0.0' as const, action: { kind: 'start' as const, mode: 'crisis' as const, scenarioId: 'fictional-expanded-3.0.0-crisis' as const } }
const report = runSimulation2({ schemaVersion: 2, provenance: 'simulated', origin: { seed: 260426, initialDate: '1993-02-02', mode: 'crisis' }, identity, actions: [start] })

test('app v3 save runtime round-trips through the shared persistence port', async () => {
  const repository = new InMemorySaveRepository<JsonValue, JsonValue>()
  const runtime = new ExpandedGameSaveRuntime(repository)
  await runtime.save(report)
  const restored = await runtime.load()
  assert.deepEqual(restored, report)
  const imported = await runtime.import(runtime.export(report))
  assert.deepEqual(imported, report)
  runtime.close()
})
