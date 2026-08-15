import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applyCommand,
  createInitialState,
  createSnapshot,
  validateInvariants,
  type EngineCommand,
} from '../../packages/engine-core/src/index.ts'

const commands: readonly EngineCommand[] = [
  { type: 'advance', unit: 'day', amount: 3 },
  { type: 'adjust-treasury', delta: 125 },
  { type: 'advance', unit: 'month', amount: 2 },
  { type: 'set-paused', paused: true },
  { type: 'set-paused', paused: false },
]

function replay(seed: number) {
  let state = createInitialState(seed, '2025-01-31')
  for (const command of commands) {
    const result = applyCommand(state, command)
    assert.equal(result.accepted, true)
    state = result.state
  }
  return createSnapshot(state)
}

test('engine snapshot is deterministic for the same seed and command log', () => {
  const first = replay(0x26)
  const second = replay(0x26)

  assert.deepEqual(second, first)
  assert.equal(first.schemaVersion, 3)
  assert.deepEqual(first.state, {
    schemaVersion: 3,
    seed: 0x26,
    date: '2025-04-03',
    dayIndex: 62,
    paused: false,
    treasury: 125,
    phase: 'briefing',
    scenario: {
      schemaVersion: 1,
      kind: 'fictional-scenario-pack',
      scenarioId: 'scenario:synthetic-republic',
      title: 'Synthetic Republic — negotiation test scenario',
      evidence: 'synthetic-test',
      role: {
        roleId: 'role:reform-mandate',
        label: 'Fictional reform mandate',
        evidence: 'simulated',
      },
      totalSeats: 100,
      parties: [
        {
          partyId: 'party:river',
          label: 'River Alliance (fictional)',
          seats: 40,
          evidence: 'simulated',
        },
        {
          partyId: 'party:harbor',
          label: 'Harbor Forum (fictional)',
          seats: 35,
          evidence: 'simulated',
        },
        {
          partyId: 'party:orchard',
          label: 'Orchard League (fictional)',
          seats: 25,
          evidence: 'simulated',
        },
      ],
    },
    negotiation: {
      status: 'idle',
    },
  })
  assert.equal(
    first.hashInput,
    '{"schemaVersion":3,"seed":38,"date":"2025-04-03","dayIndex":62,"paused":false,"treasury":125,"phase":"briefing","scenario":{"schemaVersion":1,"kind":"fictional-scenario-pack","scenarioId":"scenario:synthetic-republic","title":"Synthetic Republic — negotiation test scenario","evidence":"synthetic-test","role":{"roleId":"role:reform-mandate","label":"Fictional reform mandate","evidence":"simulated"},"totalSeats":100,"parties":[{"partyId":"party:river","label":"River Alliance (fictional)","seats":40,"evidence":"simulated"},{"partyId":"party:harbor","label":"Harbor Forum (fictional)","seats":35,"evidence":"simulated"},{"partyId":"party:orchard","label":"Orchard League (fictional)","seats":25,"evidence":"simulated"}]},"negotiation":{"status":"idle"}}',
  )
  assert.equal(first.hash, 'fnv1a64:c884192fa5655900')
})

test('engine rejects invalid commands without mutating the prior state', () => {
  const state = createInitialState(7)
  const before = createSnapshot(state)
  const result = applyCommand(state, {
    type: 'advance',
    unit: 'hour',
    amount: 1,
  } as never)

  assert.equal(result.accepted, false)
  assert.deepEqual(result.state, state)
  assert.deepEqual(createSnapshot(result.state), before)
  assert.notEqual(result.errors.length, 0)
})

test('engine snapshots require valid invariant state', () => {
  const invalid = {
    ...createInitialState(3),
    treasury: Number.NaN,
  }

  assert.equal(validateInvariants(invalid).valid, false)
  assert.throws(() => createSnapshot(invalid), /Cannot snapshot invalid state/)
})
