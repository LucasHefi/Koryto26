import { invariantReport, simulateStockFlow, type Flow, type FlowKind, type Stock } from '../../economy-stockflow/src/index.ts';
import { applyDecision, castVote, createCentralBank, createForecastInput, createMeetingSchedule, createRateProposal, decideProposal } from '../../central-bank/src/index.ts';

/** Fictional cash economy. Money stocks and monthly flows use synthetic millions.
 * C/I/G/X/M are monthly nominal output; GDP is annualized. Inflation and policy
 * rates are annual BPS, price/FX indices use 10000 as their initial level.
 * Firms aggregate producers and capital purchasers: their investment is an
 * explicit intra-sector transfer, not a bank loan or newly created currency. */
export interface MandateBudget {
  readonly health: number; readonly education: number; readonly infrastructure: number;
  readonly security: number; readonly benefits: number; readonly taxRateBps: number;
}
export const DEFAULT_MANDATE_BUDGET: MandateBudget = Object.freeze({ health: 100, education: 90, infrastructure: 70, security: 60, benefits: 100, taxRateBps: 2200 });
export type MandateSector = 'banks' | 'firms' | 'foreign' | 'government' | 'households';
export interface MandateEconomy {
  readonly treasury: number; readonly publicDebt: number; readonly gdp: number; readonly debtToGdpBps: number;
  readonly inflationBps: number; readonly unemploymentBps: number; readonly rateBps: number;
  readonly taxRevenue: number; readonly spending: number; readonly balance: number;
  readonly realGdp: number; readonly nominalGdp: number; readonly priceIndexBps: number;
  readonly consumption: number; readonly investment: number; readonly government: number; readonly exports: number; readonly imports: number;
  readonly disposableIncome: number; readonly currentAccount: number; readonly exchangeRateBps: number;
  readonly sectorCash: Readonly<Record<MandateSector, number>>; readonly bankGovernmentBonds: number;
}
export interface MandateAccounts {
  readonly month: number;
  readonly flows: readonly { readonly id: string; readonly from: MandateSector; readonly to: MandateSector; readonly kind: FlowKind; readonly amount: number }[];
  readonly sectors: readonly { readonly sector: MandateSector; readonly opening: number; readonly inflows: number; readonly outflows: number; readonly net: number; readonly closing: number }[];
  readonly cashBefore: number; readonly cashAfter: number; readonly conserved: true;
  readonly governmentRevenue: number; readonly governmentExpenditure: number; readonly governmentBalance: number;
  readonly borrowing: number; readonly debtRepayment: number; readonly interest: number;
  readonly disposableIncome: number; readonly foreignCashChange: number; readonly unfundedSpending: number;
}
export interface MandateBankReport {
  readonly meetingDate: string | null; readonly nextMeetingDate: string; readonly scheduled: boolean;
  readonly previousRateBps: number; readonly rateBps: number; readonly proposedRateBps: number;
  readonly yes: number; readonly no: number; readonly abstain: number;
  readonly votes: readonly { readonly memberId: string; readonly choice: 'yes' | 'no' | 'abstain' }[];
  readonly reason: string;
}
export interface MandateSettlementContext {
  readonly date: string; readonly seed: number; readonly month: number;
  readonly eventCost: number; readonly eventDemand: number; readonly productivity: number; readonly serviceQuality: number;
}
export interface MandateSettlement {
  readonly economy: MandateEconomy; readonly accounts: MandateAccounts; readonly bank: MandateBankReport;
  readonly lastDebtChange: number; readonly explanation: string;
}
const SECTORS: readonly MandateSector[] = ['banks', 'firms', 'foreign', 'government', 'households'];
const BUDGET_KEYS = ['health', 'education', 'infrastructure', 'security', 'benefits', 'taxRateBps'] as const;
const ECONOMY_KEYS = ['treasury', 'publicDebt', 'gdp', 'debtToGdpBps', 'inflationBps', 'unemploymentBps', 'rateBps', 'taxRevenue', 'spending', 'balance', 'realGdp', 'nominalGdp', 'priceIndexBps', 'consumption', 'investment', 'government', 'exports', 'imports', 'disposableIncome', 'currentAccount', 'exchangeRateBps', 'sectorCash', 'bankGovernmentBonds'] as const;
const UNIT = Object.freeze({ code: 'SIM-MILLION', dimension: 'currency' as const, scale: 0 });
const MAX_MONEY = 1_000_000_000;
const FLOW_CONTRACT: readonly (readonly [string, MandateSector, MandateSector, FlowKind])[] = [
  ['exports', 'foreign', 'firms', 'other'], ['wages', 'firms', 'households', 'wage'],
  ['income-tax', 'households', 'government', 'tax'], ['profit-tax', 'firms', 'government', 'tax'],
  ['bond-issue', 'banks', 'government', 'transfer'], ['debt-interest', 'government', 'banks', 'other'],
  ['benefits', 'government', 'households', 'benefit'], ['health', 'government', 'firms', 'government-spending'],
  ['education', 'government', 'firms', 'government-spending'], ['public-investment', 'government', 'firms', 'government-spending'],
  ['security', 'government', 'firms', 'government-spending'], ['emergency-purchases', 'government', 'firms', 'government-spending'],
  ['dividends', 'firms', 'households', 'transfer'], ['consumer-imports', 'households', 'foreign', 'consumption'],
  ['domestic-consumption', 'households', 'firms', 'consumption'], ['private-investment', 'firms', 'firms', 'investment'],
  ['business-imports', 'firms', 'foreign', 'other'], ['bond-redemption', 'government', 'banks', 'transfer'],
];
const freeze = <T>(value: T): T => { if (value !== null && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const clamp = (n: number, min: number, max: number): number => Math.max(min, Math.min(max, Math.round(n)));
function record(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new TypeError(`Invalid ${label}`);
  if (Reflect.ownKeys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) throw new TypeError(`Invalid ${label} fields`);
  for (const key of keys) { const descriptor = Object.getOwnPropertyDescriptor(value, key); if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) throw new TypeError(`Invalid ${label} property`); }
  return value as Record<string, unknown>;
}
function integer(value: unknown, min = 0, max = MAX_MONEY): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new RangeError('Invalid mandate economy integer');
  return value;
}
function array(value: unknown, length: number): readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length !== length || Reflect.ownKeys(value).length !== length + 1) throw new TypeError('Invalid mandate economy array');
  for (let i = 0; i < length; i += 1) { const descriptor = Object.getOwnPropertyDescriptor(value, String(i)); if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) throw new TypeError('Invalid mandate array item'); }
  return value;
}
function date(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value || value > '9998-01-01') throw new TypeError('Invalid mandate economy date');
  return value;
}
function addMonths(value: string, months: number): string {
  const d = new Date(`${value}T00:00:00Z`); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(d.getTime()); last.setUTCMonth(last.getUTCMonth() + 1); last.setUTCDate(0); d.setUTCDate(Math.min(day, last.getUTCDate()));
  return d.toISOString().slice(0, 10);
}
function sum(values: readonly number[]): number { return integer(values.reduce((a, b) => a + b, 0), -MAX_MONEY, MAX_MONEY); }
function randomAt(seed: number, month: number): number { let n = (seed % 4294967296) ^ Math.imul(month, 0x9e3779b1); n ^= n >>> 16; n = Math.imul(n, 0x85ebca6b); return (n ^ (n >>> 13)) >>> 0; }
function cashRecord(value: unknown): Record<MandateSector, number> {
  const source = record(value, SECTORS, 'sector cash');
  return { banks: integer(source.banks), firms: integer(source.firms), foreign: integer(source.foreign), government: integer(source.government), households: integer(source.households) };
}
export function normalizeMandateBudget(value: unknown): MandateBudget {
  const s = record(value, BUDGET_KEYS, 'mandate budget');
  return freeze({ health: integer(s.health, 0, 400), education: integer(s.education, 0, 400), infrastructure: integer(s.infrastructure, 0, 400), security: integer(s.security, 0, 400), benefits: integer(s.benefits, 0, 400), taxRateBps: integer(s.taxRateBps, 0, 5000) });
}
export function normalizeMandateEconomy(value: unknown): MandateEconomy {
  const s = record(value, ECONOMY_KEYS, 'mandate economy');
  const result: MandateEconomy = {
    treasury: integer(s.treasury), publicDebt: integer(s.publicDebt), gdp: integer(s.gdp, 1), debtToGdpBps: integer(s.debtToGdpBps, 0, MAX_MONEY),
    inflationBps: integer(s.inflationBps, -200, 3000), unemploymentBps: integer(s.unemploymentBps, 100, 3500), rateBps: integer(s.rateBps, 0, 2000),
    taxRevenue: integer(s.taxRevenue), spending: integer(s.spending), balance: integer(s.balance, -MAX_MONEY),
    realGdp: integer(s.realGdp, 1), nominalGdp: integer(s.nominalGdp, 1), priceIndexBps: integer(s.priceIndexBps, 1000, 1000000),
    consumption: integer(s.consumption), investment: integer(s.investment), government: integer(s.government), exports: integer(s.exports), imports: integer(s.imports),
    disposableIncome: integer(s.disposableIncome), currentAccount: integer(s.currentAccount, -MAX_MONEY), exchangeRateBps: integer(s.exchangeRateBps, 5000, 20000),
    sectorCash: cashRecord(s.sectorCash), bankGovernmentBonds: integer(s.bankGovernmentBonds),
  };
  if (result.treasury !== result.sectorCash.government || result.publicDebt !== result.bankGovernmentBonds || result.balance !== result.taxRevenue - result.spending || result.currentAccount !== result.exports - result.imports || result.nominalGdp !== 12 * (result.consumption + result.investment + result.government + result.exports - result.imports) || result.gdp !== result.nominalGdp || result.realGdp !== Math.round(result.nominalGdp * 10000 / result.priceIndexBps) || result.debtToGdpBps !== Math.round(result.publicDebt * 10000 / result.nominalGdp)) throw new RangeError('Inconsistent mandate economy identities');
  sum(Object.values(result.sectorCash));
  return freeze(result);
}
export function createMandateEconomy(crisis: boolean): MandateEconomy {
  if (typeof crisis !== 'boolean') throw new TypeError('Invalid crisis choice');
  const publicDebt = crisis ? 9000 : 6000;
  const consumption = crisis ? 1100 : 1350; const investment = crisis ? 300 : 350; const imports = crisis ? 470 : 520;
  const gdp = 12 * (consumption + investment + 320 + 500 - imports);
  return normalizeMandateEconomy({ treasury: 120, publicDebt, gdp, debtToGdpBps: Math.round(publicDebt * 10000 / gdp), inflationBps: crisis ? 900 : 300, unemploymentBps: crisis ? 1000 : 500, rateBps: crisis ? 800 : 350, taxRevenue: 0, spending: 0, balance: 0, realGdp: gdp, nominalGdp: gdp, priceIndexBps: 10000, consumption, investment, government: 320, exports: 500, imports, disposableIncome: 0, currentAccount: 500 - imports, exchangeRateBps: crisis ? 11000 : 10000, sectorCash: { banks: crisis ? 192000 : 180000, firms: crisis ? 12000 : 24000, foreign: crisis ? 192000 : 180000, government: 120, households: crisis ? 12000 : 24000 }, bankGovernmentBonds: publicDebt });
}

function bankMeeting(previous: MandateEconomy, inflation: number, unemployment: number, realGdp: number, context: MandateSettlementContext): MandateBankReport {
  const scheduled = context.month % 3 === 0;
  const nextMeetingDate = addMonths(context.date, 3 - context.month % 3);
  if (!scheduled) return freeze({ meetingDate: null, nextMeetingDate, scheduled, previousRateBps: previous.rateBps, rateBps: previous.rateBps, proposedRateBps: previous.rateBps, yes: 0, no: 0, abstain: 0, votes: [], reason: 'Rada jedná každé tři měsíční uzávěrky. Do příštího jednání sazba platí beze změny.' });
  const target = clamp(250 + (inflation - 200) * 0.8 - Math.max(0, unemployment - 650) * 0.12, 0, 2000);
  const proposedRateBps = clamp(Math.round((previous.rateBps + clamp(target - previous.rateBps, -75, 100)) / 25) * 25, 0, 2000);
  const members = ['rada-1', 'rada-2', 'rada-3', 'rada-4', 'rada-5'];
  const bank = createCentralBank({ centralBankId: 'fictional-mandate-bank', currentRateBps: previous.rateBps,
    provenance: [{ sourceId: 'fictional-rule-v2', kind: 'generated-test', locator: 'model:mandate-economy-v2', citation: 'Fiktivní pravidla hry; nejde o údaje ani rozhodnutí skutečné centrální banky.' }],
    boardMandates: members.map((memberId, i) => ({ mandateId: `mandat-${i}`, memberId, role: i === 0 ? 'governor' : 'board-member', interval: { start: context.date }, provenanceId: 'fictional-rule-v2' })),
    meetingSchedule: createMeetingSchedule([context.date]),
  });
  const forecast = createForecastInput({ forecastId: `forecast-${context.month}`, meetingDate: context.date, inflationBps: inflation, outputGapBps: clamp((realGdp - 24000) * 10000 / 24000, -10000, 10000), gdpGrowthBps: clamp((realGdp - previous.realGdp) * 10000 / previous.realGdp, -10000, 10000), provenanceId: 'fictional-rule-v2' });
  let proposal = createRateProposal(bank, { proposalId: `rate-${context.month}`, meetingDate: context.date, proposerId: members[0], proposedRateBps, forecast });
  const votes = members.map((memberId, i) => {
    const memberTarget = clamp(target + (i - 2) * 50, 0, 2000);
    const choice = Math.abs(proposedRateBps - memberTarget) <= Math.abs(previous.rateBps - memberTarget) ? 'yes' as const : 'no' as const;
    proposal = castVote(bank, proposal, { memberId, choice }); return { memberId, choice };
  });
  const decision = decideProposal(bank, proposal); const applied = applyDecision(bank, decision);
  return freeze({ meetingDate: context.date, nextMeetingDate, scheduled, previousRateBps: previous.rateBps, rateBps: applied.currentRateBps, proposedRateBps, yes: decision.yes, no: decision.no, abstain: decision.abstain, votes,
    reason: `Nezávislá rada hlasovala ${decision.yes}:${decision.no}; inflace ${inflation / 100} %, nezaměstnanost ${unemployment / 100} %. Sazba se přenáší do dalších měsíců, vláda ji nenastavuje.` });
}

export function settleMandateEconomy(previousValue: MandateEconomy, budgetValue: MandateBudget, input: MandateSettlementContext): MandateSettlement {
  const previous = normalizeMandateEconomy(previousValue); const budget = normalizeMandateBudget(budgetValue);
  const source = record(input, ['date', 'seed', 'month', 'eventCost', 'eventDemand', 'productivity', 'serviceQuality'], 'settlement context');
  const context: MandateSettlementContext = { date: date(source.date), seed: integer(source.seed, 0, Number.MAX_SAFE_INTEGER), month: integer(source.month, 1, 1200), eventCost: integer(source.eventCost, 0, 400), eventDemand: integer(source.eventDemand, -300, 300), productivity: integer(source.productivity, 0, 100), serviceQuality: integer(source.serviceQuality, 0, 100) };
  const cash = { ...previous.sectorCash }; const flows: Flow[] = [];
  const transfer = (name: string, from: MandateSector, to: MandateSector, requested: number, kind: FlowKind): number => {
    const amount = Math.min(integer(Math.max(0, Math.round(requested))), cash[from]);
    cash[from] -= amount; cash[to] += amount;
    flows.push({ id: `${String(flows.length).padStart(2, '0')}-${name}`, period: { cadence: 'monthly', index: context.month }, stockId: 'cash', fromSector: from, toSector: to, amount, unit: UNIT, kind });
    return amount;
  };
  // The previous annual rate applies during the whole month. A quarter-end
  // decision affects subsequent periods, so it cannot retroactively change debt interest.
  const interestDue = Math.round(previous.publicDebt * previous.rateBps / 120000);
  const requestedSpending = budget.health + budget.education + budget.infrastructure + budget.security + budget.benefits + context.eventCost + interestDue;
  const price = previous.priceIndexBps / 10000;
  const exportTarget = Math.round((460 + context.productivity * 1.2 + (randomAt(context.seed, context.month) % 31 - 15)) * price * previous.exchangeRateBps / 10000);
  const exports = transfer('exports', 'foreign', 'firms', exportTarget, 'other');
  const wages = transfer('wages', 'firms', 'households', previous.nominalGdp / 12 * 0.72, 'wage');
  const householdTax = transfer('income-tax', 'households', 'government', wages * budget.taxRateBps / 10000, 'tax');
  const profitBase = Math.max(0, previous.nominalGdp / 12 - wages);
  const corporateTax = transfer('profit-tax', 'firms', 'government', profitBase * budget.taxRateBps / 10000, 'tax');
  const taxRevenue = householdTax + corporateTax;
  const borrowing = transfer('bond-issue', 'banks', 'government', Math.max(0, requestedSpending + 120 - cash.government), 'transfer');
  const interest = transfer('debt-interest', 'government', 'banks', interestDue, 'other');
  const benefits = transfer('benefits', 'government', 'households', budget.benefits, 'benefit');
  const health = transfer('health', 'government', 'firms', budget.health, 'government-spending');
  const education = transfer('education', 'government', 'firms', budget.education, 'government-spending');
  const infrastructure = transfer('public-investment', 'government', 'firms', budget.infrastructure, 'government-spending');
  const security = transfer('security', 'government', 'firms', budget.security, 'government-spending');
  const emergency = transfer('emergency-purchases', 'government', 'firms', context.eventCost, 'government-spending');
  const government = health + education + infrastructure + security + emergency;
  const spending = government + benefits + interest;
  const dividends = transfer('dividends', 'firms', 'households', previous.nominalGdp / 12 * 0.08, 'transfer');
  const disposableIncome = wages + dividends + benefits - householdTax;
  const requestedConsumption = clamp(disposableIncome * 0.94 + Math.min(120, cash.households * 0.005) + context.eventDemand, 0, MAX_MONEY);
  const consumption = Math.min(cash.households, requestedConsumption);
  const consumerImports = transfer('consumer-imports', 'households', 'foreign', Math.min(consumption, consumption * 0.14 * 10000 / previous.exchangeRateBps), 'consumption');
  transfer('domestic-consumption', 'households', 'firms', consumption - consumerImports, 'consumption');
  const requestedInvestment = Math.round(Math.max(50, 300 + context.productivity * 1.3 + context.serviceQuality * 0.6 - Math.max(0, previous.rateBps - 250) * 0.15 + context.eventDemand * 0.1) * price);
  const investment = transfer('private-investment', 'firms', 'firms', requestedInvestment, 'investment');
  const businessImports = transfer('business-imports', 'firms', 'foreign', (investment * 0.45 + government * 0.12) * 10000 / previous.exchangeRateBps, 'other');
  const imports = consumerImports + businessImports;
  const debtRepayment = transfer('bond-redemption', 'government', 'banks', Math.min(previous.publicDebt + borrowing, Math.max(0, cash.government - 120)), 'transfer');
  const publicDebt = previous.publicDebt + borrowing - debtRepayment;
  const nominalGdp = integer(12 * (consumption + investment + government + exports - imports), 1);
  const demandGrowth = (nominalGdp - previous.nominalGdp) * 10000 / previous.nominalGdp;
  const inflationBps = clamp(previous.inflationBps * 0.91 + 18 + clamp(demandGrowth, -1000, 1000) * 0.012 + Math.max(0, context.eventCost - 30) * 0.08 - Math.max(0, previous.rateBps - 250) * 0.028 - (context.productivity - 50) * 0.06, -200, 3000);
  const priceIndexBps = clamp(previous.priceIndexBps * (1 + inflationBps / 120000), 1000, 1000000);
  const realGdp = integer(Math.round(nominalGdp * 10000 / priceIndexBps), 1);
  const outputChangeBps = (realGdp - previous.realGdp) * 10000 / previous.realGdp;
  const unemploymentBps = clamp(previous.unemploymentBps * 0.96 + 22 - clamp(outputChangeBps, -1000, 1000) * 0.035 - (context.productivity - 50) * 0.05, 100, 3500);
  const exchangeRateBps = clamp(previous.exchangeRateBps + (inflationBps - 200) * 0.025 - (previous.rateBps - 350) * 0.018 - (exports - imports) * 0.006, 5000, 20000);
  const bank = bankMeeting(previous, inflationBps, unemploymentBps, realGdp, context);
  const initialStocks: Stock[] = SECTORS.map((sector) => ({ stockId: 'cash', sector, quantity: previous.sectorCash[sector], unit: UNIT }));
  const simulated = simulateStockFlow(initialStocks, flows); const invariant = invariantReport(simulated);
  if (!invariant.valid || simulated.stocks.some((stock) => stock.quantity < 0)) throw new Error('Mandate cash accounting invariant failed');
  for (const stock of simulated.stocks) if (stock.quantity !== cash[stock.sector as MandateSector]) throw new Error('Mandate accounting disagrees with settlement');
  const accounts: MandateAccounts = freeze({ month: context.month,
    flows: simulated.flows.map((flow) => ({ id: flow.id, from: flow.fromSector as MandateSector, to: flow.toSector as MandateSector, kind: flow.kind, amount: flow.amount })),
    sectors: simulated.accounts.map((account) => ({ sector: account.sector as MandateSector, opening: account.opening, inflows: account.inflows, outflows: account.outflows, net: account.net, closing: account.closing })),
    cashBefore: sum(Object.values(previous.sectorCash)), cashAfter: sum(Object.values(cash)), conserved: true,
    governmentRevenue: taxRevenue, governmentExpenditure: spending, governmentBalance: taxRevenue - spending, borrowing, debtRepayment, interest,
    disposableIncome, foreignCashChange: imports - exports, unfundedSpending: requestedSpending - spending,
  });
  const economy = normalizeMandateEconomy({ treasury: cash.government, publicDebt, gdp: nominalGdp, debtToGdpBps: Math.round(publicDebt * 10000 / nominalGdp), inflationBps, unemploymentBps, rateBps: bank.rateBps, taxRevenue, spending, balance: taxRevenue - spending, realGdp, nominalGdp, priceIndexBps, consumption, investment, government, exports, imports, disposableIncome, currentAccount: exports - imports, exchangeRateBps, sectorCash: cash, bankGovernmentBonds: publicDebt });
  return freeze({ economy, accounts, bank, lastDebtChange: borrowing - debtRepayment,
    explanation: `Uzavřen měsíc ${context.month}: daně ${taxRevenue}, výdaje ${spending}, saldo ${taxRevenue - spending}, nové dluhopisy ${borrowing}, splaceno ${debtRepayment}. Převody a úroky nejsou součástí G; veřejná investice se nepočítá podruhé v I. Ceny převádějí nominální HDP na reálný. ${accounts.unfundedSpending > 0 ? `Nedostatek financování odložil výdaje ${accounts.unfundedSpending}.` : 'Veškeré peněžní toky mají protistranu.'}` });
}

export function normalizeMandateAccounts(value: unknown): MandateAccounts {
  const s = record(value, ['month', 'flows', 'sectors', 'cashBefore', 'cashAfter', 'conserved', 'governmentRevenue', 'governmentExpenditure', 'governmentBalance', 'borrowing', 'debtRepayment', 'interest', 'disposableIncome', 'foreignCashChange', 'unfundedSpending'], 'mandate accounts');
  const month = integer(s.month, 1, 1200);
  if (s.conserved !== true) throw new TypeError('Invalid mandate account conservation');
  const sectors = array(s.sectors, SECTORS.length).map((item, i) => {
    const a = record(item, ['sector', 'opening', 'inflows', 'outflows', 'net', 'closing'], 'sector account');
    if (a.sector !== SECTORS[i]) throw new TypeError('Invalid sector account ordering');
    return { sector: SECTORS[i], opening: integer(a.opening), inflows: integer(a.inflows), outflows: integer(a.outflows), net: integer(a.net, -MAX_MONEY), closing: integer(a.closing) };
  });
  const runningCash = Object.fromEntries(sectors.map((a) => [a.sector, a.opening])) as Record<MandateSector, number>;
  const flows = array(s.flows, FLOW_CONTRACT.length).map((item, i) => {
    const f = record(item, ['id', 'from', 'to', 'kind', 'amount'], 'account flow');
    const contract = FLOW_CONTRACT[i];
    if (f.id !== `${String(i).padStart(2, '0')}-${contract[0]}` || f.from !== contract[1] || f.to !== contract[2] || f.kind !== contract[3]) throw new TypeError('Invalid account flow');
    const amount = integer(f.amount);
    if (amount > runningCash[contract[1]]) throw new RangeError('Unfunded account transfer');
    runningCash[contract[1]] -= amount; runningCash[contract[2]] += amount;
    return { id: f.id as string, from: contract[1], to: contract[2], kind: contract[3], amount };
  });
  const simulation = simulateStockFlow(sectors.map((a) => ({ stockId: 'cash', sector: a.sector, quantity: a.opening, unit: UNIT })), flows.map((f) => ({ id: f.id, period: { cadence: 'monthly', index: month }, stockId: 'cash', fromSector: f.from, toSector: f.to, amount: f.amount, kind: f.kind, unit: UNIT })));
  const report: MandateAccounts = { month, flows, sectors, cashBefore: integer(s.cashBefore), cashAfter: integer(s.cashAfter), conserved: true, governmentRevenue: integer(s.governmentRevenue), governmentExpenditure: integer(s.governmentExpenditure), governmentBalance: integer(s.governmentBalance, -MAX_MONEY), borrowing: integer(s.borrowing), debtRepayment: integer(s.debtRepayment), interest: integer(s.interest), disposableIncome: integer(s.disposableIncome), foreignCashChange: integer(s.foreignCashChange, -MAX_MONEY), unfundedSpending: integer(s.unfundedSpending) };
  const amount = (name: string): number => flows.find((f) => f.id.endsWith(`-${name}`))?.amount ?? -MAX_MONEY;
  const tax = amount('income-tax') + amount('profit-tax');
  const spend = amount('debt-interest') + amount('benefits') + amount('health') + amount('education') + amount('public-investment') + amount('security') + amount('emergency-purchases');
  const expected = simulation.accounts.map((a) => ({ sector: a.sector, opening: a.opening, inflows: a.inflows, outflows: a.outflows, net: a.net, closing: a.closing }));
  if (!invariantReport(simulation).valid || JSON.stringify(expected) !== JSON.stringify(sectors) || report.cashBefore !== sum(sectors.map((a) => a.opening)) || report.cashAfter !== sum(sectors.map((a) => a.closing)) || report.cashBefore !== report.cashAfter || report.governmentRevenue !== tax || report.governmentExpenditure !== spend || report.governmentBalance !== tax - spend || report.borrowing !== amount('bond-issue') || report.debtRepayment !== amount('bond-redemption') || report.interest !== amount('debt-interest') || report.disposableIncome !== amount('wages') + amount('dividends') + amount('benefits') - amount('income-tax') || report.foreignCashChange !== sectors.find((a) => a.sector === 'foreign')!.net) throw new RangeError('Inconsistent mandate accounts');
  return freeze(report);
}

export function normalizeMandateBankReport(value: unknown): MandateBankReport {
  const s = record(value, ['meetingDate', 'nextMeetingDate', 'scheduled', 'previousRateBps', 'rateBps', 'proposedRateBps', 'yes', 'no', 'abstain', 'votes', 'reason'], 'bank report');
  if (typeof s.scheduled !== 'boolean' || typeof s.reason !== 'string' || s.reason.length < 1 || s.reason.length > 1000) throw new TypeError('Invalid bank report');
  const votes = array(s.votes, s.scheduled ? 5 : 0).map((item, i) => { const v = record(item, ['memberId', 'choice'], 'bank vote'); if (v.memberId !== `rada-${i + 1}` || !['yes', 'no', 'abstain'].includes(v.choice as string)) throw new TypeError('Invalid bank vote'); return { memberId: v.memberId as string, choice: v.choice as 'yes' | 'no' | 'abstain' }; });
  const result: MandateBankReport = { meetingDate: s.meetingDate === null ? null : date(s.meetingDate), nextMeetingDate: date(s.nextMeetingDate), scheduled: s.scheduled, previousRateBps: integer(s.previousRateBps, 0, 2000), rateBps: integer(s.rateBps, 0, 2000), proposedRateBps: integer(s.proposedRateBps, 0, 2000), yes: integer(s.yes, 0, 5), no: integer(s.no, 0, 5), abstain: integer(s.abstain, 0, 5), votes, reason: s.reason };
  if (result.scheduled !== (result.meetingDate !== null) || result.yes !== votes.filter((v) => v.choice === 'yes').length || result.no !== votes.filter((v) => v.choice === 'no').length || result.abstain !== votes.filter((v) => v.choice === 'abstain').length || result.rateBps !== (result.yes > result.no ? result.proposedRateBps : result.previousRateBps) || (result.meetingDate !== null && result.nextMeetingDate <= result.meetingDate) || (!result.scheduled && result.proposedRateBps !== result.previousRateBps)) throw new RangeError('Inconsistent mandate bank report');
  return freeze(result);
}
