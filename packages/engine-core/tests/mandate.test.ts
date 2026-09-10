import { describe, expect, it } from 'vitest';
import { applyMandateAction, createMandateState, isMandateChoice, normalizeMandateAction, normalizeMandateState, toMandateProjection, validateMandateProjection, type MandateAction, type MandateIntent, type MandateMode, type MandateState } from '../src/mandate.ts';

function throws(run: () => unknown): void { let thrown = false; try { run(); } catch { thrown = true; } expect(thrown).toBe(true); }
const longIt = it as unknown as (name: string, run: () => void, timeout: number) => void;
const command = (intent: MandateIntent, choice: string): MandateAction => ({ type: 'campaign-action', intent, choice });
function step(state: MandateState, intent: MandateIntent, choice: string): MandateState {
  const result = applyMandateAction(state, command(intent, choice));
  expect(result.errors).toEqual([]); expect(result.accepted).toBe(true);
  const s = result.state;
  expect(s.economy.balance).toBe(s.economy.taxRevenue - s.economy.spending);
  expect(s.economy.treasury).toBe(120 + s.cumulativeBalance + s.cumulativeBorrowing);
  expect(s.economy.publicDebt).toBe((s.mode === 'crisis' ? 9000 : 6000) + s.cumulativeBorrowing);
  expect(s.economy.gdp).toBe(12 * (s.economy.consumption + s.economy.investment + s.economy.government + s.economy.exports - s.economy.imports));
  expect(normalizeMandateState(s)).toEqual(s);
  expect(validateMandateProjection(toMandateProjection(s))).toEqual(toMandateProjection(s));
  expect(result.events).toEqual([{ type: 'campaign-command', intent, choice, date: s.date }]);
  return s;
}
type Strategy = 'good' | 'bad' | 'opposition';
function pick(s: MandateState, strategy: Strategy): MandateAction {
  const choices: Partial<Record<MandateIntent, string>> = {
    budget: strategy === 'bad' ? 'growth' : s.mode === 'crisis' ? 'prudent' : 'balanced', allocate: strategy === 'bad' ? 'capital' : 'need',
    policy: strategy === 'bad' ? s.levels.relief < 3 ? 'relief' : s.levels.security < 3 ? 'security' : 'maintain' : s.levels.education < 2 ? 'education' : s.levels.investment < 2 ? 'investment' : s.mode === 'crisis' && s.levels.stability < 1 ? 'stability' : 'maintain',
    amend: strategy === 'bad' ? 'retain' : 'balanced', negotiate: strategy === 'bad' ? 'cinder:tax-relief' : 'birch:services', institution: s.stage === 'court' ? 'review' : strategy === 'bad' ? 'override' : 'accept',
    'respond-event': strategy === 'bad' ? 'conceal' : 'transparent', advance: 'month', communicate: strategy === 'bad' ? 'campaign' : 'facts', campaign: strategy === 'bad' ? 'canvass' : s.career.resources >= 6 ? 'research' : 'rest', next: 'continue', election: 'run', 'form-government': strategy === 'opposition' ? 'opposition' : 'birch:services', opposition: 'oversight',
  };
  const actions = toMandateProjection(s).actions;
  const a = actions.find((a) => a.choice === choices[a.intent]) ?? actions.find((a) => a.choice !== 'retire');
  if (a === undefined) throw new Error('No game action');
  return command(a.intent, a.choice);
}
function play(mode: MandateMode, strategy: Strategy, seed = 260426, date = '2026-01-01', checked = true): { state: MandateState; log: readonly MandateAction[] } {
  let s = createMandateState(seed, date, mode); const log: MandateAction[] = [];
  while (s.phase !== 'complete' && log.length < 1800) { const a = pick(s, strategy); s = checked ? step(s, a.intent, a.choice) : applyMandateAction(s, a).state; log.push(a); }
  expect(s.phase).toBe('complete'); return { state: s, log };
}
function until(state: MandateState, stage: MandateState['stage'], strategy: Strategy = 'good'): MandateState { let s = state; for (let n = 0; s.stage !== stage && n < 100; n += 1) { const a = pick(s, strategy); s = step(s, a.intent, a.choice); } expect(s.stage).toBe(stage); return s; }

describe('version 2 complete fictional strategy', () => {
  longIt('plays a winning annual mandate and a distinct losing strategy on the product default seed', () => {
    const good = play('mandate', 'good'); const bad = play('mandate', 'bad');
    expect(good.state.ending!.result).toBe('victory'); expect(bad.state.ending!.result).toBe('defeat');
    expect(good.state.settledMonths).toBe(12); expect(bad.state.settledMonths).toBe(12);
    expect(good.state.election!.seats[0] > bad.state.election!.seats[0]).toBe(true);
    expect(good.state.regions.every((r) => r.services >= 50)).toBe(true);
    expect(good.log.length < 200).toBe(true); expect(toMandateProjection(good.state).actions).toEqual([]);
  }, 30000);
  it('offers a recoverable crisis with distinct starting stocks and measurable victory conditions', () => {
    const start = createMandateState(260426, '2026-01-01', 'crisis'); const normal = createMandateState(260426, '2026-01-01', 'mandate');
    expect(start.economy.inflationBps > normal.economy.inflationBps).toBe(true); expect(start.economy.publicDebt).toBe(9000);
    const won = play('crisis', 'good').state;
    expect(won.ending!.result).toBe('victory'); expect(toMandateProjection(won).goals.every((g) => g.status === 'achieved')).toBe(true);
    expect(won.economy.inflationBps <= 600).toBe(true); expect(won.economy.balance >= -100).toBe(true);
  });
  longIt('continues three elections, opposition work and an eventual return without resetting accumulated economy', () => {
    let s = createMandateState(260426, '2026-01-01', 'career');
    s = until(s, 'formation'); const debt = s.economy.publicDebt; const firstSeats = s.election!.seats;
    s = step(s, 'form-government', 'opposition');
    expect(s.round).toBe(13); expect(s.career.role).toBe('opposition'); expect(s.stage).toBe('opposition'); expect(s.economy.publicDebt).toBe(debt); expect(s.institutions.seats).toEqual(firstSeats);
    expect(toMandateProjection(s).actions.some((a) => a.intent === 'policy')).toBe(false);
    s = until(s, 'formation'); expect(s.round).toBe(24); expect(s.election!.winner).toBe('player');
    s = step(s, 'form-government', 'birch:services'); expect(s.career.role).toBe('government'); expect(s.round).toBe(25);
    while (s.phase !== 'complete') { const a = pick(s, 'good'); s = step(s, a.intent, a.choice); }
    expect(s.history.length).toBe(3); expect(s.history[1].role).toBe('opposition'); expect(s.settledMonths).toBe(36); expect(s.term).toBe(3);
  }, 30000);
  it('makes refusal of a parliamentary majority an explicit tolerated administration with autonomous emergency spending', () => {
    let s = until(createMandateState(260426, '2026-01-01', 'career'), 'formation');
    expect(s.institutions.seats[0] >= 51).toBe(true);
    const offer = toMandateProjection(s).actions.find((a) => a.choice === 'opposition')!;
    expect(offer.description.includes('toleranci')).toBe(true);
    s = step(s, 'form-government', 'opposition');
    expect(s.institutions.administration).toBe('tolerated-minority'); expect(s.coalition.reason.includes('jen')).toBe(true);
    const levels = { ...s.levels }; const concealed = s.concealedContracts;
    for (let month = 13; month <= 16; month += 1) {
      s = step(s, 'opposition', 'oversight');
      expect(toMandateProjection(s).actions.every((a) => a.intent !== 'respond-event')).toBe(true);
      expect(s.event === null || s.event.resolved).toBe(true); expect(s.concealedContracts).toBe(concealed);
      s = until(s, 'month-end'); s = step(s, 'next', 'continue');
      expect(s.levels).toEqual(levels);
    }
    const caretaker = step(until(createMandateState(260426, '2026-01-01', 'career'), 'formation'), 'form-government', 'cinder:tax-relief');
    expect(caretaker.career.role).toBe('government');
  });
  it('uses actual paid regional flows and retains emergency harm when liquidity cannot fund a promised remedy', () => {
    let s = until(createMandateState(260426, '2026-01-01', 'crisis'), 'implementation');
    expect(s.event!.kind).toBe('energy'); s = step(s, 'respond-event', 'transparent');
    const funded = step(s, 'advance', 'month');
    const depleted: MandateState = { ...s, economy: { ...s.economy, sectorCash: { banks: 0, firms: 0, foreign: 0, government: 120, households: 0 } } };
    const unpaid = step(depleted, 'advance', 'month');
    const account = unpaid.fiscal.accounts!;
    expect(account.unfundedSpending > 0).toBe(true);
    const paid = (name: string): number => account.flows.find((f) => f.id.slice(3) === name)!.amount;
    expect(unpaid.regions.reduce((total, r) => total + r.lastInvestment, 0)).toBe(paid('public-investment') + Math.floor(paid('education') / 3));
    expect(unpaid.society.services < funded.society.services).toBe(true);
    expect(unpaid.society.trust < funded.society.trust).toBe(true);
    expect(unpaid.news.some((n) => n.text.includes('nebyla financována'))).toBe(true);
  });
  longIt('keeps long sandbox finite and permits meaningful retirement with a terminal immutable projection', () => {
    const long = play('sandbox', 'bad', 17, '2024-02-29');
    expect(long.state.ending!.result).toBe('completed'); expect(long.state.history.length).toBe(3); expect(long.log.length < 600).toBe(true);
    let s = until(createMandateState(1, '2026-09-08', 'sandbox'), 'month-end'); s = step(s, 'next', 'retire');
    expect(s.ending!.result).toBe('retired'); expect(s.settledMonths).toBe(1); expect(toMandateProjection(s).actions).toEqual([]);
    expect(applyMandateAction(s, command('next', 'continue')).state).toBe(s);
  }, 30000);
  it('uses individual votes, institutional returns and an independent court that cannot be overridden', () => {
    let s = createMandateState(260426, '2026-01-01', 'mandate'); let sawReturn = false; let sawCourt = false; let lawPassed = 0;
    for (let n = 0; s.phase !== 'complete' && n < 300; n += 1) {
      const candidates = toMandateProjection(s).actions; const prefer = candidates.find((a) => a.intent === 'policy' && a.choice === 'security') ?? candidates.find((a) => a.intent === 'amend' && a.choice === 'retain') ?? candidates.find((a) => a.intent === 'negotiate' && a.choice === 'cinder:tax-relief') ?? candidates.find((a) => a.intent === 'institution' && a.choice === 'override');
      if (s.stage === 'senate' || s.stage === 'president') sawReturn = true;
      if (s.stage === 'court') { sawCourt = true; expect(candidates.map((a) => a.choice)).toEqual(['review']); expect(applyMandateAction(s, command('institution', 'override')).state).toBe(s); }
      const a = prefer ?? pick(s, 'good'); const before = s; s = step(s, a.intent, a.choice);
      if (s.legislation.status === 'passed' && before.legislation.status !== 'passed') lawPassed += 1;
      if (before.stage === 'court') { expect(s.institutions.court).toBe('struck'); expect(s.legislation.status).toBe('failed'); expect(s.levels.security).toBe(2); }
    }
    expect(sawReturn).toBe(true); expect(sawCourt).toBe(true); expect(lawPassed >= 2).toBe(true);
  });
  it('respects effect delay and makes daily/weekly/monthly advancement observationally equal at leap/calendar boundaries', () => {
    for (const date of ['2026-01-31', '2024-02-29', '2026-12-31']) {
      let s = until(createMandateState(260426, date, 'mandate'), 'implementation');
      if (s.event !== null) s = step(s, 'respond-event', 'transparent');
      expect(s.legislation.status).toBe('passed'); expect(s.levels.education).toBe(0);
      const monthly = step(s, 'advance', 'month'); let daily = s; let weekly = s;
      for (let n = 0; daily.stage === 'implementation'; n += 1) { daily = step(daily, 'advance', 'day'); if (n < 6) expect(daily.levels.education).toBe(0); }
      while (weekly.stage === 'implementation') weekly = step(weekly, 'advance', 'week');
      expect(daily).toEqual(monthly); expect(weekly).toEqual(monthly); expect(monthly.settledMonths).toBe(1);
    }
  });
  it('reserves calendar headroom for all three years and the following bank meeting', () => {
    for (const date of ['9994-10-02', '9995-01-01']) throws(() => createMandateState(1, date, 'career'));
    const final = play('sandbox', 'good', 1, '9994-10-01', false).state;
    expect(final.settledMonths).toBe(36);
    expect(final.bank!.nextMeetingDate).toBe('9998-01-01');
    expect(normalizeMandateState(final)).toEqual(final);
    expect(validateMandateProjection(toMandateProjection(final))).toEqual(toMandateProjection(final));
  });
  it('records transparent case evidence through investigation and trial before a costly verdict', () => {
    let s = createMandateState(260426, '2026-01-01', 'mandate'); const stages = new Set<string>(); let verdictCost = 0;
    while (s.phase !== 'complete') { const previous = s; const a = pick(s, 'bad'); s = step(s, a.intent, a.choice); stages.add(s.case.stage); if (previous.case.stage === 'trial' && s.case.stage === 'convicted') verdictCost = s.case.penalty; }
    expect(stages.has('article') && stages.has('investigation') && stages.has('trial') && stages.has('convicted')).toBe(true);
    expect(verdictCost > 0).toBe(true); expect(s.case.disclosedEvidence.length >= 2).toBe(true);
    expect(s.case.disclosedEvidence.every((e) => e.publishedOn <= s.date)).toBe(true); expect(s.career.reputation < 100).toBe(true);
  });
  it('separates noisy polling from votes and limits policy and campaign resources', () => {
    const won = play('career', 'good', 7, '2026-01-01', false).state;
    expect(Object.values(won.levels).every((n) => n <= 3)).toBe(true); expect(won.career.resources >= 0 && won.career.resources <= 100).toBe(true);
    expect(JSON.stringify(won.poll!.shares) === JSON.stringify(won.election!.votes)).toBe(false);
    expect(won.bank!.votes.length).toBe(5); expect(won.bank!.scheduled).toBe(true); expect(isMandateChoice('bank-rate', '0')).toBe(false);
    expect(won.election!.votes.reduce((a, b) => a + b, 0)).toBe(10000); expect(won.election!.seats.reduce((a, b) => a + b, 0)).toBe(100);
  });
  it('rejects malformed state/actions/projections and detaches hostile boundary objects without invoking accessors', () => {
    const s = createMandateState(44, '2026-09-08', 'career'); const p = toMandateProjection(s); let reads = 0;
    const accessor = Object.defineProperty({}, 'type', { enumerable: true, get() { reads += 1; return 'campaign-action'; } });
    const getter = Object.defineProperty({ ...p }, 'society', { enumerable: true, get() { reads += 1; return p.society; } });
    for (const input of [null, accessor, new Proxy(command('budget', 'balanced'), {}), { ...command('budget', 'balanced'), outcome: 'passed' }, command('policy', '__proto__')]) expect(normalizeMandateAction(input)).toBe(undefined);
    for (const input of [getter, { ...p, cohorts: [] }, { ...p, actions: [] }, { ...p, stage: 'court', phase: 'legislation' }, { ...p, economy: { ...p.economy, rateBps: 99999 } }, { ...p, regions: p.regions.map((r) => ({ ...r, hidden: 1 })) }, { ...p, career: { ...p.career, score: 1 } }]) expect(validateMandateProjection(input)).toBe(undefined);
    expect(reads).toBe(0); throws(() => normalizeMandateState({ ...s, settledMonths: 2 })); throws(() => normalizeMandateState({ ...s, seed: 43 })); throws(() => normalizeMandateState({ ...s, pendingBudget: 'growth' }));
    expect(Object.isFrozen(p.regions[0])).toBe(true); expect(JSON.stringify(p).includes('cohorts')).toBe(false); expect(JSON.stringify(p).includes('integrityRisk')).toBe(false); expect(JSON.stringify(p).includes('"seed"')).toBe(false);
    const reverse = (v: unknown): unknown => Array.isArray(v) ? v.map(reverse) : v !== null && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reverse(x)])) : v;
    expect(JSON.stringify(normalizeMandateState(reverse(s)))).toBe(JSON.stringify(s)); expect(JSON.stringify(validateMandateProjection(reverse(p)))).toBe(JSON.stringify(p));
  });
  longIt('accepts every offered action, rejects forbidden stage transitions unchanged, and replays diverse long seeds', () => {
    for (const seed of [0, 1, 17, 99, 260426, 4294967295]) {
      let s = createMandateState(seed, '2026-01-31', seed % 2 === 0 ? 'career' : 'crisis'); let n = 0;
      while (s.phase !== 'complete' && n < 600) {
        const offered = toMandateProjection(s).actions;
        for (const a of offered) { const result = applyMandateAction(s, command(a.intent, a.choice)); expect(result.accepted).toBe(true); normalizeMandateState(result.state); }
        const forbidden = command('start', 'career'); expect(applyMandateAction(s, forbidden).state).toBe(s);
        const selected = offered.filter((a) => a.choice !== 'retire')[(seed + n * 17) % offered.filter((a) => a.choice !== 'retire').length];
        // Fast-forward uses identical rules and keeps this broad probe bounded.
        const a = selected.intent === 'advance' ? command('advance', 'month') : command(selected.intent, selected.choice);
        s = applyMandateAction(s, a).state; n += 1;
      }
      expect(s.phase).toBe('complete'); expect(normalizeMandateState(s)).toEqual(s);
      const first = play('mandate', 'good', seed, '2026-01-31', false); let replay = createMandateState(seed, '2026-01-31', 'mandate');
      for (const a of first.log) replay = applyMandateAction(replay, a).state;
      expect(replay).toEqual(first.state);
    }
  }, 120000);
});
