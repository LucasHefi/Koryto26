import assert from 'node:assert/strict'
import test from 'node:test'
import { parseSimulationPlan2, runSimulation2, type SimulationPlan2 } from '../src/expanded-simulation.ts'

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
function plan(actions: readonly unknown[] = [start]): unknown {
  return { schemaVersion: 2, provenance: 'simulated', origin: { seed: 260426, initialDate: '1993-02-02', mode: 'mandate' }, identity, actions }
}

test('v3 plan parser normalizes the exact identity-bound origin and action DTOs', () => {
  const parsed = parseSimulationPlan2(plan([start, choose('budget', 'balanced')]))
  assert.equal(parsed.schemaVersion, 2)
  assert.deepEqual(parsed.identity, identity)
  assert.deepEqual(parsed.origin, { seed: 260426, initialDate: '1993-02-02', mode: 'mandate' })
  assert.equal(parsed.actions.length, 2)
  assert.equal(parsed.actions[0] === start, false)
  assert.equal(Object.isFrozen(parsed), true)
  assert.equal(Object.isFrozen(parsed.actions[0]), true)
})

test('v3 replay is deterministic, reports public checkpoints and keeps the source unavailable', () => {
  const input = plan([start, choose('budget', 'balanced'), choose('vote', 'submit')])
  const first = runSimulation2(input)
  const second = runSimulation2(input)
  assert.deepEqual(first, second)
  assert.equal(first.source, 'unavailable')
  assert.equal(first.status, 'paused')
  assert.equal(first.trace.length, 3)
  assert.deepEqual(first.trace.map((entry) => entry.operationId), ['op:0001', 'op:0002', 'op:0003'])
  assert.equal(first.trace.every((entry) => /^MVP-[A-F0-9]{8}$/.test(entry.checkpoint)), true)
  assert.equal(first.projection?.operationId, 'op:0003')
})

test('v3 replay retains only accepted trace entries when a Worker command is rejected', () => {
  const report = runSimulation2(plan([start, choose('budget', 'balanced'), choose('advance', 'day')]))
  assert.equal(report.status, 'rejected')
  assert.equal(report.trace.length, 2)
  assert.equal(report.failure?.index, 2)
  assert.equal(report.failure?.code, 'COMMAND_REJECTED')
  assert.equal(report.projection?.operationId, 'op:0002')
})

test('v3 parser rejects a getter without evaluating it and leaves plan1 unrelated', () => {
  let reads = 0
  const hostile = plan()
  Object.defineProperty(hostile, 'origin', { enumerable: true, get() { reads += 1; throw new Error('getter') } })
  let rejected = false
  try { parseSimulationPlan2(hostile) } catch (error) { rejected = error instanceof TypeError && /Invalid expanded simulation plan/.test(error.message) }
  assert.equal(rejected, true)
  assert.equal(reads, 0)
  const legacy: SimulationPlan2 | unknown = plan()
  assert.equal((legacy as { schemaVersion: number }).schemaVersion, 2)
})
