import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addDays,
  createScheduler,
  detectDependencyCycle,
  orderSystems,
  type SchedulerSystem,
} from '../src/index.ts'

const systems: readonly SchedulerSystem[] = [
  { id: 'report', cadence: { kind: 'monthly', day: 31 }, after: ['ledger'] },
  { id: 'ledger', cadence: { kind: 'daily' }, after: ['weather'] },
  { id: 'weather', cadence: { kind: 'daily' } },
  { id: 'audit', cadence: { kind: 'monthly', day: 31 }, after: ['ledger'] },
]

test('orders systems topologically while preserving declaration order for ties', () => {
  assert.deepEqual(orderSystems(systems).map((system) => system.id), [
    'weather',
    'ledger',
    'report',
    'audit',
  ])
})

test('reports a deterministic dependency cycle', () => {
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

test('steps all supported calendar cadences deterministically', () => {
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
  assert.deepEqual(events.map(({ systemId, date }) => `${date}:${systemId}`), [
    '2024-01-31:instant',
    '2024-01-31:daily',
    '2024-01-31:monthly',
    '2024-02-01:daily',
    '2024-02-02:daily',
    '2024-02-03:daily',
    '2024-02-04:daily',
    '2024-02-05:daily',
    '2024-02-05:weekly',
    '2024-02-06:daily',
    '2024-02-07:daily',
    '2024-02-08:daily',
    '2024-02-09:daily',
    '2024-02-10:daily',
    '2024-02-11:daily',
    '2024-02-12:daily',
    '2024-02-12:weekly',
    '2024-02-13:daily',
    '2024-02-14:daily',
    '2024-02-15:daily',
    '2024-02-16:daily',
    '2024-02-17:daily',
    '2024-02-18:daily',
    '2024-02-19:daily',
    '2024-02-19:weekly',
    '2024-02-20:daily',
    '2024-02-21:daily',
    '2024-02-22:daily',
    '2024-02-23:daily',
    '2024-02-24:daily',
    '2024-02-25:daily',
    '2024-02-26:daily',
    '2024-02-26:weekly',
    '2024-02-27:daily',
    '2024-02-28:daily',
    '2024-02-29:daily',
    '2024-02-29:monthly',
    '2024-02-29:quarterly',
    '2024-02-29:annual',
    '2024-02-29:scheduled',
    '2024-03-01:daily',
    '2024-03-01:scheduled',
    '2024-03-02:daily',
  ])
})

test('monthly, quarterly, and annual dates use deterministic end-of-month capping', () => {
  const scheduler = createScheduler([
    { id: 'monthly', cadence: { kind: 'monthly', day: 31 } },
    { id: 'quarterly', cadence: { kind: 'quarterly', month: 1, day: 31 } },
    { id: 'annual', cadence: { kind: 'annual', month: 2, day: 29 } },
  ])

  assert.deepEqual(
    scheduler.batch({ from: '2023-01-31', to: '2024-03-01' }).map(({ systemId, date }) => `${date}:${systemId}`),
    [
      '2023-01-31:monthly',
      '2023-01-31:quarterly',
      '2023-02-28:monthly',
      '2023-02-28:annual',
      '2023-03-31:monthly',
      '2023-04-30:monthly',
      '2023-04-30:quarterly',
      '2023-05-31:monthly',
      '2023-06-30:monthly',
      '2023-07-31:monthly',
      '2023-07-31:quarterly',
      '2023-08-31:monthly',
      '2023-09-30:monthly',
      '2023-10-31:monthly',
      '2023-10-31:quarterly',
      '2023-11-30:monthly',
      '2023-12-31:monthly',
      '2024-01-31:monthly',
      '2024-01-31:quarterly',
      '2024-02-29:monthly',
      '2024-02-29:annual',
    ],
  )
})

test('fast-forward is equal to repeated fixed-step batches', () => {
  const systemsForReplay: readonly SchedulerSystem[] = [
    { id: 'root', cadence: { kind: 'daily' } },
    { id: 'child', cadence: { kind: 'weekly', weekday: 5 }, after: ['root'] },
  ]
  const scheduler = createScheduler(systemsForReplay)
  const fastForward = scheduler.fastForward({ from: '2025-01-01', days: 45 })
  const repeated = []
  for (let day = 0; day <= 45; day += 1) {
    const date = addDays('2025-01-01', day)
    repeated.push(...scheduler.batch({ from: date, to: date }))
  }

  assert.deepEqual(fastForward.events, repeated)
  assert.equal(fastForward.to, '2025-02-15')
})

test('event order and accumulated result do not depend on render/FPS stepping', () => {
  const scheduler = createScheduler([
    { id: 'economy', cadence: { kind: 'daily' }, reduce: (value) => value + 1 },
    { id: 'weekly-bonus', cadence: { kind: 'weekly', weekday: 2 }, after: ['economy'], reduce: (value) => value * 2 },
  ])
  const fixed = scheduler.fastForward({ from: '2025-01-01', days: 30, initialValue: 0 })
  const renderAt24 = scheduler.simulate({ from: '2025-01-01', days: 30, framesPerSecond: 24, initialValue: 0 })
  const renderAt144 = scheduler.simulate({ from: '2025-01-01', days: 30, framesPerSecond: 144, initialValue: 0 })

  assert.deepEqual(renderAt24, fixed)
  assert.deepEqual(renderAt144, fixed)
  assert.equal(fixed.value, 213)
  assert.deepEqual(fixed.events, renderAt24.events)
})

test('rejects invalid scheduled dates and missing dependencies', () => {
  assert.throws(
    () => createScheduler([{ id: 'bad', cadence: { kind: 'scheduled', dates: ['2025-02-30'] } }]),
    /invalid ISO date/,
  )
  assert.throws(
    () => createScheduler([{ id: 'child', cadence: { kind: 'daily' }, after: ['missing'] }]),
    /unknown dependency: missing/,
  )
})
