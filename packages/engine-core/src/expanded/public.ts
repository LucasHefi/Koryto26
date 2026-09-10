import { validateMandateProjection, type MandateProjection } from '../mandate.ts';
import { boundedUtf8Length } from './command.ts';
import { exactExpandedRecord, checkExpandedClone, resolveExpandedProfile, type ExpandedIdentity } from './registry.ts';
import { expandedCalendarDate, expandedDenseArray, expandedOrdinal, freezeExpandedData, normalizeExpandedCause, normalizeExpandedMonthlyHistory, type ExpandedCause, type ExpandedExplanationState, type ExpandedMonthlyHistory } from './explanations.ts';
import type { ExpandedOperationId } from './state.ts';

export interface ExpandedProjection {
  readonly schemaVersion: 3;
  readonly provenance: 'simulated';
  readonly identity: ExpandedIdentity;
  readonly date: string;
  readonly dayIndex: number;
  readonly phase: MandateProjection['phase'];
  readonly stage: MandateProjection['stage'];
  readonly operationId: ExpandedOperationId;
  /** Explicit legacy PUBLIC model. Never a canonical snapshot or private base. */
  readonly simulation: MandateProjection;
  readonly causes: readonly ExpandedCause[];
  readonly causeCount: number;
  readonly pendingEffects: readonly ExpandedCause[];
  readonly monthlyHistory: readonly ExpandedMonthlyHistory[];
}
export const EXPANDED_PUBLIC_LIMITS = Object.freeze({ maxUtf8Bytes: 262144, maxDepth: 16, maxNodes: 12000, maxTotalKeys: 8000, maxObjectKeys: 64, maxArrayItems: 120, maxStringUnits: 2500, maxAggregateStringUnits: 100000 });
/** Separate engine-only mechanism budget: exactly 1000 private cohort records fit. */
export const EXPANDED_CANONICAL_BASE_LIMITS = Object.freeze({ maxUtf8Bytes: 262144, maxDepth: 16, maxNodes: 12000, maxTotalKeys: 8000, maxObjectKeys: 64, maxArrayItems: 1000, maxStringUnits: 2500, maxAggregateStringUnits: 100000 });

/** Depth-limited inspection precedes cloning and serialization of caller records. */
function detachExpandedData(input: unknown, limits: { readonly [K in keyof typeof EXPANDED_PUBLIC_LIMITS]: number }): unknown | undefined {
  try {
    const ancestors = new Set<object>();
    let nodes = 0, keys = 0, strings = 0, bytes = 0;
    const addBytes = (count: number): void => { bytes += count; if (bytes > limits.maxUtf8Bytes) throw new Error('Expanded byte budget'); };
    const string = (value: string): void => {
      strings += value.length;
      if (value.length > limits.maxStringUnits || strings > limits.maxAggregateStringUnits) throw new Error('Expanded string budget');
      const size = boundedUtf8Length(JSON.stringify(value), limits.maxUtf8Bytes - bytes);
      if (size === undefined) throw new Error('Public byte budget'); addBytes(size);
    };
    const visit = (value: unknown, depth: number): unknown => {
      nodes += 1;
      if (nodes > limits.maxNodes || depth > limits.maxDepth) throw new Error('Expanded traversal budget');
      if (value === null) { addBytes(4); return null; }
      if (typeof value === 'string') { string(value); return value; }
      if (typeof value === 'boolean') { addBytes(value ? 4 : 5); return value; }
      if (typeof value === 'number' && Number.isSafeInteger(value)) { addBytes(String(value).length); return value === 0 ? 0 : value; }
      if (typeof value !== 'object' || ancestors.has(value)) throw new Error('Public data-only boundary');
      ancestors.add(value);
      let output: unknown;
      if (Array.isArray(value)) {
        const array = expandedDenseArray(value, limits.maxArrayItems);
        if (array === undefined) throw new Error('Public array boundary');
        addBytes(2 + Math.max(0, array.length - 1)); output = array.map((entry) => visit(entry, depth + 1));
      } else {
        const prototype = Object.getPrototypeOf(value);
        if (prototype !== Object.prototype && prototype !== null) throw new Error('Public prototype boundary');
        const ownKeys = Reflect.ownKeys(value);
        keys += ownKeys.length;
        if (ownKeys.length > limits.maxObjectKeys || keys > limits.maxTotalKeys) throw new Error('Expanded key budget');
        const record: Record<string, unknown> = {};
        addBytes(2 + Math.max(0, ownKeys.length - 1));
        for (const key of ownKeys) {
          if (typeof key !== 'string') throw new Error('Public symbol boundary');
          const field = Object.getOwnPropertyDescriptor(value, key);
          if (field === undefined || !field.enumerable || !('value' in field)) throw new Error('Public accessor boundary');
          string(key); addBytes(1);
          Object.defineProperty(record, key, { value: visit(field.value, depth + 1), enumerable: true, writable: true, configurable: true });
        }
        output = record;
      }
      ancestors.delete(value); return output;
    };
    const result = visit(input, 0);
    return checkExpandedClone(input) ? freezeExpandedData(result) : undefined;
  } catch { return undefined; }
}

export function detachExpandedPublicData(input: unknown): unknown | undefined { return detachExpandedData(input, EXPANDED_PUBLIC_LIMITS); }
/** Internal engine path; this does not make canonical state a public DTO. */
export function detachExpandedCanonicalBase(input: unknown): unknown | undefined { return detachExpandedData(input, EXPANDED_CANONICAL_BASE_LIMITS); }

type PublicExplanations = Pick<ExpandedProjection, 'causes' | 'causeCount' | 'pendingEffects' | 'monthlyHistory'>;
function normalizeCollections(raw: Record<string, unknown>, operationCount: number, date: string, simulation: MandateProjection): PublicExplanations | undefined {
  if (typeof raw.causeCount !== 'number' || !Number.isSafeInteger(raw.causeCount) || raw.causeCount < 0 || Math.ceil(raw.causeCount / 8) > operationCount) return undefined;
  const causeData = expandedDenseArray(raw.causes, 120), pendingData = expandedDenseArray(raw.pendingEffects, 16), historyData = expandedDenseArray(raw.monthlyHistory, 60);
  if (causeData === undefined || pendingData === undefined || historyData === undefined || causeData.length !== Math.min(raw.causeCount, 120)) return undefined;
  const causes: ExpandedCause[] = [], pendingEffects: ExpandedCause[] = [], monthlyHistory: ExpandedMonthlyHistory[] = [];
  const perOperation = new Map<string, number>();
  for (const [index, value] of causeData.entries()) {
    const cause = normalizeExpandedCause(value, operationCount, date), prior = causes.at(-1);
    if (cause === undefined || expandedOrdinal(cause.causeId, 'cause') !== raw.causeCount - causeData.length + index + 1 || prior !== undefined && (expandedOrdinal(prior.triggerOperationId, 'op')! > expandedOrdinal(cause.triggerOperationId, 'op')! || prior.observedAt > cause.observedAt)) return undefined;
    const count = (perOperation.get(cause.triggerOperationId) ?? 0) + 1;
    if (count > 8) return undefined;
    perOperation.set(cause.triggerOperationId, count); causes.push(cause);
  }
  for (const value of pendingData) {
    const cause = normalizeExpandedCause(value, operationCount, date);
    if (cause === undefined || cause.status !== 'planned' || cause.effectiveAt === null || cause.effectiveAt <= date || pendingEffects.some((entry) => entry.kind === cause.kind) || !causes.some((entry) => entry.causeId === cause.causeId && JSON.stringify(entry) === JSON.stringify(cause))) return undefined;
    pendingEffects.push(cause);
  }
  for (const [index, value] of historyData.entries()) {
    const row = normalizeExpandedMonthlyHistory(value, operationCount, date), previous = monthlyHistory.at(-1);
    if (row === undefined || row.period !== index + 1 || previous !== undefined && (row.date <= previous.date || expandedOrdinal(row.operationId, 'op')! <= expandedOrdinal(previous.operationId, 'op')! || row.treasuryOpening !== previous.treasuryClosing || row.publicDebtOpening !== previous.publicDebtClosing) || previous === undefined && (row.treasuryOpening !== 120 || row.publicDebtOpening !== (simulation.mode === 'crisis' ? 9000 : 6000))) return undefined;
    monthlyHistory.push(row);
  }
  const accounts = simulation.fiscal.accounts, latest = monthlyHistory.at(-1);
  if (accounts === null ? latest !== undefined : latest === undefined || latest.period !== accounts.month || latest.date > date || latest.revenue !== accounts.governmentRevenue || latest.spending !== accounts.governmentExpenditure || latest.balance !== accounts.governmentBalance || latest.borrowing !== accounts.borrowing || latest.debtRepayment !== accounts.debtRepayment || latest.treasuryClosing !== simulation.economy.treasury || latest.publicDebtClosing !== simulation.economy.publicDebt) return undefined;
  if (simulation.stage === 'communication' && latest !== undefined && (latest.date !== date || latest.servicesBps !== simulation.society.services * 100 || latest.approvalBps !== simulation.society.approval * 100)) return undefined;
  for (const cause of causes) {
    if (cause.kind !== 'payment' && !(cause.kind === 'metric-change' && ['treasury', 'public-debt'].includes(cause.metric))) continue;
    const row = monthlyHistory.find((entry) => entry.operationId === cause.triggerOperationId);
    if (row === undefined || cause.originOperationId !== row.originalBudgetOperationId || cause.observedAt !== row.date || cause.effectiveAt !== row.date || JSON.stringify(cause.publicEntityIds) !== JSON.stringify(row.relatedOperationIds)) return undefined;
    const sum = cause.breakdown.reduce((total, entry) => total + entry.amount, 0);
    const expected = cause.metric === 'revenue' ? row.revenue : cause.metric === 'spending' ? row.spending : cause.metric === 'balance' ? row.balance : cause.metric === 'public-debt' ? row.publicDebtClosing - row.publicDebtOpening : row.treasuryClosing - row.treasuryOpening;
    if (sum !== expected) return undefined;
    if (cause.metric === 'balance' && (cause.breakdown[0].amount !== row.revenue || cause.breakdown[1].amount !== -row.spending) || cause.metric === 'public-debt' && (cause.breakdown[0].amount !== row.borrowing || cause.breakdown[1].amount !== -row.debtRepayment) || cause.metric === 'treasury' && JSON.stringify(cause.breakdown.map((entry) => entry.amount)) !== JSON.stringify([row.revenue, -row.spending, row.borrowing, -row.debtRepayment])) return undefined;
    if (accounts !== null && row === latest && cause.kind === 'payment' && cause.metric !== 'balance' && cause.breakdown.some((entry) => accounts.flows.find((flow) => flow.id.slice(3) === entry.componentId.slice('commitment:'.length))?.amount !== entry.amount)) return undefined;
  }
  return freezeExpandedData({ causes, causeCount: raw.causeCount, pendingEffects, monthlyHistory });
}

/** Engine provenance normalizer; it is not a save import or proof of replay. */
export function normalizeExpandedExplanationState(input: unknown, operationCount: number, simulation: MandateProjection): ExpandedExplanationState | undefined {
  try {
    const raw = exactExpandedRecord(detachExpandedPublicData(input), ['causeCount', 'causes', 'pendingEffects', 'monthlyHistory', 'budgetOperationId', 'budgetOriginKind', 'lawOperationId', 'lawProposalOperationId', 'crisisOperationId']);
    if (raw === undefined || expandedOrdinal(raw.budgetOperationId, 'op', operationCount) === undefined || !['scenario', 'approved', 'provisional'].includes(raw.budgetOriginKind as string) || raw.budgetOriginKind === 'scenario' && raw.budgetOperationId !== 'op:0001') return undefined;
    for (const key of ['lawOperationId', 'lawProposalOperationId', 'crisisOperationId']) if (raw[key] !== null && expandedOrdinal(raw[key], 'op', operationCount) === undefined) return undefined;
    const collections = normalizeCollections(raw, operationCount, simulation.date, simulation);
    if (collections === undefined) return undefined;
    return freezeExpandedData({ causeCount: collections.causeCount, causes: collections.causes, pendingEffects: collections.pendingEffects, monthlyHistory: collections.monthlyHistory, budgetOperationId: raw.budgetOperationId as ExpandedOperationId, budgetOriginKind: raw.budgetOriginKind as ExpandedExplanationState['budgetOriginKind'], lawOperationId: raw.lawOperationId as ExpandedOperationId | null, lawProposalOperationId: raw.lawProposalOperationId as ExpandedOperationId | null, crisisOperationId: raw.crisisOperationId as ExpandedOperationId | null });
  } catch { return undefined; }
}

/** Explicit construction from already-normalized public data, in checkpoint order. */
export function buildExpandedProjection(identity: ExpandedIdentity, operationId: ExpandedOperationId, simulation: MandateProjection, explanations: PublicExplanations): ExpandedProjection {
  return freezeExpandedData({ schemaVersion: 3, provenance: 'simulated', identity, date: simulation.date, dayIndex: simulation.dayIndex, phase: simulation.phase, stage: simulation.stage, operationId, simulation, causes: explanations.causes, causeCount: explanations.causeCount, pendingEffects: explanations.pendingEffects, monthlyHistory: explanations.monthlyHistory });
}
export function validateExpandedProjection(input: unknown): ExpandedProjection | undefined {
  try {
    const raw = exactExpandedRecord(detachExpandedPublicData(input), ['schemaVersion', 'provenance', 'identity', 'date', 'dayIndex', 'phase', 'stage', 'operationId', 'simulation', 'causes', 'causeCount', 'pendingEffects', 'monthlyHistory']);
    if (raw === undefined || raw.schemaVersion !== 3 || raw.provenance !== 'simulated' || !expandedCalendarDate(raw.date)) return undefined;
    const operationCount = expandedOrdinal(raw.operationId, 'op'), profile = resolveExpandedProfile(raw.identity), simulation = validateMandateProjection(raw.simulation);
    if (operationCount === undefined || profile === undefined || simulation === undefined || simulation.mode !== profile.scenarioPack.content.mode || simulation.totalRounds !== profile.scenarioPack.content.totalMonths || simulation.date !== raw.date || simulation.dayIndex !== raw.dayIndex || simulation.phase !== raw.phase || simulation.stage !== raw.stage) return undefined;
    const collections = normalizeCollections(raw, operationCount, raw.date, simulation);
    return collections === undefined ? undefined : buildExpandedProjection(profile.identity, raw.operationId as ExpandedOperationId, simulation, collections);
  } catch { return undefined; }
}

/** Same public-marker algorithm as replayMarker; no import from a browser app. */
export function expandedPublicCheckpoint(seed: number, input: unknown): string | undefined {
  if (!Number.isSafeInteger(seed) || seed < 0) return undefined;
  const projection = validateExpandedProjection(input);
  if (projection === undefined) return undefined;
  const source = `${seed}|${JSON.stringify(projection)}`;
  let hash = 2_166_136_261;
  for (let i = 0; i < source.length; i += 1) { hash ^= source.charCodeAt(i); hash = Math.imul(hash, 16_777_619) >>> 0; }
  return `MVP-${hash.toString(16).padStart(8, '0').toUpperCase()}`;
}
