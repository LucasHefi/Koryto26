/**
 * Pure fixed-point macro projection over explicit stock-flow inputs.
 *
 * This package provides transparent accounting mechanics and explanatory events;
 * it makes no claim of historical calibration.
 */

export const BASIS_POINTS_PER_UNIT = 10_000 as const;
export const MAX_SAFE_INTEGER = 9_007_199_254_740_991 as const;

export type BasisPoints = number & { readonly __unit: 'basis-points' };
export type Amount = number & { readonly __unit: 'amount' };
export type SignedAmount = number & { readonly __unit: 'signed-amount' };
export type SafeInteger = number & { readonly __unit: 'safe-integer' };

export type MacroErrorCode =
  | 'INVALID_INPUT'
  | 'RATE_OUT_OF_BOUNDS'
  | 'ARITHMETIC_OVERFLOW';

export interface MacroError {
  readonly code: MacroErrorCode;
  readonly message: string;
  readonly path?: string;
}

export type MacroResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: MacroError };

export interface StockFlowInputs {
  /** People in the labor-force stock for this period. */
  readonly laborForce: Amount;
  /** Employed people in the labor-force stock for this period. */
  readonly employed: Amount;
  /** Taxable nominal flow/base supplied by the stock-flow layer. */
  readonly taxBase: Amount;
  /** Debt stock at the start of the period. */
  readonly openingDebt: Amount;
  /** Baseline public-spending flow before the proposal. */
  readonly baseGovernmentSpending: Amount;
  /** Exchange-rate index in fixed-point basis points (10,000 = 1.0). */
  readonly previousExchangeRateBps: BasisPoints;
}

export interface MacroFlows {
  /** Nominal money-growth flow, in signed basis points. */
  readonly moneyGrowthBps: BasisPoints;
  /** Real-output growth flow, in signed basis points. */
  readonly realOutputGrowthBps: BasisPoints;
  /** Wage-growth flow, in signed basis points. */
  readonly wageGrowthBps: BasisPoints;
  /** Domestic policy rate, in basis points. */
  readonly policyRateBps: BasisPoints;
  /** External reference policy rate, in basis points. */
  readonly externalPolicyRateBps: BasisPoints;
}

export interface LaggedMacroInputs {
  /** Prior-period inflation used as an explicit lagged driver. */
  readonly inflationBps: BasisPoints;
  /** Prior-period unemployment used to smooth the labor-market projection. */
  readonly unemploymentBps: BasisPoints;
  /** Prior-period exchange-rate change, in signed basis points. */
  readonly exchangeRateChangeBps: BasisPoints;
}

export interface MacroProposals {
  /** Proposed effective tax rate, in basis points. */
  readonly taxRateBps: BasisPoints;
  /** Proposed change to baseline government spending. */
  readonly spendingChange: SignedAmount;
}

export interface MacroInput {
  readonly period: SafeInteger;
  readonly stockFlow: StockFlowInputs;
  readonly flows: MacroFlows;
  readonly lagged: LaggedMacroInputs;
  readonly proposals: MacroProposals;
}

export interface LaborMarketProjection {
  readonly laborForce: Amount;
  readonly employed: Amount;
  readonly unemployed: Amount;
  readonly measuredUnemploymentBps: BasisPoints;
  readonly unemploymentBps: BasisPoints;
}

export interface FiscalProjection {
  readonly taxRateBps: BasisPoints;
  readonly taxBase: Amount;
  readonly taxRevenue: Amount;
  readonly baseGovernmentSpending: Amount;
  readonly spendingChange: SignedAmount;
  readonly spending: Amount;
}

export interface DebtProjection {
  readonly openingDebt: Amount;
  readonly spending: Amount;
  readonly taxRevenue: Amount;
  readonly interestRateBps: BasisPoints;
  readonly interestExpense: Amount;
  readonly closingDebt: Amount;
}

export interface ExchangeRateProjection {
  readonly openingRateBps: BasisPoints;
  readonly changeBps: BasisPoints;
  readonly closingRateBps: BasisPoints;
}

export type MacroEvent =
  | InflationExplainedEvent
  | LaborMarketExplainedEvent
  | TaxProposalEvent
  | SpendingProposalEvent
  | DebtIdentityEvent
  | ExchangeRateExplainedEvent;

export interface MacroEventBase {
  readonly sequence: SafeInteger;
  readonly period: SafeInteger;
  readonly explanation: string;
}

export interface InflationExplainedEvent extends MacroEventBase {
  readonly type: 'inflation-explained';
  readonly inflationBps: BasisPoints;
  readonly laggedInflationBps: BasisPoints;
  readonly moneyGrowthBps: BasisPoints;
  readonly realOutputGrowthBps: BasisPoints;
  readonly wageGrowthBps: BasisPoints;
}

export interface LaborMarketExplainedEvent extends MacroEventBase {
  readonly type: 'labor-market-explained';
  readonly laborForce: Amount;
  readonly employed: Amount;
  readonly unemployed: Amount;
  readonly measuredUnemploymentBps: BasisPoints;
  readonly unemploymentBps: BasisPoints;
  readonly laggedUnemploymentBps: BasisPoints;
}

export interface TaxProposalEvent extends MacroEventBase {
  readonly type: 'tax-proposal';
  readonly taxRateBps: BasisPoints;
  readonly taxBase: Amount;
  readonly taxRevenue: Amount;
}

export interface SpendingProposalEvent extends MacroEventBase {
  readonly type: 'spending-proposal';
  readonly baseGovernmentSpending: Amount;
  readonly spendingChange: SignedAmount;
  readonly spending: Amount;
}

export interface DebtIdentityEvent extends MacroEventBase {
  readonly type: 'debt-identity';
  readonly openingDebt: Amount;
  readonly spending: Amount;
  readonly taxRevenue: Amount;
  readonly interestExpense: Amount;
  readonly closingDebt: Amount;
  readonly identity: 'closingDebt = openingDebt + spending - taxRevenue + interestExpense';
}

export interface ExchangeRateExplainedEvent extends MacroEventBase {
  readonly type: 'exchange-rate-explained';
  readonly openingRateBps: BasisPoints;
  readonly changeBps: BasisPoints;
  readonly closingRateBps: BasisPoints;
  readonly domesticPolicyRateBps: BasisPoints;
  readonly externalPolicyRateBps: BasisPoints;
  readonly inflationBps: BasisPoints;
}

export interface MacroProjection {
  readonly period: SafeInteger;
  readonly inflationBps: BasisPoints;
  readonly laborMarket: LaborMarketProjection;
  readonly unemploymentBps: BasisPoints;
  readonly fiscal: FiscalProjection;
  readonly taxRevenue: Amount;
  readonly spending: Amount;
  readonly debt: DebtProjection;
  readonly exchangeRate: ExchangeRateProjection;
  readonly exchangeRateBps: BasisPoints;
  readonly events: readonly MacroEvent[];
}

type UnknownRecord = { readonly [key: string]: unknown };

function isPlainRecord(value: unknown): value is UnknownRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isSafeInteger(value);
}

function isBasisPointsValue(value: unknown): value is BasisPoints {
  return isSafeInteger(value);
}

function isAmountValue(value: unknown): value is Amount {
  return isSafeInteger(value) && value >= 0;
}

function isSignedAmountValue(value: unknown): value is SignedAmount {
  return isSafeInteger(value);
}

function isSafeIntegerValue(value: unknown): value is SafeInteger {
  return isSafeInteger(value) && value > 0;
}

function invalid(message: string, path: string): MacroResult<never> {
  return { ok: false, error: { code: 'INVALID_INPUT', message, path } };
}

function rateOutOfBounds(message: string, path: string): MacroResult<never> {
  return { ok: false, error: { code: 'RATE_OUT_OF_BOUNDS', message, path } };
}

function overflow(message: string, path?: string): MacroResult<never> {
  return {
    ok: false,
    error: path === undefined
      ? { code: 'ARITHMETIC_OVERFLOW', message }
      : { code: 'ARITHMETIC_OVERFLOW', message, path },
  };
}

function readRecord(
  parent: UnknownRecord,
  key: string,
  path: string,
  allowedKeys: readonly string[],
): MacroResult<UnknownRecord> {
  const value = parent[key];
  if (!isPlainRecord(value)) return invalid('Expected a plain object.', path);
  const allowed = new Set(allowedKeys);
  const unknownKey = Object.keys(value).find((candidate) => !allowed.has(candidate));
  return unknownKey === undefined
    ? { ok: true, value }
    : invalid(`Unknown field ${unknownKey}.`, `${path}.${unknownKey}`);
}

function readSafeInteger(parent: UnknownRecord, key: string, path: string): MacroResult<SafeInteger> {
  const value = parent[key];
  return isSafeIntegerValue(value)
    ? { ok: true, value: value as SafeInteger }
    : invalid('Expected a positive safe integer.', `${path}.${key}`);
}

function readAmount(parent: UnknownRecord, key: string, path: string): MacroResult<Amount> {
  const value = parent[key];
  return isAmountValue(value)
    ? { ok: true, value: value as Amount }
    : invalid('Expected a non-negative safe integer amount.', `${path}.${key}`);
}

function readSignedAmount(parent: UnknownRecord, key: string, path: string): MacroResult<SignedAmount> {
  const value = parent[key];
  return isSignedAmountValue(value)
    ? { ok: true, value: value as SignedAmount }
    : invalid('Expected a signed safe integer amount.', `${path}.${key}`);
}

function readBasisPoints(parent: UnknownRecord, key: string, path: string): MacroResult<BasisPoints> {
  const value = parent[key];
  return isBasisPointsValue(value)
    ? { ok: true, value: value as BasisPoints }
    : invalid('Expected a safe integer basis-point value.', `${path}.${key}`);
}

function requireRate(
  parent: UnknownRecord,
  key: string,
  path: string,
  minimum: number,
  maximum: number,
): MacroResult<BasisPoints> {
  const value = readBasisPoints(parent, key, path);
  if (value.ok === false) return value;
  if (value.value < minimum || value.value > maximum) {
    return rateOutOfBounds(
      `Basis-point rate must be between ${minimum} and ${maximum}.`,
      `${path}.${key}`,
    );
  }
  return value;
}

function clampRate(value: number): BasisPoints {
  return Math.max(0, Math.min(BASIS_POINTS_PER_UNIT, value)) as BasisPoints;
}

function toBigInt(value: number): bigint {
  return BigInt(value);
}

function fromBigInt(value: bigint, path?: string): MacroResult<number> {
  if (value < BigInt(Number.MIN_SAFE_INTEGER) || value > BigInt(MAX_SAFE_INTEGER)) {
    return overflow('Calculated value exceeds the safe integer range.', path);
  }
  return { ok: true, value: Number(value) };
}

function divideFloor(numerator: bigint, denominator: bigint): bigint {
  return numerator / denominator;
}

function divideNearest(numerator: bigint, denominator: bigint): bigint {
  const half = denominator / BigInt(2);
  return (numerator + half) / denominator;
}

function monetaryRate(amountValue: Amount, rate: BasisPoints, path: string): MacroResult<Amount> {
  const calculated = fromBigInt(
    divideFloor(toBigInt(amountValue) * toBigInt(rate), BigInt(BASIS_POINTS_PER_UNIT)),
    path,
  );
  return calculated.ok === false
    ? calculated
    : { ok: true, value: calculated.value as Amount };
}

function rateFromRatio(numerator: bigint, denominator: bigint): MacroResult<BasisPoints> {
  if (denominator <= BigInt(0)) return invalid('Ratio denominator must be positive.', '$');
  const result = fromBigInt(
    divideNearest(numerator * BigInt(BASIS_POINTS_PER_UNIT), denominator),
  );
  return result.ok === false ? result : { ok: true, value: clampRate(result.value) };
}

function validateInput(input: unknown): MacroResult<MacroInput> {
  if (!isPlainRecord(input)) return invalid('MacroInput must be a plain object.', '$');
  const rootKeys = ['period', 'stockFlow', 'flows', 'lagged', 'proposals'] as const;
  const unknownRootKey = Object.keys(input).find((key) => !rootKeys.includes(key as typeof rootKeys[number]));
  if (unknownRootKey !== undefined) return invalid(`Unknown field ${unknownRootKey}.`, `$.${unknownRootKey}`);

  const period = readSafeInteger(input, 'period', '$');
  if (period.ok === false) return period;
  const stockFlow = readRecord(input, 'stockFlow', '$.stockFlow', [
    'laborForce', 'employed', 'taxBase', 'openingDebt', 'baseGovernmentSpending', 'previousExchangeRateBps',
  ]);
  if (stockFlow.ok === false) return stockFlow;
  const flows = readRecord(input, 'flows', '$.flows', [
    'moneyGrowthBps', 'realOutputGrowthBps', 'wageGrowthBps', 'policyRateBps', 'externalPolicyRateBps',
  ]);
  if (flows.ok === false) return flows;
  const lagged = readRecord(input, 'lagged', '$.lagged', ['inflationBps', 'unemploymentBps', 'exchangeRateChangeBps']);
  if (lagged.ok === false) return lagged;
  const proposals = readRecord(input, 'proposals', '$.proposals', ['taxRateBps', 'spendingChange']);
  if (proposals.ok === false) return proposals;

  const laborForce = readAmount(stockFlow.value, 'laborForce', '$.stockFlow');
  if (laborForce.ok === false) return laborForce;
  if (laborForce.value <= 0) return invalid('Labor force must be positive.', '$.stockFlow.laborForce');
  const employed = readAmount(stockFlow.value, 'employed', '$.stockFlow');
  if (employed.ok === false) return employed;
  if (employed.value > laborForce.value) {
    return invalid('Employed people cannot exceed the labor force.', '$.stockFlow.employed');
  }
  const taxBase = readAmount(stockFlow.value, 'taxBase', '$.stockFlow');
  if (taxBase.ok === false) return taxBase;
  const openingDebt = readAmount(stockFlow.value, 'openingDebt', '$.stockFlow');
  if (openingDebt.ok === false) return openingDebt;
  const baseGovernmentSpending = readAmount(stockFlow.value, 'baseGovernmentSpending', '$.stockFlow');
  if (baseGovernmentSpending.ok === false) return baseGovernmentSpending;
  const previousExchangeRateBps = readBasisPoints(stockFlow.value, 'previousExchangeRateBps', '$.stockFlow');
  if (previousExchangeRateBps.ok === false) return previousExchangeRateBps;
  if (previousExchangeRateBps.value <= 0) {
    return invalid('Previous exchange rate must be positive.', '$.stockFlow.previousExchangeRateBps');
  }

  const moneyGrowthBps = requireRate(flows.value, 'moneyGrowthBps', '$.flows', -BASIS_POINTS_PER_UNIT, BASIS_POINTS_PER_UNIT);
  if (moneyGrowthBps.ok === false) return moneyGrowthBps;
  const realOutputGrowthBps = requireRate(flows.value, 'realOutputGrowthBps', '$.flows', -BASIS_POINTS_PER_UNIT, BASIS_POINTS_PER_UNIT);
  if (realOutputGrowthBps.ok === false) return realOutputGrowthBps;
  const wageGrowthBps = requireRate(flows.value, 'wageGrowthBps', '$.flows', -BASIS_POINTS_PER_UNIT, BASIS_POINTS_PER_UNIT);
  if (wageGrowthBps.ok === false) return wageGrowthBps;
  const policyRateBps = requireRate(flows.value, 'policyRateBps', '$.flows', 0, BASIS_POINTS_PER_UNIT);
  if (policyRateBps.ok === false) return policyRateBps;
  const externalPolicyRateBps = requireRate(flows.value, 'externalPolicyRateBps', '$.flows', 0, BASIS_POINTS_PER_UNIT);
  if (externalPolicyRateBps.ok === false) return externalPolicyRateBps;

  const inflationBps = requireRate(lagged.value, 'inflationBps', '$.lagged', 0, BASIS_POINTS_PER_UNIT);
  if (inflationBps.ok === false) return inflationBps;
  const unemploymentBps = requireRate(lagged.value, 'unemploymentBps', '$.lagged', 0, BASIS_POINTS_PER_UNIT);
  if (unemploymentBps.ok === false) return unemploymentBps;
  const exchangeRateChangeBps = requireRate(
    lagged.value,
    'exchangeRateChangeBps',
    '$.lagged',
    -BASIS_POINTS_PER_UNIT,
    BASIS_POINTS_PER_UNIT,
  );
  if (exchangeRateChangeBps.ok === false) return exchangeRateChangeBps;

  const taxRateBps = requireRate(proposals.value, 'taxRateBps', '$.proposals', 0, BASIS_POINTS_PER_UNIT);
  if (taxRateBps.ok === false) return taxRateBps;
  const spendingChange = readSignedAmount(proposals.value, 'spendingChange', '$.proposals');
  if (spendingChange.ok === false) return spendingChange;

  return {
    ok: true,
    value: {
      period: period.value,
      stockFlow: {
        laborForce: laborForce.value,
        employed: employed.value,
        taxBase: taxBase.value,
        openingDebt: openingDebt.value,
        baseGovernmentSpending: baseGovernmentSpending.value,
        previousExchangeRateBps: previousExchangeRateBps.value,
      },
      flows: {
        moneyGrowthBps: moneyGrowthBps.value,
        realOutputGrowthBps: realOutputGrowthBps.value,
        wageGrowthBps: wageGrowthBps.value,
        policyRateBps: policyRateBps.value,
        externalPolicyRateBps: externalPolicyRateBps.value,
      },
      lagged: {
        inflationBps: inflationBps.value,
        unemploymentBps: unemploymentBps.value,
        exchangeRateChangeBps: exchangeRateChangeBps.value,
      },
      proposals: {
        taxRateBps: taxRateBps.value,
        spendingChange: spendingChange.value,
      },
    },
  };
}

function addSignedAmounts(left: number, right: number, path: string): MacroResult<number> {
  return fromBigInt(toBigInt(left) + toBigInt(right), path);
}

function projectValidated(input: MacroInput): MacroResult<MacroProjection> {
  const inflationRaw = input.lagged.inflationBps
    + input.flows.moneyGrowthBps
    - input.flows.realOutputGrowthBps
    + input.flows.wageGrowthBps;
  const inflationBps = clampRate(inflationRaw);

  const unemployed = input.stockFlow.laborForce - input.stockFlow.employed;
  const measuredUnemploymentResult = rateFromRatio(
    BigInt(unemployed),
    BigInt(input.stockFlow.laborForce),
  );
  if (measuredUnemploymentResult.ok === false) return measuredUnemploymentResult;
  const unemploymentBps = clampRate(
    (measuredUnemploymentResult.value + input.lagged.unemploymentBps) / 2,
  );

  const taxRevenueResult = monetaryRate(
    input.stockFlow.taxBase,
    input.proposals.taxRateBps,
    '$.proposals.taxRateBps',
  );
  if (taxRevenueResult.ok === false) return taxRevenueResult;
  const spendingResult = addSignedAmounts(
    input.stockFlow.baseGovernmentSpending,
    input.proposals.spendingChange,
    '$.proposals.spendingChange',
  );
  if (spendingResult.ok === false) return spendingResult;
  if (spendingResult.value < 0) {
    return invalid('Proposed spending cannot be negative.', '$.proposals.spendingChange');
  }
  const spending = spendingResult.value as Amount;

  const interestExpenseResult = monetaryRate(
    input.stockFlow.openingDebt,
    input.flows.policyRateBps,
    '$.flows.policyRateBps',
  );
  if (interestExpenseResult.ok === false) return interestExpenseResult;

  const closingDebtResult = fromBigInt(
    toBigInt(input.stockFlow.openingDebt)
      + toBigInt(spending)
      - toBigInt(taxRevenueResult.value)
      + toBigInt(interestExpenseResult.value),
    '$.stockFlow.openingDebt',
  );
  if (closingDebtResult.ok === false) return closingDebtResult;
  if (closingDebtResult.value < 0) {
    return invalid('Closing debt cannot be negative.', '$.stockFlow.openingDebt');
  }
  const closingDebt = closingDebtResult.value as Amount;

  const exchangeChangeRaw = input.lagged.exchangeRateChangeBps
    + input.flows.policyRateBps
    - input.flows.externalPolicyRateBps
    + inflationBps
    - input.lagged.inflationBps;
  const exchangeChangeBps = Math.max(
    -BASIS_POINTS_PER_UNIT,
    Math.min(BASIS_POINTS_PER_UNIT, exchangeChangeRaw),
  ) as BasisPoints;
  const closingExchangeResult = fromBigInt(
    toBigInt(input.stockFlow.previousExchangeRateBps) + toBigInt(exchangeChangeBps),
    '$.stockFlow.previousExchangeRateBps',
  );
  if (closingExchangeResult.ok === false) return closingExchangeResult;
  if (closingExchangeResult.value <= 0) {
    return invalid('Closing exchange rate must be positive.', '$.stockFlow.previousExchangeRateBps');
  }
  const closingRateBps = closingExchangeResult.value as BasisPoints;

  const period = input.period;
  const events: readonly MacroEvent[] = [
    {
      sequence: 1 as SafeInteger,
      period,
      type: 'inflation-explained',
      inflationBps,
      laggedInflationBps: input.lagged.inflationBps,
      moneyGrowthBps: input.flows.moneyGrowthBps,
      realOutputGrowthBps: input.flows.realOutputGrowthBps,
      wageGrowthBps: input.flows.wageGrowthBps,
      explanation: 'Inflation is the bounded sum of lagged inflation, money growth, wage growth, and the inverse of real-output growth.',
    },
    {
      sequence: 2 as SafeInteger,
      period,
      type: 'labor-market-explained',
      laborForce: input.stockFlow.laborForce,
      employed: input.stockFlow.employed,
      unemployed: unemployed as Amount,
      measuredUnemploymentBps: measuredUnemploymentResult.value,
      unemploymentBps,
      laggedUnemploymentBps: input.lagged.unemploymentBps,
      explanation: 'Unemployment is derived from the supplied labor-force stock and smoothed with the supplied lagged rate.',
    },
    {
      sequence: 3 as SafeInteger,
      period,
      type: 'tax-proposal',
      taxRateBps: input.proposals.taxRateBps,
      taxBase: input.stockFlow.taxBase,
      taxRevenue: taxRevenueResult.value,
      explanation: 'Tax revenue is the supplied tax base multiplied by the proposed tax rate in fixed-point basis points.',
    },
    {
      sequence: 4 as SafeInteger,
      period,
      type: 'spending-proposal',
      baseGovernmentSpending: input.stockFlow.baseGovernmentSpending,
      spendingChange: input.proposals.spendingChange,
      spending,
      explanation: 'Government spending is the supplied baseline flow plus the proposed signed change.',
    },
    {
      sequence: 5 as SafeInteger,
      period,
      type: 'debt-identity',
      openingDebt: input.stockFlow.openingDebt,
      spending,
      taxRevenue: taxRevenueResult.value,
      interestExpense: interestExpenseResult.value,
      closingDebt,
      identity: 'closingDebt = openingDebt + spending - taxRevenue + interestExpense',
      explanation: 'Debt closes by applying the explicit fiscal flow and interest terms to opening debt.',
    },
    {
      sequence: 6 as SafeInteger,
      period,
      type: 'exchange-rate-explained',
      openingRateBps: input.stockFlow.previousExchangeRateBps,
      changeBps: exchangeChangeBps,
      closingRateBps,
      domesticPolicyRateBps: input.flows.policyRateBps,
      externalPolicyRateBps: input.flows.externalPolicyRateBps,
      inflationBps,
      explanation: 'The exchange-rate index changes by its lagged change, policy-rate differential, and current-versus-lagged inflation differential.',
    },
  ];

  return {
    ok: true,
    value: {
      period,
      inflationBps,
      laborMarket: {
        laborForce: input.stockFlow.laborForce,
        employed: input.stockFlow.employed,
        unemployed: unemployed as Amount,
        measuredUnemploymentBps: measuredUnemploymentResult.value,
        unemploymentBps,
      },
      unemploymentBps,
      fiscal: {
        taxRateBps: input.proposals.taxRateBps,
        taxBase: input.stockFlow.taxBase,
        taxRevenue: taxRevenueResult.value,
        baseGovernmentSpending: input.stockFlow.baseGovernmentSpending,
        spendingChange: input.proposals.spendingChange,
        spending,
      },
      taxRevenue: taxRevenueResult.value,
      spending,
      debt: {
        openingDebt: input.stockFlow.openingDebt,
        spending,
        taxRevenue: taxRevenueResult.value,
        interestRateBps: input.flows.policyRateBps,
        interestExpense: interestExpenseResult.value,
        closingDebt,
      },
      exchangeRate: {
        openingRateBps: input.stockFlow.previousExchangeRateBps,
        changeBps: exchangeChangeBps,
        closingRateBps,
      },
      exchangeRateBps: closingRateBps,
      events,
    },
  };
}

/** Create a positive period identifier for typed macro inputs. */
export function safeInteger(value: number): SafeInteger {
  if (!isSafeIntegerValue(value)) throw new RangeError('Value must be a positive safe integer.');
  return value as SafeInteger;
}

/** Create a non-negative amount for typed macro inputs. */
export function amount(value: number): Amount {
  if (!isAmountValue(value)) throw new RangeError('Amount must be a non-negative safe integer.');
  return value as Amount;
}

/** Create a signed amount for typed macro proposals. */
export function signedAmount(value: number): SignedAmount {
  if (!isSignedAmountValue(value)) throw new RangeError('Signed amount must be a safe integer.');
  return value as SignedAmount;
}

/** Create a fixed-point basis-point value. Domain bounds are checked per field at projection time. */
export function basisPoints(value: number): BasisPoints {
  if (!isBasisPointsValue(value)) throw new RangeError('Basis points must be a safe integer.');
  return value as BasisPoints;
}

/** Project the pure macro layer from explicit stock-flow, flow, lag, and proposal inputs. */
export function tryProjectMacro(input: unknown): MacroResult<MacroProjection> {
  const validated = validateInput(input);
  return validated.ok === false ? validated : projectValidated(validated.value);
}

/** Throwing convenience wrapper for callers that already hold validated MacroInput values. */
export function projectMacro(input: MacroInput): MacroProjection {
  const result = tryProjectMacro(input);
  if (result.ok === false) {
    throw new RangeError(`${result.error.code}: ${result.error.message}${result.error.path === undefined ? '' : ` (${result.error.path})`}`);
  }
  return result.value;
}

export const calculateMacro = tryProjectMacro;
