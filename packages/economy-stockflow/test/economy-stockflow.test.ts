import assert from 'node:assert/strict'
import test from 'node:test'

import {
  aggregateFlows,
  createUnitMetadata,
  governmentBalanceIdentity,
  invariantReport,
  simulateStockFlow,
  type Flow,
  type Stock,
} from '../src/index.ts'

const money = createUnitMetadata({ code: 'CZK-minor', dimension: 'currency', scale: 2 })
const otherMoney = createUnitMetadata({ code: 'EUR-minor', dimension: 'currency', scale: 2 })
const households = 'households'
const firms = 'firms'
const government = 'government'

function stock(stockId: string, sector: string, quantity: number): Stock {
  return { stockId, sector, quantity, unit: money }
}

function flow(
  id: string,
  periodIndex: number,
  fromSector: string,
  toSector: string,
  amount: number,
  kind: Flow['kind'] = 'transfer',
): Flow {
  return {
    id,
    period: { cadence: 'monthly', index: periodIndex },
    stockId: 'money',
    fromSector,
    toSector,
    amount,
    unit: money,
    kind,
  }
}

test('integer unit metadata is explicit and invalid dimensions/amounts are rejected', () => {
  assert.equal(money.dimension, 'currency')
  assert.equal(money.scale, 2)
  assert.throws(
    () => createUnitMetadata({ code: 'mystery', dimension: 'unknown' as never, scale: 2 }),
    /dimension/i,
  )
  assert.throws(
    () => createUnitMetadata({ code: 'CZK', dimension: 'currency', scale: -1 }),
    /scale/i,
  )
  assert.throws(
    () => simulateStockFlow([stock('money', households, 100)], [flow('bad', 0, households, firms, -1)]),
    /amount|negative/i,
  )
})

test('flows conserve stocks and produce sector accounts in deterministic order', () => {
  const initial = [stock('money', households, 100), stock('money', firms, 0)]
  const result = simulateStockFlow(initial, [flow('wage', 0, firms, households, 40)])

  assert.deepEqual(result.stocks, [stock('money', firms, -40), stock('money', households, 140)])
  assert.equal(result.totalByUnit[0]?.quantity, 100)
  assert.equal(result.accounts[0]?.inflows, 0)
  assert.equal(result.accounts[1]?.inflows, 40)
  assert.equal(result.accounts[1]?.net, 40)
  assert.equal(result.accounts[0]?.outflows, 40)
  assert.equal(result.accounts[0]?.net, -40)
})

test('period aggregation is cadence-aware, sorted, and independent of input ordering', () => {
  const flows = [flow('p2-b', 2, households, firms, 3), flow('p1', 1, firms, households, 7), flow('p2-a', 2, firms, households, 5)]
  const aggregate = aggregateFlows([...flows].reverse())

  assert.deepEqual(aggregate.map((period) => period.period), [
    { cadence: 'monthly', index: 1 },
    { cadence: 'monthly', index: 2 },
  ])
  assert.deepEqual(aggregate.map((period) => period.total), [7, 8])
  assert.deepEqual(aggregate[1]?.flows.map((item) => item.id), ['p2-a', 'p2-b'])
  assert.throws(
    () => aggregateFlows([flow('monthly', 0, households, firms, 1), { ...flow('quarterly', 0, households, firms, 1), period: { cadence: 'quarterly', index: 0 } }]),
    /cadence/i,
  )
  assert.throws(
    () => aggregateFlows([flow('czk', 0, households, firms, 1), { ...flow('eur', 0, households, firms, 1), unit: otherMoney }]),
    /unit|stock/i,
  )
})

test('unknown flow stocks are rejected rather than creating an untracked dimension', () => {
  assert.throws(
    () => simulateStockFlow([stock('money', households, 100)], [{ ...flow('unknown', 0, households, firms, 1), stockId: 'unknown-stock' }]),
    /unknown stock/i,
  )
})

test('simulation result is independent of initial stock insertion order', () => {
  const initial = [stock('money', households, 100), stock('money', firms, 50)]
  const flows = [flow('wage', 0, firms, households, 40)]

  const forward = simulateStockFlow(initial, flows)
  const reversed = simulateStockFlow([...initial].reverse(), flows)

  assert.deepEqual(reversed, forward)
})

test('government identity and invariant report expose accounting failures', () => {
  const initial = [
    stock('money', households, 100),
    stock('money', firms, 50),
    stock('money', government, 0),
  ]
  const flows = [
    flow('tax', 0, households, government, 10, 'tax'),
    flow('spend', 0, government, firms, 7, 'government-spending'),
  ]
  const result = simulateStockFlow(initial, flows)
  const identity = governmentBalanceIdentity(result.accounts)
  const report = invariantReport(result)

  assert.deepEqual(identity, { revenue: 10, expenditure: 7, balance: 3, holds: true })
  assert.equal(report.valid, true)
  assert.equal(report.stockConservation[0]?.holds, true)
  assert.equal(report.governmentBalance[0]?.holds, true)
  assert.equal(report.sectorAccounts.every((check) => check.holds), true)
})
