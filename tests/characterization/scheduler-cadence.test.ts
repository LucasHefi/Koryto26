import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addDays,
  createScheduler,
  detectDependencyCycle,
  orderSystems,
  type SchedulerSystem,
} from '../../packages/scheduler/src/index.ts'

const systems: readonly SchedulerSystem[] = [
  { id: 'report', cadence: { kind: 'monthly', day: 31 }, after: ['ledger'] },
  { id: 'ledger', cadence: { kind: 'daily' }, after: ['weather'] },
  { id: 'weather', cadence: { kind: 'daily' } },
  { id: 'audit', cadence: { kind: 'monthly', day: 31 }, after: ['ledger'] },
]

test('scheduler order is deterministic and respects dependencies', () => {
  assert.deepEqual(orderSystems(systems).map((system) => system.id), [
    'weather',
    'ledger',
    'report',
    'audit',
  ])
})

test('scheduler reports deterministic dependency cycles', () => {
  const cycle = detectDependencyCycle([
    { id: 'alpha', cadence: { kind: 'daily' }, after: ['gamma'] },
    { id: 'beta', cadence: { kind: 'daily' }, after: ['alpha'] },
    { id: 'gamma', cadence: { kind: 'daily' }, after: ['beta'] },
  ])

  assert.deepEqual(cycle, ['alpha', 'gamma', 'beta', 'alpha'])
  assert.throws(
    () => orderSystems([
      { id: 'alpha', cadence: { kind: 'daily' }, after: ['gamma'] },
      { id: 'beta', cadence: { kind: 'daily' }, after: ['alpha'] },
      { id: 'gamma', cadence: { kind: 'daily' }, after: ['beta'] },
    ]),
    /Dependency cycle detected: alpha -> gamma -> beta -> alpha/,
  )
})

test('all supported cadence kinds produce the current calendar contract', () => {
  const scheduler = createScheduler([
    { id: 'instant', cadence: { kind: 'instant' } },
    { id: 'daily', cadence: { kind: 'daily' } },
    { id: 'weekly', cadence: { kind: 'weekly', weekday: 1 } },
    { id: 'monthly', cadence: { kind: 'monthly', day: 31 } },
    { id: 'quarterly', cadence: { kind: 'quarterly', month: 2, day: 29 } },
    { id: 'annual', cadence: { kind: 'annual', month: 2, day: 29 } },
    { id: 'scheduled', cadence: { kind: 'scheduled', dates: ['2024-02-29', '2024-03-01'] } },
  ])

  const events = scheduler.batch({ from: '2024-01-31', to: '2024-03-02' })
  assert.deepEqual(events.filter((event) => event.systemId !== 'daily').map(({ systemId, date }) => `${date}:${systemId}`), [
    '2024-01-31:instant',
    '2024-01-31:monthly',
    '2024-02-05:weekly',
    '2024-02-12:weekly',
    '2024-02-19:weekly',
    '2024-02-26:weekly',
    '2024-02-29:monthly',
    '2024-02-29:quarterly',
    '2024-02-29:annual',
    '2024-02-29:scheduled',
    '2024-03-01:scheduled',
  ])
})

test('fast-forward is independent of fixed-step and render/FPS cadence', () => {
  const scheduler = createScheduler([
    { id: 'economy', cadence: { kind: 'daily' }, reduce: (value) => value + 1 },
    { id: 'weekly-bonus', cadence: { kind: 'weekly', weekday: 2 }, after: ['economy'], reduce: (value) => value * 2 },
  ])
  const fixed = scheduler.fastForward({ from: '2025-01-01', days: 30, initialValue: 0 })
  const renderAt24 = scheduler.simulate({ from: '2025-01-01', days: 30, framesPerSecond: 24, initialValue: 0 })
  const renderAt144 = scheduler.simulate({ from: '2025-01-01', days: 30, framesPerSecond: 144, initialValue: 0 })

  const repeated = []
  for (let day = 0; day <= 30; day += 1) {
    const date = addDays('2025-01-01', day)
    repeated.push(...scheduler.batch({ from: date, to: date }))
  }

  assert.deepEqual(fixed.events, repeated)
  assert.deepEqual(renderAt24, fixed)
  assert.deepEqual(renderAt144, fixed)
  assert.equal(fixed.value, 213)
})
