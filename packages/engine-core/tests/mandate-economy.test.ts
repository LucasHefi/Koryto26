import { describe, expect, it } from 'vitest';
import { createMandateEconomy, DEFAULT_MANDATE_BUDGET, normalizeMandateAccounts, normalizeMandateBankReport, normalizeMandateBudget, normalizeMandateEconomy, settleMandateEconomy, type MandateBudget, type MandateEconomy, type MandateSettlement } from '../src/mandate-economy.ts';

const context = (month: number, overrides = {}) => ({ date: `${2025 + Math.floor((month - 1) / 12)}-${String((month - 1) % 12 + 1).padStart(2, '0')}-28`, month, seed: 42, eventCost: 0, eventDemand: 0, productivity: 50, serviceQuality: 50, ...overrides });
const throws = (run: () => unknown): void => { let didThrow = false; try { run(); } catch { didThrow = true; } expect(didThrow).toBe(true); };
const flow = (settled: MandateSettlement, name: string): number => settled.accounts.flows.find((f) => f.id.endsWith(`-${name}`))!.amount;
function verify(previous: MandateEconomy, settled: MandateSettlement): void {
  const { economy: e, accounts: a } = settled;
  expect(e.balance).toBe(e.taxRevenue - e.spending);
  expect(e.treasury).toBe(previous.treasury + e.balance + settled.lastDebtChange);
  expect(e.publicDebt).toBe(previous.publicDebt + a.borrowing - a.debtRepayment);
  expect(e.bankGovernmentBonds).toBe(e.publicDebt);
  expect(e.currentAccount).toBe(e.exports - e.imports);
  expect(e.sectorCash.foreign - previous.sectorCash.foreign).toBe(-e.currentAccount);
  expect(e.nominalGdp).toBe(12 * (e.consumption + e.investment + e.government + e.exports - e.imports));
  expect(e.realGdp).toBe(Math.round(e.nominalGdp * 10000 / e.priceIndexBps));
  expect(e.debtToGdpBps).toBe(Math.round(e.publicDebt * 10000 / e.nominalGdp));
  expect(e.government).toBe(e.spending - flow(settled, 'benefits') - flow(settled, 'debt-interest'));
  expect(e.disposableIncome).toBe(flow(settled, 'wages') + flow(settled, 'dividends') + flow(settled, 'benefits') - flow(settled, 'income-tax'));
  expect(a.governmentRevenue).toBe(flow(settled, 'income-tax') + flow(settled, 'profit-tax'));
  expect(a.cashBefore).toBe(a.cashAfter);
  expect(Object.values(e.sectorCash).every((cash) => Number.isSafeInteger(cash) && cash >= 0)).toBe(true);
  for (const account of a.sectors) {
    expect(account.opening).toBe(previous.sectorCash[account.sector]);
    expect(account.closing).toBe(e.sectorCash[account.sector]);
    expect(account.closing).toBe(account.opening + account.inflows - account.outflows);
  }
  expect(normalizeMandateEconomy(e)).toEqual(e);
  expect(normalizeMandateAccounts(a)).toEqual(a);
  expect(normalizeMandateBankReport(settled.bank)).toEqual(settled.bank);
}
describe('fictional long mandate stock-flow economy', () => {
  it('conserves cash and reconciles output, disposable income, foreign assets and borrowing for 36 diverse months', () => {
    for (const crisis of [false, true]) for (const seed of [0, 42, 4294967295]) {
      let economy = createMandateEconomy(crisis);
      const originalCash = Object.values(economy.sectorCash).reduce((a, b) => a + b, 0);
      for (let month = 1; month <= 36; month += 1) {
        const budget: MandateBudget = { health: 70 + month % 7 * 20, education: 90 + month % 3 * 15, infrastructure: 45 + month % 4 * 30, security: 60 + month % 5 * 15, benefits: 85 + month % 4 * 20, taxRateBps: 1800 + month % 5 * 250 };
        const input = context(month, { seed, eventCost: month % 7 === 0 ? 90 : 0, eventDemand: month % 3 * 50 - 50, productivity: 40 + month, serviceQuality: 45 + month });
        const result = settleMandateEconomy(economy, budget, input);
        verify(economy, result);
        expect(JSON.stringify(settleMandateEconomy(economy, budget, input))).toBe(JSON.stringify(result));
        expect(result.accounts.cashAfter).toBe(originalCash);
        economy = result.economy;
      }
      expect(economy.realGdp > 10000).toBe(true);
    }
  });
  it('distinguishes deficit funding, debt repayment and zero-debt surplus without treating loans as tax revenue', () => {
    const initial = createMandateEconomy(false);
    const deficit = settleMandateEconomy(initial, { health: 400, education: 400, infrastructure: 400, security: 400, benefits: 400, taxRateBps: 0 }, context(1));
    verify(initial, deficit);
    expect(deficit.economy.taxRevenue).toBe(0);
    expect(deficit.accounts.borrowing).toBe(deficit.economy.spending);
    expect(deficit.economy.treasury).toBe(initial.treasury);
    const surplusBudget = { health: 0, education: 0, infrastructure: 0, security: 0, benefits: 0, taxRateBps: 5000 };
    const surplus = settleMandateEconomy(initial, surplusBudget, context(1));
    verify(initial, surplus);
    expect(surplus.accounts.borrowing).toBe(0);
    expect(surplus.accounts.debtRepayment > 0).toBe(true);
    const zeroDebt = normalizeMandateEconomy({ ...initial, publicDebt: 0, bankGovernmentBonds: 0, debtToGdpBps: 0 });
    const zero = settleMandateEconomy(zeroDebt, surplusBudget, context(1));
    verify(zeroDebt, zero);
    expect(zero.accounts.interest).toBe(0);
    expect(zero.accounts.debtRepayment).toBe(0);
    expect(zero.economy.publicDebt).toBe(0);
    expect(zero.economy.treasury > zeroDebt.treasury).toBe(true);
  });
  it('keeps accounting valid through 36 months at the extreme supported budget boundaries', () => {
    for (const [spending, taxRateBps] of [[0, 0], [0, 5000], [400, 0], [400, 5000]]) {
      let economy = createMandateEconomy(true);
      const budget = { health: spending, education: spending, infrastructure: spending, security: spending, benefits: spending, taxRateBps };
      for (let month = 1; month <= 36; month += 1) {
        const result = settleMandateEconomy(economy, budget, context(month, { eventCost: 400, eventDemand: month % 2 ? -300 : 300, productivity: month % 2 ? 0 : 100, serviceQuality: month % 2 ? 0 : 100 }));
        verify(economy, result); economy = result.economy;
      }
    }
  });
  it('rations explicitly unfunded spending when lenders have no cash instead of creating money or negative balances', () => {
    const initial = createMandateEconomy(false);
    const poor = normalizeMandateEconomy({ ...initial, treasury: 0, sectorCash: { banks: 0, firms: 0, foreign: 0, government: 0, households: 1000 } });
    const settled = settleMandateEconomy(poor, DEFAULT_MANDATE_BUDGET, context(1));
    verify(poor, settled);
    expect(settled.accounts.unfundedSpending > 0).toBe(true);
    expect(settled.accounts.borrowing).toBe(0);
    expect(settled.economy.spending).toBe(0);
    expect(settled.accounts.cashAfter).toBe(1000);
  });
  it('uses annual interest divided by twelve, quarter meetings and real price conversion during crisis recovery', () => {
    let economy = createMandateEconomy(true); const initial = economy;
    for (let month = 1; month <= 36; month += 1) {
      const result = settleMandateEconomy(economy, DEFAULT_MANDATE_BUDGET, context(month));
      expect(result.accounts.interest).toBe(Math.round(economy.publicDebt * economy.rateBps / 120000));
      expect(result.bank.scheduled).toBe(month % 3 === 0);
      expect(result.bank.votes.length).toBe(month % 3 === 0 ? 5 : 0);
      if (month % 3 !== 0) expect(result.economy.rateBps).toBe(economy.rateBps);
      else expect(result.bank.yes + result.bank.no + result.bank.abstain).toBe(5);
      economy = result.economy;
    }
    expect(economy.inflationBps < initial.inflationBps).toBe(true);
    expect(economy.realGdp < economy.nominalGdp).toBe(true);
    expect(economy.priceIndexBps > 10000).toBe(true);
    const monthEnd = settleMandateEconomy(initial, DEFAULT_MANDATE_BUDGET, context(1, { date: '2024-01-31' }));
    expect(monthEnd.bank.nextMeetingDate).toBe('2024-03-31');
  });
  it('makes productive services and budget choices materially affect output and finance', () => {
    let invest = createMandateEconomy(false); let neglect = invest;
    for (let month = 1; month <= 12; month += 1) {
      invest = settleMandateEconomy(invest, { ...DEFAULT_MANDATE_BUDGET, infrastructure: 140, education: 140 }, context(month, { productivity: 80, serviceQuality: 80 })).economy;
      neglect = settleMandateEconomy(neglect, { ...DEFAULT_MANDATE_BUDGET, infrastructure: 0, education: 0 }, context(month, { productivity: 20, serviceQuality: 20 })).economy;
    }
    expect(invest.realGdp > neglect.realGdp).toBe(true);
    expect(invest.publicDebt > neglect.publicDebt).toBe(true);
  });
  it('rejects unknown fields, invalid identities, unsafe values and forged report flows without mutating sources', () => {
    const initial = createMandateEconomy(false); const before = JSON.stringify(initial);
    throws(() => normalizeMandateBudget({ ...DEFAULT_MANDATE_BUDGET, rateBps: 0 }));
    throws(() => normalizeMandateBudget({ ...DEFAULT_MANDATE_BUDGET, health: -1 }));
    throws(() => normalizeMandateEconomy({ ...initial, treasury: Number.MAX_SAFE_INTEGER }));
    throws(() => normalizeMandateEconomy({ ...initial, balance: 1 }));
    throws(() => normalizeMandateEconomy({ ...initial, nominalGdp: initial.gdp + 1 }));
    throws(() => normalizeMandateEconomy({ ...initial, privateKey: 'injected' }));
    throws(() => normalizeMandateEconomy({ ...initial, sectorCash: { ...initial.sectorCash, secret: 3 } }));
    throws(() => settleMandateEconomy(initial, DEFAULT_MANDATE_BUDGET, context(1, { eventCost: Infinity })));
    throws(() => settleMandateEconomy(initial, DEFAULT_MANDATE_BUDGET, context(1, { date: '2025-02-29' })));
    throws(() => settleMandateEconomy(initial, DEFAULT_MANDATE_BUDGET, context(1, { rateBps: 0 })));
    const a = settleMandateEconomy(initial, DEFAULT_MANDATE_BUDGET, context(3));
    throws(() => normalizeMandateAccounts({ ...a.accounts, governmentRevenue: a.accounts.governmentRevenue + a.accounts.borrowing + 1 }));
    throws(() => normalizeMandateAccounts({ ...a.accounts, flows: a.accounts.flows.map((f, i) => i === 0 ? { ...f, from: 'banks' } : f) }));
    throws(() => normalizeMandateBankReport({ ...a.bank, yes: a.bank.yes + 1 }));
    throws(() => normalizeMandateBankReport({ ...a.bank, rateBps: 1999 }));
    const badFlows = [...a.accounts.flows]; Object.defineProperty(badFlows, 'injected', { value: 'untrusted', enumerable: true });
    throws(() => normalizeMandateAccounts({ ...a.accounts, flows: badFlows }));
    let getterRan = false; const getterEconomy = { ...initial }; Object.defineProperty(getterEconomy, 'treasury', { get: () => { getterRan = true; return 120; }, enumerable: true });
    throws(() => normalizeMandateEconomy(getterEconomy));
    expect(getterRan).toBe(false);
    expect(JSON.stringify(initial)).toBe(before);
    const parsed = JSON.parse(JSON.stringify(initial)); const normalized = normalizeMandateEconomy(parsed); parsed.sectorCash.banks = 0;
    expect(normalized.sectorCash.banks).toBe(initial.sectorCash.banks);
    expect(Object.isFrozen(normalized.sectorCash)).toBe(true);
  });
});
