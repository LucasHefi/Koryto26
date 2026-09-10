import type { MandateState } from '../mandate.ts';
import type { ExpandedActionDTO } from './command.ts';
import { EXPANDED_EXPLANATION_REGISTRY as REGISTRY, exactExpandedRecord } from './registry.ts';
import type { ExpandedOperationId } from './state.ts';

export type ExpandedMetric = keyof typeof REGISTRY.metrics;
export type ExpandedUnit = typeof REGISTRY.metrics[ExpandedMetric];
export type ExpandedCauseKind = typeof REGISTRY.kinds[number];
export interface ExpandedBreakdown {
  readonly componentId: typeof REGISTRY.components[number]['componentId'];
  readonly amount: number;
  readonly labelKey: typeof REGISTRY.components[number]['labelKey'];
}
export interface ExpandedCause {
  readonly schemaVersion: 1;
  readonly causeId: `cause:${string}`;
  readonly triggerOperationId: ExpandedOperationId;
  readonly originOperationId: ExpandedOperationId;
  readonly observedAt: string;
  readonly effectiveAt: string | null;
  readonly kind: ExpandedCauseKind;
  readonly publicEntityIds: readonly string[];
  readonly status: 'planned' | 'paid' | 'applied' | 'cancelled';
  readonly metric: ExpandedMetric;
  readonly unit: ExpandedUnit;
  readonly breakdown: readonly ExpandedBreakdown[];
  readonly provenance: 'simulated';
}
export type ExpandedBudgetOriginKind = 'scenario' | 'approved' | 'provisional';
export interface ExpandedMonthlyHistory {
  readonly period: number;
  readonly date: string;
  readonly operationId: ExpandedOperationId;
  readonly originalBudgetOperationId: ExpandedOperationId;
  readonly budgetOriginKind: ExpandedBudgetOriginKind;
  readonly relatedOperationIds: readonly ExpandedOperationId[];
  readonly revenue: number;
  readonly spending: number;
  readonly balance: number;
  readonly borrowing: number;
  readonly debtRepayment: number;
  readonly treasuryOpening: number;
  readonly treasuryClosing: number;
  readonly publicDebtOpening: number;
  readonly publicDebtClosing: number;
  readonly servicesBps: number;
  readonly approvalBps: number;
}
/** Private provenance bookkeeping; cash remains exclusively in MandateState. */
export interface ExpandedExplanationState {
  readonly causeCount: number;
  readonly causes: readonly ExpandedCause[];
  readonly pendingEffects: readonly ExpandedCause[];
  readonly monthlyHistory: readonly ExpandedMonthlyHistory[];
  readonly budgetOperationId: ExpandedOperationId;
  readonly budgetOriginKind: ExpandedBudgetOriginKind;
  readonly lawOperationId: ExpandedOperationId | null;
  readonly lawProposalOperationId: ExpandedOperationId | null;
  readonly crisisOperationId: ExpandedOperationId | null;
}

export function freezeExpandedData<T>(value: T): T {
  if (value !== null && typeof value === 'object') { for (const child of Object.values(value)) freezeExpandedData(child); Object.freeze(value); }
  return value;
}
export const expandedOrdinalId = (prefix: 'op' | 'cause', value: number): `${typeof prefix}:${string}` => `${prefix}:${String(value).padStart(4, '0')}`;
export function expandedOrdinal(value: unknown, prefix: 'op' | 'cause', maximum = Number.MAX_SAFE_INTEGER): number | undefined {
  if (typeof value !== 'string' || value.length > 64 || !value.startsWith(`${prefix}:`)) return undefined;
  const ordinal = Number(value.slice(prefix.length + 1));
  return Number.isSafeInteger(ordinal) && ordinal >= 1 && ordinal <= maximum && expandedOrdinalId(prefix, ordinal) === value ? ordinal : undefined;
}
export function expandedCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4)), month = Number(value.slice(5, 7)), day = Number(value.slice(8));
  const days = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}
export function expandedKnownPublicId(value: unknown, operationCount: number): value is string {
  return typeof value === 'string' && ((REGISTRY.publicEntityIds as readonly string[]).includes(value) || expandedOrdinal(value, 'op', operationCount) !== undefined);
}
export function expandedDenseArray(value: unknown, maximum: number): readonly unknown[] | undefined {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return undefined;
  const length = Object.getOwnPropertyDescriptor(value, 'length');
  if (length === undefined || !('value' in length) || !Number.isSafeInteger(length.value) || length.value < 0 || length.value > maximum || Reflect.ownKeys(value).length !== length.value + 1) return undefined;
  const result: unknown[] = [];
  for (let i = 0; i < length.value; i += 1) { const field = Object.getOwnPropertyDescriptor(value, String(i)); if (field === undefined || !field.enumerable || !('value' in field)) return undefined; result.push(field.value); }
  return result;
}
const integer = (value: unknown, minimum = 0, maximum = 1_000_000_000): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
const causeStatuses = { 'budget-approved': 'planned', 'law-enacted': 'planned', 'law-effective': 'applied', 'crisis-response': 'planned', payment: 'paid', 'metric-change': 'applied', 'effect-cancelled': 'cancelled' } as const;
const component = (name: string, amount: number): ExpandedBreakdown => {
  const entry = REGISTRY.components.find((item) => item.componentId === `commitment:${name}`);
  if (entry === undefined || !Number.isSafeInteger(amount)) throw new Error('Unregistered expanded breakdown');
  return { componentId: entry.componentId, amount: amount === 0 ? 0 : amount, labelKey: entry.labelKey };
};
const spendingNames = ['debt-interest', 'benefits', 'health', 'education', 'public-investment', 'security', 'emergency-purchases'] as const;

export function normalizeExpandedCause(input: unknown, operationCount: number, date: string): ExpandedCause | undefined {
  const s = exactExpandedRecord(input, ['schemaVersion', 'causeId', 'triggerOperationId', 'originOperationId', 'observedAt', 'effectiveAt', 'kind', 'publicEntityIds', 'status', 'metric', 'unit', 'breakdown', 'provenance']);
  if (s === undefined || s.schemaVersion !== 1 || s.provenance !== 'simulated' || expandedOrdinal(s.causeId, 'cause') === undefined || expandedOrdinal(s.triggerOperationId, 'op', operationCount) === undefined || expandedOrdinal(s.originOperationId, 'op', expandedOrdinal(s.triggerOperationId, 'op')!) === undefined || !expandedCalendarDate(s.observedAt) || s.observedAt > date || s.effectiveAt !== null && !expandedCalendarDate(s.effectiveAt) || typeof s.kind !== 'string' || !Object.hasOwn(causeStatuses, s.kind) || typeof s.metric !== 'string' || !Object.hasOwn(REGISTRY.metrics, s.metric)) return undefined;
  const kind = s.kind as ExpandedCauseKind, metric = s.metric as ExpandedMetric;
  if (s.status !== causeStatuses[kind] || s.unit !== REGISTRY.metrics[metric] || s.status !== 'planned' && s.effectiveAt !== null && s.effectiveAt > s.observedAt || s.status === 'planned' && s.effectiveAt !== null && s.effectiveAt < s.observedAt) return undefined;
  const refs = expandedDenseArray(s.publicEntityIds, 8), rawBreakdown = expandedDenseArray(s.breakdown, 8);
  if (refs === undefined || rawBreakdown === undefined || refs.some((id) => !expandedKnownPublicId(id, expandedOrdinal(s.triggerOperationId, 'op')!)) || new Set(refs).size !== refs.length) return undefined;
  const breakdown: ExpandedBreakdown[] = [];
  for (const raw of rawBreakdown) {
    const item = exactExpandedRecord(raw, ['componentId', 'amount', 'labelKey']);
    const entry = item === undefined ? undefined : REGISTRY.components.find((value) => value.componentId === item.componentId && value.labelKey === item.labelKey);
    if (item === undefined || entry === undefined || !integer(item.amount, -1_000_000_000)) return undefined;
    breakdown.push({ componentId: entry.componentId, amount: item.amount === 0 ? 0 : item.amount, labelKey: entry.labelKey });
  }
  const names = breakdown.map((item) => item.componentId.slice('commitment:'.length));
  const same = (expected: readonly string[]): boolean => JSON.stringify(names) === JSON.stringify(expected);
  if (metric === 'none' ? breakdown.length !== 0 : breakdown.length === 0) return undefined;
  if (kind === 'payment') {
    if (metric === 'revenue' ? !same(['income-tax', 'profit-tax']) : metric === 'spending' ? !same(spendingNames) : metric === 'balance' ? !same(['revenue', 'spending']) : true) return undefined;
    if (breakdown.some((item, i) => metric === 'balance' && i === 1 ? item.amount > 0 : item.amount < 0)) return undefined;
  } else if (kind === 'metric-change') {
    if (metric === 'public-debt' ? !same(['borrowing', 'repayment']) : metric === 'treasury' ? !same(['revenue', 'spending', 'borrowing', 'repayment']) : metric === 'services' ? !same(['services-change']) : metric === 'approval' ? !same(['approval-change']) : true) return undefined;
    if ((metric === 'services' || metric === 'approval') && breakdown.some((item) => !integer(item.amount, -10000, 10000) || item.amount % 100 !== 0)) return undefined;
    if ((metric === 'public-debt' || metric === 'treasury') && breakdown.some((item) => ['commitment:repayment', 'commitment:spending'].includes(item.componentId) ? item.amount > 0 : item.amount < 0)) return undefined;
  } else if (kind === 'crisis-response') { if (metric !== 'spending' || !same(['requested-response']) || !integer(breakdown[0].amount, 0, 400)) return undefined; }
  else if (metric !== 'none') return undefined;
  return freezeExpandedData({ schemaVersion: 1, causeId: s.causeId as ExpandedCause['causeId'], triggerOperationId: s.triggerOperationId as ExpandedOperationId, originOperationId: s.originOperationId as ExpandedOperationId, observedAt: s.observedAt, effectiveAt: s.effectiveAt as string | null, kind, publicEntityIds: refs as string[], status: causeStatuses[kind], metric, unit: REGISTRY.metrics[metric], breakdown, provenance: 'simulated' });
}

export function normalizeExpandedMonthlyHistory(input: unknown, operationCount: number, date: string): ExpandedMonthlyHistory | undefined {
  const keys = ['period', 'date', 'operationId', 'originalBudgetOperationId', 'budgetOriginKind', 'relatedOperationIds', 'revenue', 'spending', 'balance', 'borrowing', 'debtRepayment', 'treasuryOpening', 'treasuryClosing', 'publicDebtOpening', 'publicDebtClosing', 'servicesBps', 'approvalBps'] as const;
  const s = exactExpandedRecord(input, keys);
  if (s === undefined || !integer(s.period, 1, 36) || !expandedCalendarDate(s.date) || s.date > date || expandedOrdinal(s.operationId, 'op', operationCount) === undefined || expandedOrdinal(s.originalBudgetOperationId, 'op', expandedOrdinal(s.operationId, 'op')!) === undefined || !['scenario', 'approved', 'provisional'].includes(s.budgetOriginKind as string)) return undefined;
  const refs = expandedDenseArray(s.relatedOperationIds, 8);
  if (refs === undefined || refs.some((id) => expandedOrdinal(id, 'op', expandedOrdinal(s.operationId, 'op')!) === undefined) || new Set(refs).size !== refs.length || !refs.includes(s.originalBudgetOperationId)) return undefined;
  for (const key of ['revenue', 'spending', 'borrowing', 'debtRepayment', 'treasuryOpening', 'treasuryClosing', 'publicDebtOpening', 'publicDebtClosing'] as const) if (!integer(s[key])) return undefined;
  if (!integer(s.balance, -1_000_000_000) || !integer(s.servicesBps, 0, 10000) || !integer(s.approvalBps, 0, 10000) || s.servicesBps % 100 !== 0 || s.approvalBps % 100 !== 0) return undefined;
  const n = s as unknown as ExpandedMonthlyHistory;
  if (n.balance !== n.revenue - n.spending || n.treasuryClosing - n.treasuryOpening !== n.balance + n.borrowing - n.debtRepayment || n.publicDebtClosing - n.publicDebtOpening !== n.borrowing - n.debtRepayment || n.budgetOriginKind === 'scenario' && n.originalBudgetOperationId !== 'op:0001') return undefined;
  return freezeExpandedData({ period: n.period, date: n.date, operationId: n.operationId, originalBudgetOperationId: n.originalBudgetOperationId, budgetOriginKind: n.budgetOriginKind, relatedOperationIds: refs as ExpandedOperationId[], revenue: n.revenue, spending: n.spending, balance: n.balance, borrowing: n.borrowing, debtRepayment: n.debtRepayment, treasuryOpening: n.treasuryOpening, treasuryClosing: n.treasuryClosing, publicDebtOpening: n.publicDebtOpening, publicDebtClosing: n.publicDebtClosing, servicesBps: n.servicesBps, approvalBps: n.approvalBps });
}

export function createExpandedExplanations(): ExpandedExplanationState {
  return freezeExpandedData({ causeCount: 0, causes: [], pendingEffects: [], monthlyHistory: [], budgetOperationId: 'op:0001', budgetOriginKind: 'scenario', lawOperationId: null, lawProposalOperationId: null, crisisOperationId: null });
}

/** Records actual transitions after the original reducer has committed them. */
export function explainExpandedAction(previous: ExpandedExplanationState, before: MandateState, after: MandateState, command: ExpandedActionDTO, operationId: ExpandedOperationId): ExpandedExplanationState {
  let budgetOperationId = previous.budgetOperationId, budgetOriginKind = previous.budgetOriginKind, lawOperationId = previous.lawOperationId, lawProposalOperationId = previous.lawProposalOperationId, crisisOperationId = previous.crisisOperationId;
  let pending = [...previous.pendingEffects], history = [...previous.monthlyHistory];
  const added: ExpandedCause[] = [];
  const emit = (kind: ExpandedCauseKind, origin: ExpandedOperationId, effectiveAt: string | null, metric: ExpandedMetric = 'none', breakdown: readonly ExpandedBreakdown[] = [], refs: readonly string[] = []): ExpandedCause => {
    const cause: ExpandedCause = freezeExpandedData({ schemaVersion: 1, causeId: expandedOrdinalId('cause', previous.causeCount + added.length + 1) as ExpandedCause['causeId'], triggerOperationId: operationId, originOperationId: origin, observedAt: after.date, effectiveAt, kind, publicEntityIds: [...new Set(refs)], status: causeStatuses[kind], metric, unit: REGISTRY.metrics[metric], breakdown, provenance: 'simulated' });
    if (cause.publicEntityIds.length > 8 || added.length >= 8 || !Number.isSafeInteger(previous.causeCount + added.length + 1)) throw new Error('Expanded cause budget exceeded');
    added.push(cause); return cause;
  };
  // Existing effective laws survive the month boundary. This keeps a truthful
  // link to the latest enacted law, not a claim that it alone caused the bill.
  if (after.round !== before.round) { lawProposalOperationId = null; crisisOperationId = null; }
  if (after.round !== before.round && after.career.role === 'opposition') {
    // The existing reducer makes the current administration's new budget here.
    // Its origin is this observed transition, never the former player's vote.
    budgetOperationId = operationId;
    budgetOriginKind = after.fiscal.status === 'approved' ? 'approved' : 'provisional';
    pending = pending.filter((cause) => cause.kind !== 'budget-approved');
    if (after.fiscal.status === 'approved') pending.push(emit('budget-approved', operationId, after.settlementOn, 'none', [], ['policy:budget', `actor:${after.institutions.government}`]));
  }
  const chosen = command.action.kind === 'choose' ? command.action : undefined;
  if (chosen?.intent === 'policy' && chosen.choice !== 'maintain') lawProposalOperationId = operationId;
  const budgetFinished = ['budget-vote', 'budget-return'].includes(before.stage) && after.stage === 'allocation';
  // Supporting an already approved budget does not replace its pending origin.
  const oppositionApproval = chosen?.intent === 'opposition' && chosen.choice === 'compromise' && before.fiscal.status !== 'approved';
  if (budgetFinished || oppositionApproval) {
    if (after.fiscal.status === 'approved') {
      budgetOperationId = operationId; budgetOriginKind = 'approved';
      pending = pending.filter((cause) => cause.kind !== 'budget-approved');
      pending.push(emit('budget-approved', operationId, after.settlementOn, 'none', [], ['policy:budget']));
    } else if (chosen?.intent === 'institution' && chosen.choice === 'withdraw') {
      // This is an actual decision to continue under the prior ceiling, not an approval.
      budgetOperationId = operationId; budgetOriginKind = 'provisional';
      emit('effect-cancelled', operationId, null, 'none', [], ['policy:budget']);
    }
  }
  if (before.legislation.status !== 'passed' && after.legislation.status === 'passed') {
    lawOperationId = operationId;
    pending.push(emit('law-enacted', operationId, after.legislation.effectiveOn, 'none', [], [`policy:${after.policy!.id}`]));
  }
  if (before.legislation.status !== 'failed' && after.legislation.status === 'failed' && lawProposalOperationId !== null) {
    emit('effect-cancelled', lawProposalOperationId, null, 'none', [], [`policy:${after.policy!.id}`, lawProposalOperationId]);
    lawProposalOperationId = null;
  }
  if (after.event !== null && after.event.resolved && (before.event?.id !== after.event.id || !before.event.resolved)) {
    crisisOperationId = operationId;
    const requested = after.eventCost - (before.event?.id === after.event.id ? before.eventCost : 0);
    const crisis = emit('crisis-response', operationId, after.settlementOn, 'spending', [component('requested-response', requested)], ['chain:crisis', `actor:${after.institutions.government}`]);
    pending.push(crisis);
  }
  if (!before.implemented && after.implemented) {
    if (lawOperationId === null) throw new Error('Law effect without its accepted origin');
    emit('law-effective', lawOperationId, after.legislation.effectiveOn, 'none', [], [`policy:${after.policy!.id}`, lawOperationId]);
    pending = pending.filter((cause) => cause.kind !== 'law-enacted' || cause.originOperationId !== lawOperationId);
  }
  const closed = after.settledMonths !== before.settledMonths;
  if (closed) {
    const accounts = after.fiscal.accounts;
    if (accounts === null || accounts.month !== before.settledMonths + 1 || after.settledMonths !== before.settledMonths + 1 || history.at(-1)?.period === accounts.month) throw new Error('Expanded duplicate or missing settlement');
    const amount = (name: string): number => { const flow = accounts.flows.find((value) => value.id.slice(3) === name); if (flow === undefined) throw new Error('Missing original ledger component'); return flow.amount; };
    const relatedOperationIds = [...new Set([budgetOperationId, ...(lawOperationId === null ? [] : [lawOperationId]), ...(crisisOperationId === null ? [] : [crisisOperationId])])];
    const row: ExpandedMonthlyHistory = { period: accounts.month, date: after.date, operationId, originalBudgetOperationId: budgetOperationId, budgetOriginKind, relatedOperationIds, revenue: accounts.governmentRevenue, spending: accounts.governmentExpenditure, balance: accounts.governmentBalance, borrowing: accounts.borrowing, debtRepayment: accounts.debtRepayment, treasuryOpening: before.economy.treasury, treasuryClosing: after.economy.treasury, publicDebtOpening: before.economy.publicDebt, publicDebtClosing: after.economy.publicDebt, servicesBps: after.society.services * 100, approvalBps: after.society.approval * 100 };
    if (normalizeExpandedMonthlyHistory(row, Number(operationId.slice(3)), after.date) === undefined || row.revenue !== amount('income-tax') + amount('profit-tax') || row.spending !== spendingNames.reduce((sum, name) => sum + amount(name), 0)) throw new Error('Expanded explanation disagrees with original ledger');
    history.push(freezeExpandedData(row)); history = history.slice(-60);
    emit('payment', budgetOperationId, after.date, 'revenue', [component('income-tax', amount('income-tax')), component('profit-tax', amount('profit-tax'))], relatedOperationIds);
    emit('payment', budgetOperationId, after.date, 'spending', spendingNames.map((name) => component(name, amount(name))), relatedOperationIds);
    emit('payment', budgetOperationId, after.date, 'balance', [component('revenue', row.revenue), component('spending', -row.spending)], relatedOperationIds);
    emit('metric-change', budgetOperationId, after.date, 'public-debt', [component('borrowing', row.borrowing), component('repayment', -row.debtRepayment)], relatedOperationIds);
    emit('metric-change', budgetOperationId, after.date, 'treasury', [component('revenue', row.revenue), component('spending', -row.spending), component('borrowing', row.borrowing), component('repayment', -row.debtRepayment)], relatedOperationIds);
    pending = pending.filter((cause) => cause.kind !== 'budget-approved' && cause.kind !== 'crisis-response');
  }
  for (const metric of ['services', 'approval'] as const) {
    if (closed || before.society[metric] !== after.society[metric]) emit('metric-change', operationId, after.date, metric, [component(`${metric}-change`, (after.society[metric] - before.society[metric]) * 100)]);
  }
  if (pending.length > 16) throw new Error('Expanded pending-effect budget exceeded');
  return freezeExpandedData({ causeCount: previous.causeCount + added.length, causes: [...previous.causes, ...added].slice(-120), pendingEffects: pending, monthlyHistory: history, budgetOperationId, budgetOriginKind, lawOperationId, lawProposalOperationId, crisisOperationId });
}
