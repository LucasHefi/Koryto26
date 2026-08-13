export type UnitDimension = 'currency' | 'goods' | 'labor' | 'energy' | 'count' | 'index'

export interface UnitMetadata {
  readonly code: string
  readonly dimension: UnitDimension
  /** Number of decimal places represented by the integer quantity. */
  readonly scale: number
}

export interface Period {
  readonly cadence: PeriodCadence
  readonly index: number
}

export type PeriodCadence = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly'

export type StockQuantity = number
export type FlowAmount = number

export interface Stock {
  readonly stockId: string
  readonly sector: string
  readonly quantity: StockQuantity
  readonly unit: UnitMetadata
}

export type FlowKind =
  | 'transfer'
  | 'tax'
  | 'wage'
  | 'consumption'
  | 'investment'
  | 'government-spending'
  | 'benefit'
  | 'other'

export interface Flow {
  readonly id: string
  readonly period: Period
  readonly stockId: string
  readonly fromSector: string
  readonly toSector: string
  readonly amount: FlowAmount
  readonly unit: UnitMetadata
  readonly kind: FlowKind
}

export interface PeriodAggregate {
  readonly period: Period
  readonly unit: UnitMetadata
  readonly flows: readonly Flow[]
  readonly total: number
}

export interface SectorAccount {
  readonly stockId: string
  readonly sector: string
  readonly unit: UnitMetadata
  readonly opening: number
  readonly inflows: number
  readonly outflows: number
  readonly net: number
  readonly closing: number
}

export interface UnitTotal {
  readonly unit: UnitMetadata
  readonly quantity: number
}

export interface StockConservationCheck {
  readonly unit: UnitMetadata
  readonly before: number
  readonly after: number
  readonly holds: boolean
}

export interface GovernmentBalanceCheck {
  readonly revenue: number
  readonly expenditure: number
  readonly balance: number
  readonly holds: boolean
}

export interface InvariantIssue {
  readonly code: 'STOCK_CONSERVATION' | 'SECTOR_ACCOUNT' | 'GOVERNMENT_BALANCE' | 'ORDERING'
  readonly message: string
}

export interface SectorAccountCheck {
  readonly stockId: string
  readonly sector: string
  readonly holds: boolean
}

export interface InvariantReport {
  readonly valid: boolean
  readonly stockConservation: readonly StockConservationCheck[]
  readonly sectorAccounts: readonly SectorAccountCheck[]
  readonly governmentBalance: readonly GovernmentBalanceCheck[]
  readonly ordering: {
    readonly holds: boolean
    readonly issueCount: number
  }
  readonly issues: readonly InvariantIssue[]
}

export interface SimulationResult {
  readonly openingStocks: readonly Stock[]
  readonly stocks: readonly Stock[]
  readonly flows: readonly Flow[]
  readonly periods: readonly PeriodAggregate[]
  readonly accounts: readonly SectorAccount[]
  readonly totalByUnit: readonly UnitTotal[]
}

const VALID_DIMENSIONS: readonly UnitDimension[] = [
  'currency',
  'goods',
  'labor',
  'energy',
  'count',
  'index',
]
const VALID_CADENCES: readonly PeriodCadence[] = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']
const VALID_FLOW_KINDS: readonly FlowKind[] = [
  'transfer',
  'tax',
  'wage',
  'consumption',
  'investment',
  'government-spending',
  'benefit',
  'other',
]
const GOVERNMENT_SECTOR = 'government'
const INTEGER_MAX = Number.MAX_SAFE_INTEGER

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function requireNonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${field} must be a non-empty string`)
  }
  return value
}

function requireSafeInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new RangeError(`${field} must be a safe integer`)
  }
  return value
}

function requireNonNegativeInteger(value: unknown, field: string): number {
  const integer = requireSafeInteger(value, field)
  if (integer < 0) throw new RangeError(`${field} must not be negative`)
  return integer
}

function addSafe(left: number, right: number, field: string): number {
  const result = left + right
  if (!Number.isSafeInteger(result) || Math.abs(result) > INTEGER_MAX) {
    throw new RangeError(`${field} exceeds safe integer range`)
  }
  return result
}

function unitKey(unit: UnitMetadata): string {
  return `${unit.code}|${unit.dimension}|${unit.scale}`
}

function sameUnit(left: UnitMetadata, right: UnitMetadata): boolean {
  return unitKey(left) === unitKey(right)
}

function validateUnit(value: unknown, field: string): UnitMetadata {
  if (!isPlainRecord(value)) throw new TypeError(`${field} must be unit metadata`)
  const code = requireNonEmpty(value.code, `${field}.code`)
  if (!VALID_DIMENSIONS.includes(value.dimension as UnitDimension)) {
    throw new RangeError(`${field}.dimension is unknown`)
  }
  const dimension = value.dimension as UnitDimension
  const scale = requireNonNegativeInteger(value.scale, `${field}.scale`)
  if (scale > 18) throw new RangeError(`${field}.scale must be at most 18`)
  return { code, dimension, scale }
}

function validatePeriod(value: unknown, field: string): Period {
  if (!isPlainRecord(value)) throw new TypeError(`${field} must be a period`)
  if (!VALID_CADENCES.includes(value.cadence as PeriodCadence)) {
    throw new RangeError(`${field}.cadence is unknown`)
  }
  return {
    cadence: value.cadence as PeriodCadence,
    index: requireNonNegativeInteger(value.index, `${field}.index`),
  }
}

function validateStock(value: Stock, field: string): Stock {
  if (!isPlainRecord(value)) throw new TypeError(`${field} must be a stock`)
  const stockId = requireNonEmpty(value.stockId, `${field}.stockId`)
  const sector = requireNonEmpty(value.sector, `${field}.sector`)
  const quantity = requireNonNegativeInteger(value.quantity, `${field}.quantity`)
  const unit = validateUnit(value.unit, `${field}.unit`)
  return { stockId, sector, quantity: quantity as StockQuantity, unit }
}

function validateFlow(value: Flow, field: string): Flow {
  if (!isPlainRecord(value)) throw new TypeError(`${field} must be a flow`)
  const id = requireNonEmpty(value.id, `${field}.id`)
  const stockId = requireNonEmpty(value.stockId, `${field}.stockId`)
  const fromSector = requireNonEmpty(value.fromSector, `${field}.fromSector`)
  const toSector = requireNonEmpty(value.toSector, `${field}.toSector`)
  const amount = requireNonNegativeInteger(value.amount, `${field}.amount`)
  const unit = validateUnit(value.unit, `${field}.unit`)
  if (!VALID_FLOW_KINDS.includes(value.kind as FlowKind)) {
    throw new RangeError(`${field}.kind is unknown`)
  }
  return {
    id,
    period: validatePeriod(value.period, `${field}.period`),
    stockId,
    fromSector,
    toSector,
    amount: amount as FlowAmount,
    unit,
    kind: value.kind as FlowKind,
  }
}

function periodCompare(left: Period, right: Period): number {
  return left.index - right.index
}

function flowCompare(left: Flow, right: Flow): number {
  return periodCompare(left.period, right.period) || left.id.localeCompare(right.id)
}

function stockKey(stockId: string, sector: string): string {
  return `${stockId}|${sector}`
}

function requireCompatibleFlowUnit(flow: Flow, unit: UnitMetadata): void {
  if (!sameUnit(flow.unit, unit)) {
    throw new RangeError(`Flow ${flow.id} unit does not match stock ${flow.stockId}`)
  }
}

export function createUnitMetadata(input: {
  readonly code: string
  readonly dimension: UnitDimension
  readonly scale: number
}): UnitMetadata {
  return validateUnit(input, 'unit')
}

export function isUnitDimension(value: unknown): value is UnitDimension {
  return VALID_DIMENSIONS.includes(value as UnitDimension)
}

export function isPeriodCadence(value: unknown): value is PeriodCadence {
  return VALID_CADENCES.includes(value as PeriodCadence)
}

export function aggregateFlows(flows: readonly Flow[]): readonly PeriodAggregate[] {
  const checked = flows.map((flow, index) => validateFlow(flow, `flows[${index}]`))
  const seenIds = new Set<string>()
  let cadence: PeriodCadence | undefined
  for (const flow of checked) {
    if (seenIds.has(flow.id)) throw new RangeError(`Duplicate flow id '${flow.id}'`)
    seenIds.add(flow.id)
    if (cadence === undefined) cadence = flow.period.cadence
    else if (cadence !== flow.period.cadence) throw new RangeError('All flows must use one cadence')
  }

  const ordered = [...checked].sort(flowCompare)
  const aggregates: PeriodAggregate[] = []
  for (const flow of ordered) {
    const previous = aggregates[aggregates.length - 1]
    if (previous === undefined || previous.period.index !== flow.period.index) {
      aggregates.push({ period: flow.period, unit: flow.unit, flows: [flow], total: flow.amount })
      continue
    }
    if (!sameUnit(previous.unit, flow.unit)) throw new RangeError('All flows must use one unit')
    aggregates[aggregates.length - 1] = {
      period: previous.period,
      unit: previous.unit,
      flows: [...previous.flows, flow],
      total: addSafe(previous.total, flow.amount, `period ${flow.period.index} total`),
    }
  }
  return aggregates
}

export function simulateStockFlow(
  initialStocks: readonly Stock[],
  flows: readonly Flow[],
): SimulationResult {
  const openingStocks = initialStocks
    .map((stock, index) => validateStock(stock, `stocks[${index}]`))
    .sort((left, right) => stockKey(left.stockId, left.sector).localeCompare(stockKey(right.stockId, right.sector)))
  const seenStocks = new Set<string>()
  const unitsByStock = new Map<string, UnitMetadata>()
  for (const stock of openingStocks) {
    const key = stockKey(stock.stockId, stock.sector)
    if (seenStocks.has(key)) throw new RangeError(`Duplicate stock '${key}'`)
    seenStocks.add(key)
    const knownUnit = unitsByStock.get(stock.stockId)
    if (knownUnit !== undefined && !sameUnit(knownUnit, stock.unit)) {
      throw new RangeError(`Stock ${stock.stockId} has incompatible units`)
    }
    unitsByStock.set(stock.stockId, stock.unit)
  }
  if (openingStocks.length === 0 && flows.length > 0) {
    throw new RangeError('At least one stock is required when flows are provided')
  }

  const periods = aggregateFlows(flows)
  const orderedFlows = periods.reduce<Flow[]>((all, period) => all.concat(period.flows), [])
  const quantities = new Map<string, number>()
  const outputStocks = openingStocks.map((stock) => {
    quantities.set(stockKey(stock.stockId, stock.sector), stock.quantity)
    return stock
  })
  const accountsByKey = new Map<string, { stock: Stock; inflows: number; outflows: number }>()
  for (const stock of openingStocks) {
    accountsByKey.set(stockKey(stock.stockId, stock.sector), { stock, inflows: 0, outflows: 0 })
  }

  for (const flow of orderedFlows) {
    const knownUnit = unitsByStock.get(flow.stockId)
    if (knownUnit === undefined) throw new RangeError(`Flow ${flow.id} references unknown stock ${flow.stockId}`)
    requireCompatibleFlowUnit(flow, knownUnit)
    for (const sector of [flow.fromSector, flow.toSector]) {
      const key = stockKey(flow.stockId, sector)
      if (!quantities.has(key)) {
        quantities.set(key, 0)
        const zeroStock: Stock = {
          stockId: flow.stockId,
          sector,
          quantity: 0 as StockQuantity,
          unit: knownUnit,
        }
        outputStocks.push(zeroStock)
        accountsByKey.set(key, { stock: zeroStock, inflows: 0, outflows: 0 })
      }
    }

    const sourceKey = stockKey(flow.stockId, flow.fromSector)
    const destinationKey = stockKey(flow.stockId, flow.toSector)
    quantities.set(sourceKey, addSafe(quantities.get(sourceKey) ?? 0, -flow.amount, `stock ${sourceKey}`))
    quantities.set(destinationKey, addSafe(quantities.get(destinationKey) ?? 0, flow.amount, `stock ${destinationKey}`))
    const sourceAccount = accountsByKey.get(sourceKey)
    const destinationAccount = accountsByKey.get(destinationKey)
    if (sourceAccount === undefined || destinationAccount === undefined) {
      throw new Error('Internal account construction error')
    }
    sourceAccount.outflows = addSafe(sourceAccount.outflows, flow.amount, `account ${flow.fromSector} outflows`)
    destinationAccount.inflows = addSafe(destinationAccount.inflows, flow.amount, `account ${flow.toSector} inflows`)
  }

  const stocks = outputStocks.map((stock) => ({
    ...stock,
    quantity: (quantities.get(stockKey(stock.stockId, stock.sector)) ?? stock.quantity) as StockQuantity,
  })).sort((left, right) => stockKey(left.stockId, left.sector).localeCompare(stockKey(right.stockId, right.sector)))
  const accounts = [...accountsByKey.values()].map(({ stock, inflows, outflows }) => ({
    stockId: stock.stockId,
    sector: stock.sector,
    unit: stock.unit,
    opening: stock.quantity,
    inflows,
    outflows,
    net: addSafe(inflows, -outflows, `account ${stock.sector} net`),
    closing: quantities.get(stockKey(stock.stockId, stock.sector)) ?? stock.quantity,
  })).sort((left, right) => stockKey(left.stockId, left.sector).localeCompare(stockKey(right.stockId, right.sector)))

  const totalByUnitMap = new Map<string, UnitTotal>()
  for (const stock of stocks) {
    const key = unitKey(stock.unit)
    const previous = totalByUnitMap.get(key)
    totalByUnitMap.set(key, {
      unit: stock.unit,
      quantity: addSafe(previous?.quantity ?? 0, stock.quantity, `total ${stock.unit.code}`),
    })
  }

  return {
    openingStocks,
    stocks,
    flows: orderedFlows,
    periods,
    accounts,
    totalByUnit: [...totalByUnitMap.values()].sort((left, right) => unitKey(left.unit).localeCompare(unitKey(right.unit))),
  }
}

export function governmentBalanceIdentity(
  accounts: readonly SectorAccount[],
  governmentSector = GOVERNMENT_SECTOR,
): GovernmentBalanceCheck {
  let revenue = 0
  let expenditure = 0
  for (const account of accounts) {
    if (account.sector !== governmentSector) continue
    revenue = addSafe(revenue, account.inflows, 'government revenue')
    expenditure = addSafe(expenditure, account.outflows, 'government expenditure')
  }
  const balance = addSafe(revenue, -expenditure, 'government balance')
  return { revenue, expenditure, balance, holds: balance === revenue - expenditure }
}

export function invariantReport(result: SimulationResult, governmentSector = GOVERNMENT_SECTOR): InvariantReport {
  const before = new Map<string, { unit: UnitMetadata; quantity: number }>()
  const after = new Map<string, { unit: UnitMetadata; quantity: number }>()
  for (const stock of result.openingStocks) {
    const key = unitKey(stock.unit)
    const prior = before.get(key)
    before.set(key, { unit: stock.unit, quantity: addSafe(prior?.quantity ?? 0, stock.quantity, `opening ${stock.unit.code}`) })
  }
  for (const stock of result.stocks) {
    const key = unitKey(stock.unit)
    const prior = after.get(key)
    after.set(key, { unit: stock.unit, quantity: addSafe(prior?.quantity ?? 0, stock.quantity, `closing ${stock.unit.code}`) })
  }
  const conservationKeys = [...new Set([...before.keys(), ...after.keys()])].sort()
  const stockConservation = conservationKeys.map((key) => {
    const opening = before.get(key)
    const closing = after.get(key)
    const beforeQuantity = opening?.quantity ?? 0
    const afterQuantity = closing?.quantity ?? 0
    return {
      unit: opening?.unit ?? closing?.unit as UnitMetadata,
      before: beforeQuantity,
      after: afterQuantity,
      holds: beforeQuantity === afterQuantity,
    }
  })

  const government = governmentBalanceIdentity(result.accounts, governmentSector)
  const sectorAccounts = result.accounts.map((account) => ({
    stockId: account.stockId,
    sector: account.sector,
    holds: account.closing === account.opening + account.net,
  }))
  const orderingHolds = result.flows.every((flow, index, ordered) => {
    const previous = ordered[index - 1]
    return previous === undefined || flowCompare(previous, flow) <= 0
  })
  const issues: InvariantIssue[] = []
  for (const check of stockConservation) {
    if (!check.holds) issues.push({ code: 'STOCK_CONSERVATION', message: `Stock conservation failed for ${check.unit.code}.` })
  }
  for (const check of sectorAccounts) {
    if (!check.holds) issues.push({ code: 'SECTOR_ACCOUNT', message: `Sector account failed for ${check.stockId}/${check.sector}.` })
  }
  if (!government.holds) issues.push({ code: 'GOVERNMENT_BALANCE', message: 'Government balance identity failed.' })
  if (!orderingHolds) issues.push({ code: 'ORDERING', message: 'Flows are not in deterministic period/id order.' })

  return {
    valid: issues.length === 0,
    stockConservation,
    sectorAccounts,
    governmentBalance: [government],
    ordering: { holds: orderingHolds, issueCount: orderingHolds ? 0 : 1 },
    issues,
  }
}
