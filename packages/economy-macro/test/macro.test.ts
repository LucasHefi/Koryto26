import assert from 'node:assert/strict';
import test from 'node:test';
import {
  amount,
  basisPoints,
  signedAmount,
  safeInteger,
  tryProjectMacro,
  type MacroInput,
} from '../src/index.ts';

function input(overrides: Partial<MacroInput> = {}): MacroInput {
  return {
    period: safeInteger(1),
    stockFlow: {
      laborForce: amount(1_000),
      employed: amount(950),
      taxBase: amount(10_000),
      openingDebt: amount(20_000),
      baseGovernmentSpending: amount(2_000),
      previousExchangeRateBps: basisPoints(10_000),
    },
    flows: {
      moneyGrowthBps: basisPoints(300),
      realOutputGrowthBps: basisPoints(100),
      wageGrowthBps: basisPoints(0),
      policyRateBps: basisPoints(500),
      externalPolicyRateBps: basisPoints(400),
    },
    lagged: {
      inflationBps: basisPoints(0),
      unemploymentBps: basisPoints(500),
      exchangeRateChangeBps: basisPoints(0),
    },
    proposals: {
      taxRateBps: basisPoints(2_000),
      spendingChange: signedAmount(500),
    },
    ...overrides,
  };
}

test('applies the lagged inflation input without reading time or global state', () => {
  const current = tryProjectMacro(input());
  const lagged = tryProjectMacro(input({
    lagged: {
      inflationBps: basisPoints(200),
      unemploymentBps: basisPoints(500),
      exchangeRateChangeBps: basisPoints(0),
    },
  }));

  assert.equal(current.ok, true);
  assert.equal(lagged.ok, true);
  if (current.ok && lagged.ok) {
    assert.equal(current.value.inflationBps, 200);
    assert.equal(lagged.value.inflationBps, 400);
  }
});

test('bounds calculated rates and rejects a policy rate outside basis-point bounds', () => {
  const bounded = tryProjectMacro(input({
    flows: {
      moneyGrowthBps: basisPoints(10_000),
      realOutputGrowthBps: basisPoints(-10_000),
      wageGrowthBps: basisPoints(10_000),
      policyRateBps: basisPoints(500),
      externalPolicyRateBps: basisPoints(400),
    },
  }));
  const invalid = tryProjectMacro(input({
    flows: {
      moneyGrowthBps: basisPoints(300),
      realOutputGrowthBps: basisPoints(100),
      wageGrowthBps: basisPoints(0),
      policyRateBps: basisPoints(10_001),
      externalPolicyRateBps: basisPoints(400),
    },
  }));

  assert.equal(bounded.ok, true);
  if (bounded.ok) assert.equal(bounded.value.inflationBps, 10_000);
  assert.equal(invalid.ok, false);
  if (invalid.ok === false) assert.equal(invalid.error.code, 'RATE_OUT_OF_BOUNDS');
});

test('preserves the debt identity after tax revenue, spending, and interest', () => {
  const result = tryProjectMacro(input());

  assert.equal(result.ok, true);
  if (result.ok) {
    const { debt } = result.value;
    assert.equal(
      debt.closingDebt,
      debt.openingDebt + debt.spending - debt.taxRevenue + debt.interestExpense,
    );
    assert.equal(debt.taxRevenue, 2_000);
    assert.equal(debt.spending, 2_500);
    assert.equal(debt.interestExpense, 1_000);
    assert.equal(debt.closingDebt, 21_500);
  }
});

test('rejects invalid stock-flow inputs with a stable error code and path', () => {
  const result = tryProjectMacro(input({
    stockFlow: {
      laborForce: amount(100),
      employed: amount(101),
      taxBase: amount(10_000),
      openingDebt: amount(20_000),
      baseGovernmentSpending: amount(2_000),
      previousExchangeRateBps: basisPoints(10_000),
    },
  }));

  assert.equal(result.ok, false);
  if (result.ok === false) {
    assert.equal(result.error.code, 'INVALID_INPUT');
    assert.equal(result.error.path, '$.stockFlow.employed');
  }
});

test('rejects unknown fields instead of silently widening macro records', () => {
  const base = input();
  const result = tryProjectMacro({
    ...base,
    stockFlow: { ...base.stockFlow, unsupported: true },
  } as unknown);

  assert.equal(result.ok, false);
  if (result.ok === false) {
    assert.equal(result.error.code, 'INVALID_INPUT');
    assert.equal(result.error.path, '$.stockFlow.unsupported');
  }
});

test('returns the same projection and explanatory event sequence for identical inputs', () => {
  const first = tryProjectMacro(input());
  const second = tryProjectMacro(input());

  assert.deepEqual(first, second);
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.deepEqual(first.value.events.map((event) => [event.sequence, event.type]), [
      [1, 'inflation-explained'],
      [2, 'labor-market-explained'],
      [3, 'tax-proposal'],
      [4, 'spending-proposal'],
      [5, 'debt-identity'],
      [6, 'exchange-rate-explained'],
    ]);
  }
});
