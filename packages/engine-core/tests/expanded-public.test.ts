import { describe, expect, it } from 'vitest';
import {
  EXPANDED_RULES_ID, EXPANDED_EXPLANATION_REGISTRY, EXPANDED_PUBLIC_LIMITS, EXPANDED_CANONICAL_BASE_LIMITS,
  createExpandedState, applyExpandedAction, normalizeExpandedState, toExpandedProjection, validateExpandedProjection,
  expandedPublicCheckpoint, forecastExpandedChoice, validateExpandedForecast,
  type ExpandedActionDTO, type ExpandedState, type ExpandedMode, type ExpandedProjection, type ExpandedCause,
} from '../src/expanded/index.ts';
import { detachExpandedPublicData } from '../src/expanded/public.ts';
import type { MandateState } from '../src/mandate.ts';

const fsModule = 'node:fs', urlModule = 'node:url', pathModule = 'node:path';
const fs = await import(fsModule) as { readFileSync(path: string, encoding: 'utf8'): string };
const urls = await import(urlModule) as { fileURLToPath(url: string): string };
const paths = await import(pathModule) as { resolve(...paths: string[]): string; dirname(path: string): string };
const repository = paths.resolve(paths.dirname(urls.fileURLToPath((import.meta as { readonly url: string }).url)), '../../..');
const fixed = (mode: ExpandedMode): { plan: { actions: { intent: string; choice: string }[] } } => JSON.parse(fs.readFileSync(paths.resolve(repository, `tests/golden-replays/campaign-v1-v2/${mode}.json`), 'utf8'));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const start = (mode: ExpandedMode): ExpandedActionDTO => ({ type: 'expanded-action', schemaVersion: 1, rulesId: EXPANDED_RULES_ID, action: { kind: 'start', mode, scenarioId: `fictional-expanded-3.0.0-${mode}` } });
const choose = (intent: string, choice: string): unknown => ({ type: 'expanded-action', schemaVersion: 1, rulesId: EXPANDED_RULES_ID, action: { kind: 'choose', intent, choice } });
const initial = (mode: ExpandedMode = 'crisis'): ExpandedState => createExpandedState({ seed: 260426, initialDate: '1993-02-02', mode }, start(mode))!;
const throws = (run: () => unknown): void => { let thrown = false; try { run(); } catch { thrown = true; } expect(thrown).toBe(true); };
const deeplyFrozen = (value: unknown): boolean => value === null || typeof value !== 'object' || Object.isFrozen(value) && Object.values(value).every(deeplyFrozen);
function step(state: ExpandedState, intent: string, choice: string): ExpandedState {
  const result = applyExpandedAction(state, choose(intent, choice));
  expect(result.accepted).toBe(true); expect(result.errorCode).toBe(null);
  const projection = toExpandedProjection(result.state);
  expect(validateExpandedProjection(projection)).toEqual(projection);
  expect(projection.operationId).toBe(result.operationId);
  expect(projection.causes.filter((cause) => cause.triggerOperationId === result.operationId).length <= 8).toBe(true);
  return result.state;
}
function prefix(mode: ExpandedMode, count: number): ExpandedState {
  let state = initial(mode);
  for (const action of fixed(mode).plan.actions.slice(1, count)) state = step(state, action.intent, action.choice);
  return state;
}
const sum = (cause: ExpandedCause): number => cause.breakdown.reduce((total, entry) => total + entry.amount, 0);
const longIt = it as unknown as (name: string, run: () => void, timeout: number) => void;
function advanceToMonthEnd(state: ExpandedState): ExpandedState {
  let current = state;
  for (let count = 0; count < 50 && toExpandedProjection(current).stage !== 'month-end'; count += 1) {
    const p = toExpandedProjection(current);
    const wanted: Record<string, string> = { opposition: 'oversight', 'respond-event': 'transparent', advance: 'month', communicate: 'facts', campaign: 'rest' };
    const action = p.simulation.actions.find((candidate) => candidate.choice === wanted[candidate.intent]);
    if (action === undefined) throw new Error(`No month-end path at ${p.stage}`);
    current = step(current, action.intent, action.choice);
  }
  expect(toExpandedProjection(current).stage).toBe('month-end'); return current;
}

describe('expanded public state and actual ledger explanations', () => {
  it('links approval, delayed law effectiveness, crisis promise and the complete shared payment', () => {
    const plannedState = prefix('crisis', 9), planned = toExpandedProjection(plannedState);
    const budget = planned.causes.find((cause) => cause.kind === 'budget-approved')!;
    const law = planned.causes.find((cause) => cause.kind === 'law-enacted')!;
    const crisis = planned.causes.find((cause) => cause.kind === 'crisis-response')!;
    expect(budget.originOperationId).toBe('op:0003'); expect(law.originOperationId).toBe('op:0008'); expect(crisis.originOperationId).toBe('op:0009');
    expect(planned.pendingEffects.length).toBe(3); expect(planned.simulation.fiscal.accounts).toBe(null);
    expect(planned.causes.some((cause) => cause.kind === 'payment')).toBe(false);
    expect(law.effectiveAt).toBe('1993-02-09'); expect(sum(crisis)).toBe(planned.simulation.event!.cost);
    const closedState = step(plannedState, 'advance', 'month'), closed = toExpandedProjection(closedState);
    expect(closed.pendingEffects).toEqual([]);
    expect(closed.causes.find((cause) => cause.causeId === crisis.causeId)).toEqual(crisis);
    const effective = closed.causes.find((cause) => cause.kind === 'law-effective')!;
    expect(effective.originOperationId).toBe(law.originOperationId); expect(effective.triggerOperationId).toBe('op:0010');
    expect(effective.effectiveAt).toBe('1993-02-09'); expect(effective.observedAt).toBe('1993-03-02');
    const payments = closed.causes.filter((cause) => cause.kind === 'payment'), accounts = closed.simulation.fiscal.accounts!;
    expect(payments.length).toBe(3);
    expect(sum(payments.find((cause) => cause.metric === 'revenue')!)).toBe(accounts.governmentRevenue);
    expect(sum(payments.find((cause) => cause.metric === 'spending')!)).toBe(accounts.governmentExpenditure);
    expect(sum(payments.find((cause) => cause.metric === 'balance')!)).toBe(accounts.governmentBalance);
    const spending = payments.find((cause) => cause.metric === 'spending')!;
    expect(spending.breakdown.length).toBe(7); expect(spending.publicEntityIds).toEqual(['op:0003', 'op:0008', 'op:0009']);
    expect(spending.originOperationId).toBe(budget.originOperationId);
    for (const item of spending.breakdown) expect(item.amount).toBe(accounts.flows.find((flow) => flow.id.slice(3) === item.componentId.slice('commitment:'.length))!.amount);
    const row = closed.monthlyHistory[0];
    expect(sum(closed.causes.find((cause) => cause.kind === 'metric-change' && cause.metric === 'treasury')!)).toBe(row.treasuryClosing - row.treasuryOpening);
    expect(sum(closed.causes.find((cause) => cause.kind === 'metric-change' && cause.metric === 'public-debt')!)).toBe(row.publicDebtClosing - row.publicDebtOpening);
    const rejected = applyExpandedAction(closedState, choose('advance', 'month'));
    expect(rejected.state).toBe(closedState); expect(rejected.operationId).toBe(null); expect(toExpandedProjection(rejected.state)).toEqual(closed);
    expect(deeplyFrozen(closed)).toBe(true);
    expect(normalizeExpandedState(clone(closedState))).toEqual(closedState);
    expect(closed.causes.every((cause) => cause.breakdown.every((entry) => !Object.is(entry.amount, -0)))).toBe(true);
  });

  it('applies a law exactly once on daily advance and preserves the original financial mechanics', () => {
    const beginning = prefix('crisis', 9), monthly = toExpandedProjection(step(beginning, 'advance', 'month'));
    let daily = beginning;
    for (let count = 0; toExpandedProjection(daily).stage === 'implementation' && count < 31; count += 1) daily = step(daily, 'advance', 'day');
    const result = toExpandedProjection(daily);
    expect(result.simulation).toEqual(monthly.simulation);
    expect(result.causes.filter((cause) => cause.kind === 'law-effective').length).toBe(1);
    expect(result.causes.filter((cause) => cause.kind === 'payment').length).toBe(3);
    expect(result.causes.find((cause) => cause.kind === 'law-effective')!.observedAt).toBe('1993-02-09');
    expect(result.monthlyHistory.length).toBe(1);
  });

  it('does not manufacture spending from a promise when financing is exhausted', () => {
    const funded = prefix('crisis', 9);
    const depleted = clone(funded) as ExpandedState & { base: MandateState };
    depleted.base = { ...depleted.base, economy: { ...depleted.base.economy, sectorCash: { banks: 0, firms: 0, foreign: 0, government: 120, households: 0 } } };
    expect(normalizeExpandedState(depleted) !== undefined).toBe(true);
    const closed = toExpandedProjection(step(depleted, 'advance', 'month'));
    const promised = closed.causes.find((cause) => cause.kind === 'crisis-response')!;
    const paid = closed.causes.find((cause) => cause.kind === 'payment' && cause.metric === 'spending')!;
    expect(sum(promised)).toBeGreaterThan(0);
    expect(paid.breakdown.find((entry) => entry.componentId === 'commitment:emergency-purchases')!.amount).toBe(0);
    expect(closed.simulation.fiscal.accounts!.unfundedSpending).toBeGreaterThan(0);
    expect(sum(paid)).toBe(closed.simulation.fiscal.accounts!.governmentExpenditure);
    expect(closed.pendingEffects).toEqual([]);
  });

  longIt('labels the complete shared emergency flow when crisis aid and a court remedy coincide', () => {
    let state = initial('crisis');
    for (let count = 0; count < 150 && toExpandedProjection(state).simulation.case.stage !== 'convicted'; count += 1) {
      const p = toExpandedProjection(state);
      const wanted: Record<string, string> = { budget: 'growth', allocate: 'capital', policy: p.simulation.levels.relief < 3 ? 'relief' : 'maintain', amend: 'retain', negotiate: 'cinder:tax-relief', vote: 'submit', institution: p.stage === 'court' ? 'review' : 'override', 'respond-event': p.simulation.case.stage === 'trial' ? 'transparent' : 'conceal', advance: 'month', communicate: 'campaign', campaign: 'canvass', next: 'continue', election: 'run' };
      const action = p.simulation.actions.find((entry) => entry.choice === wanted[entry.intent]) ?? p.simulation.actions.find((entry) => entry.choice !== 'retire');
      if (action === undefined) throw new Error('Missing legal-case scenario action');
      state = step(state, action.intent, action.choice);
    }
    const p = toExpandedProjection(state);
    expect(p.simulation.case.stage).toBe('convicted'); expect(p.simulation.round).toBe(4);
    expect(p.simulation.case.penalty).toBe(70); expect(p.simulation.event!.cost).toBe(48);
    const promise = [...p.causes].reverse().find((cause) => cause.kind === 'crisis-response')!;
    const payment = [...p.causes].reverse().find((cause) => cause.kind === 'payment' && cause.metric === 'spending')!;
    const shared = payment.breakdown.find((entry) => entry.componentId === 'commitment:emergency-purchases')!;
    expect(sum(promise)).toBe(48); expect(shared.amount).toBe(118); expect(shared.labelKey).toBe('expanded.sharedEmergency');
    expect(shared.amount).toBe(p.simulation.fiscal.accounts!.flows.find((flow) => flow.id.endsWith('emergency-purchases'))!.amount);
    expect(payment.originOperationId === promise.originOperationId).toBe(false); expect(payment.publicEntityIds).toContain(promise.originOperationId);
    expect(payment.breakdown.length).toBe(7); expect(p.pendingEffects).toEqual([]);
  }, 30000);

  it('cancels a withdrawn proposal without enacting it or rewriting existing cash', () => {
    let state = prefix('mandate', 4);
    state = step(state, 'policy', 'security'); const proposalId = toExpandedProjection(state).operationId;
    state = step(state, 'amend', 'retain'); state = step(state, 'negotiate', 'cinder:tax-relief'); state = step(state, 'vote', 'submit');
    const before = toExpandedProjection(state); expect(before.stage).toBe('senate');
    state = step(state, 'institution', 'withdraw');
    const after = toExpandedProjection(state), cancellation = after.causes.find((cause) => cause.kind === 'effect-cancelled')!;
    expect(cancellation.originOperationId).toBe(proposalId); expect(cancellation.status).toBe('cancelled'); expect(cancellation.metric).toBe('none'); expect(cancellation.breakdown).toEqual([]);
    expect(after.simulation.levels).toEqual(before.simulation.levels); expect(after.simulation.economy).toEqual(before.simulation.economy);
    expect(after.causes.some((cause) => cause.kind === 'law-enacted' || cause.kind === 'law-effective')).toBe(false);
  });

  longIt('keeps each opposition administration budget attached to its real transition operation', () => {
    const actions = fixed('career').plan.actions, formation = actions.findIndex((action) => action.intent === 'form-government');
    let state = prefix('career', formation);
    expect(toExpandedProjection(state).stage).toBe('formation');
    const oldBudget = toExpandedProjection(state).monthlyHistory.at(-1)!.originalBudgetOperationId;
    state = step(state, 'form-government', 'opposition');
    for (let month = 13; month <= 15; month += 1) {
      const opening = toExpandedProjection(state), budgetOrigin = opening.operationId;
      expect(opening.simulation.career.role).toBe('opposition');
      expect(budgetOrigin === oldBudget).toBe(false);
      expect(opening.simulation.fiscal.status).toBe('approved');
      const promise = opening.pendingEffects.find((cause) => cause.kind === 'budget-approved')!;
      expect(promise.originOperationId).toBe(budgetOrigin);
      state = step(state, 'opposition', 'compromise');
      const supported = toExpandedProjection(state);
      expect(supported.pendingEffects.filter((cause) => cause.kind === 'budget-approved')).toEqual(opening.pendingEffects.filter((cause) => cause.kind === 'budget-approved'));
      expect(supported.causes.filter((cause) => cause.kind === 'budget-approved')).toEqual(opening.causes.filter((cause) => cause.kind === 'budget-approved'));
      state = advanceToMonthEnd(state);
      const closed = toExpandedProjection(state), row = closed.monthlyHistory.at(-1)!;
      expect(row.period).toBe(month); expect(row.originalBudgetOperationId).toBe(budgetOrigin);
      expect(row.budgetOriginKind).toBe(opening.simulation.fiscal.status === 'approved' ? 'approved' : 'provisional');
      expect(closed.pendingEffects).toEqual([]);
      expect(closed.causes.find((cause) => cause.causeId === promise.causeId)).toEqual(promise);
      state = step(state, 'next', 'continue');
    }
  }, 30000);

  it('keeps scenario and explicitly chosen provisional origins distinct from budget approval', () => {
    let state = initial('crisis');
    state = step(state, 'budget', 'growth'); state = step(state, 'vote', 'submit');
    expect(toExpandedProjection(state).stage).toBe('budget-return');
    state = step(state, 'institution', 'withdraw'); const origin = toExpandedProjection(state).operationId;
    state = step(state, 'allocate', 'need'); state = step(state, 'policy', 'maintain');
    state = advanceToMonthEnd(state);
    const result = toExpandedProjection(state), row = result.monthlyHistory[0];
    expect(row.budgetOriginKind).toBe('provisional'); expect(row.originalBudgetOperationId).toBe(origin);
    expect(result.causes.some((cause) => cause.kind === 'budget-approved')).toBe(false);
    const scenario = normalizeExpandedState(initial('crisis')) as ExpandedState & { explanations: { budgetOriginKind: string; budgetOperationId: string } };
    expect(scenario.explanations.budgetOriginKind).toBe('scenario'); expect(scenario.explanations.budgetOperationId).toBe('op:0001');
  });
});

describe('expanded exact public boundaries', () => {
  it('rejects private data, inconsistent metadata and forged financial explanations', () => {
    const projection = toExpandedProjection(prefix('crisis', 10));
    const raw = (): Record<string, unknown> => clone(projection) as unknown as Record<string, unknown>;
    const invalid: unknown[] = [null, [], {}, { ...projection, base: {} }, { ...projection, seed: 1 }, { ...projection, schemaVersion: 2 }, { ...projection, provenance: 'historical' }, { ...projection, dayIndex: projection.dayIndex + 1 }, { ...projection, phase: 'complete' }, { ...projection, operationId: 'op:0000' }, { ...projection, identity: { ...projection.identity, rulePackHash: 'sha256:unknown' } }];
    const privateSimulation = raw(); privateSimulation.simulation = { ...projection.simulation, cohorts: [] }; invalid.push(privateSimulation);
    for (const change of [
      (p: any) => { p.causes[0].unknown = true; },
      (p: any) => { p.causes[0].originOperationId = 'op:9999'; },
      (p: any) => { p.causes[0].causeId = 'cause:0002'; },
      (p: any) => { p.causes[0].publicEntityIds = ['chain:hidden']; },
      (p: any) => { p.causes[0].effectiveAt = '1993-02-30'; },
      (p: any) => { p.causes.find((c: any) => c.metric === 'spending' && c.kind === 'payment').breakdown[0].amount += 1; },
      (p: any) => { p.causes.find((c: any) => c.metric === 'spending' && c.kind === 'payment').breakdown[0].labelKey = 'arbitrary'; },
      (p: any) => { p.causes.find((c: any) => c.metric === 'treasury').breakdown[1].amount *= -1; },
      (p: any) => { p.monthlyHistory[0].balance += 1; },
      (p: any) => { p.monthlyHistory[0].originalBudgetOperationId = 'op:9999'; },
      (p: any) => { p.monthlyHistory[0].treasuryClosing += 1; },
      (p: any) => { p.pendingEffects = [p.causes.find((c: any) => c.kind === 'payment')]; },
      (p: any) => { p.causeCount += 1; },
    ]) { const p = raw(); change(p); invalid.push(p); }
    for (const value of invalid) expect(validateExpandedProjection(value)).toBe(undefined);
    const result = validateExpandedProjection(clone(projection))!;
    expect(result).toEqual(projection); expect(deeplyFrozen(result)).toBe(true);
    const serialized = JSON.stringify(result);
    for (const forbidden of ['"base":', '"cohorts":', '"loyalty":', '"integrityRisk":', '"eventDemand":', '"concealedContracts":', '"campaignBoost":']) expect(serialized.includes(forbidden)).toBe(false);
    expect(expandedPublicCheckpoint(260426, result)).toMatch(/^MVP-[0-9A-F]{8}$/);
    expect(expandedPublicCheckpoint(260426, clone(result))).toBe(expandedPublicCheckpoint(260426, result));
    // Independent read-back of the normatively specified legacy marker algorithm.
    let marker = 2166136261;
    for (const unit of `${260426}|${JSON.stringify(result)}`.split('')) { marker ^= unit.charCodeAt(0); marker = Math.imul(marker, 16777619) >>> 0; }
    expect(expandedPublicCheckpoint(260426, result)).toBe(`MVP-${marker.toString(16).padStart(8, '0').toUpperCase()}`);
    expect(expandedPublicCheckpoint(-1, result)).toBe(undefined);
  });

  it('bounds input before clones and never invokes getters, including canonical explanations', () => {
    const projection = toExpandedProjection(initial());
    let calls = 0;
    const accessor = { ...projection };
    Object.defineProperty(accessor, 'causes', { enumerable: true, get() { calls += 1; return []; } });
    let deep: unknown = 0; for (let count = 0; count < 10000; count += 1) deep = { child: deep };
    const cycle: Record<string, unknown> = {}; cycle.child = cycle;
    const sparse = new Array(1);
    for (const value of [accessor, { ...projection, unknown: deep }, { ...projection, unknown: cycle }, new Proxy(projection, {}), { ...projection, simulation: new Proxy(projection.simulation, {}) }, { ...projection, causes: sparse }, { ...projection, [Symbol('hidden')]: true }, { ...projection, toJSON() { calls += 1; return projection; } }, Object.assign(Object.create({ inherited: true }), projection)]) expect(validateExpandedProjection(value)).toBe(undefined);
    const state = clone(initial()) as ExpandedState & { explanations: Record<string, unknown> };
    Object.defineProperty(state.explanations, 'causes', { enumerable: true, get() { calls += 1; return []; } });
    expect(normalizeExpandedState(state)).toBe(undefined); expect(applyExpandedAction(state, choose('budget', 'balanced')).errorCode).toBe('INVALID_STATE'); throws(() => toExpandedProjection(state));
    const baseGetter = clone(initial()) as ExpandedState & { base: Record<string, unknown> };
    Object.defineProperty(baseGetter.base, 'cohorts', { enumerable: true, get() { calls += 1; return []; } });
    expect(normalizeExpandedState(baseGetter)).toBe(undefined); expect(applyExpandedAction(baseGetter, choose('budget', 'balanced')).errorCode).toBe('INVALID_STATE'); throws(() => toExpandedProjection(baseGetter));
    const ordinary = clone(initial()) as ExpandedState & { base: Record<string, unknown> };
    for (const badBase of [{ ...ordinary.base, cohorts: Array(1001).fill({}) }, { ...ordinary.base, extra: deep }, { ...ordinary.base, extra: Array.from({ length: 1000 }, () => Array(20).fill(0)) }, { ...ordinary.base, extra: Array(100).fill('x'.repeat(2500)) }]) {
      const candidate = { ...ordinary, base: badBase };
      expect(normalizeExpandedState(candidate)).toBe(undefined); expect(applyExpandedAction(candidate, choose('budget', 'balanced')).errorCode).toBe('INVALID_STATE'); throws(() => toExpandedProjection(candidate));
    }
    expect(EXPANDED_CANONICAL_BASE_LIMITS.maxArrayItems).toBe(1000);
    expect(normalizeExpandedState(ordinary) !== undefined).toBe(true);
    expect(calls).toBe(0);
    expect(detachExpandedPublicData(Array.from({ length: 120 }, () => Array(120).fill(0)))).toBe(undefined);
    expect(detachExpandedPublicData(Array(120).fill('x'.repeat(2500)))).toBe(undefined);
    expect(detachExpandedPublicData(Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`key${i}`, 0])))).toBe(undefined);
    expect(detachExpandedPublicData('x'.repeat(2501))).toBe(undefined);
    expect(detachExpandedPublicData(Array(100).fill('🙂'.repeat(1200)))).toBe(undefined);
    const planned = toExpandedProjection(prefix('crisis', 9));
    // Deliberately construct a DAG; output reference identity is not an API promise.
    const shared = { ...clone(planned), pendingEffects: planned.pendingEffects.map((cause) => planned.causes.find((entry) => entry.causeId === cause.causeId)!) };
    shared.causes = planned.causes;
    expect(shared.pendingEffects[0] === shared.causes[0]).toBe(true);
    const detached = validateExpandedProjection(shared)!;
    expect(detached).toEqual(planned); expect(detached.causes[0] === shared.causes[0]).toBe(false);
  });
});

describe('expanded public-only conditional forecasts', () => {
  it('offers useful bounded cash ranges with explicit assumptions and unavailable branches', () => {
    const state = prefix('crisis', 8), projection = toExpandedProjection(state), original = JSON.stringify(projection), event = projection.simulation.event!;
    for (const [choice, maximum] of [['transparent', event.cost], ['targeted', Math.ceil(event.cost / 2)], ['conceal', 0]] as const) {
      const forecast = forecastExpandedChoice(projection, choose('respond-event', choice))![0];
      expect(forecast.status).toBe('estimated');
      if (forecast.status !== 'estimated') throw new Error('Expected supported forecast');
      expect(forecast.expectedRange).toEqual({ min: 0, max: maximum });
      expect(forecast.quality).toBe('scenario-estimate'); expect(forecast.metric).toBe('spending'); expect(forecast.unit).toBe('money');
      expect(forecast.assumptionIds).toEqual(EXPANDED_EXPLANATION_REGISTRY.assumptions.map((entry) => entry.id));
      expect(validateExpandedForecast(forecast, projection)).toEqual(forecast); expect(deeplyFrozen(forecast)).toBe(true);
      expect(forecastExpandedChoice(clone(projection), choose('respond-event', choice))![0]).toEqual(forecast);
    }
    const unavailable = forecastExpandedChoice(projection, choose('respond-event', 'transparent'), 2)![0];
    expect(unavailable.status).toBe('unavailable'); if (unavailable.status === 'unavailable') expect(unavailable.reason).toBe('unsupported-horizon');
    expect(Object.hasOwn(unavailable, 'expectedRange')).toBe(false);
    const missing = forecastExpandedChoice(toExpandedProjection(initial()), choose('respond-event', 'transparent'))![0];
    if (missing.status === 'unavailable') expect(missing.reason).toBe('missing-public-input'); else throw new Error('Missing event must remain unavailable');
    const unsupported = forecastExpandedChoice(projection, choose('budget', 'balanced'))![0];
    if (unsupported.status === 'unavailable') expect(unsupported.reason).toBe('unsupported-choice'); else throw new Error('Unsupported choice');
    expect(forecastExpandedChoice(projection, {}, 1)).toBe(undefined); expect(forecastExpandedChoice(projection, choose('respond-event', 'transparent'), 0)).toBe(undefined);
    expect(forecastExpandedChoice(state, choose('respond-event', 'transparent'))).toBe(undefined);
    expect(JSON.stringify(projection)).toBe(original);
  });

  it('rejects malformed forecast units, bounds, provenance, references and branch mixtures', () => {
    const projection = toExpandedProjection(prefix('crisis', 8)), forecast = forecastExpandedChoice(projection, choose('respond-event', 'transparent'))![0];
    for (const value of [{ ...forecast, unit: 'bps' }, { ...forecast, metric: 'none' }, { ...forecast, quality: '95-percent' }, { ...forecast, provenance: 'historical' }, { ...forecast, horizonMonths: 1.5 }, { ...forecast, horizonMonths: 13 }, { ...forecast, assumptionIds: ['assumption:hidden'] }, { ...forecast, publicInputRefs: ['op:9999'] }, { ...forecast, reason: 'missing-public-input' }, { ...forecast, expectedRange: { min: 2, max: 1 } }, { ...forecast, expectedRange: { min: NaN, max: 10 } }, { ...forecast, expectedRange: { min: 0, max: Number.MAX_SAFE_INTEGER + 1 } }, { ...forecast, expectedRange: { min: 0, max: 10, confidence: 95 } }, new Proxy(forecast, {})]) expect(validateExpandedForecast(value, projection)).toBe(undefined);
    expect(EXPANDED_PUBLIC_LIMITS.maxArrayItems).toBe(120);
  });
});
