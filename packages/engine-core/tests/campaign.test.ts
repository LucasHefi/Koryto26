import { describe, expect, it } from 'vitest';
import type { CampaignState as ClassicCampaignState } from '../src/campaign';
import { applyCanonicalCampaignCommand, applyCanonicalLegacyCommand, applyCanonicalSyntheticCommand, createCanonicalTimeline, createCanonicalTimelineSnapshot, replayCanonicalTimeline, toCampaignProjection, validateCampaignProjection, normalizeCampaignState, isCampaignChoice, type CanonicalTimeline, type CampaignAction, type CampaignIntent } from '../src/index';

const action = (intent: CampaignIntent, choice: string): CampaignAction => ({ type: 'campaign-action', intent, choice });
function throws(run: () => unknown): void { let threw = false; try { run(); } catch { threw = true; } expect(threw).toBe(true); }
type ClassicTimeline = Omit<CanonicalTimeline, 'campaign'> & { campaign: ClassicCampaignState };
function step(timeline: CanonicalTimeline, intent: CampaignIntent, choice: string): ClassicTimeline {
  const result = applyCanonicalCampaignCommand(timeline, action(intent, choice), timeline.sequence + 1);
  expect(result.errors).toEqual([]);
  expect(result.accepted).toBe(true);
  const state = result.timeline.campaign!;
  if (state.schemaVersion !== 1) throw new Error('Classic campaign unexpectedly changed engine version');
  expect(state.economy.balance).toBe(state.economy.taxRevenue - state.economy.spending);
  expect(state.economy.publicDebt).toBe(600 + state.cumulativeBorrowing);
  expect(state.economy.treasury).toBe(120 + state.cumulativeBalance + state.cumulativeBorrowing);
  expect(state.economy.gdp).toBe(state.demand.consumption + state.demand.investment + state.demand.government + state.demand.exports - state.demand.imports);
  expect(state.economy.debtToGdpBps).toBe(Math.round(state.economy.publicDebt * 10000 / state.economy.gdp));
  expect(result.timeline.legacy.treasury).toBe(state.economy.treasury);
  expect(result.timeline.legacy.date).toBe(state.date);
  expect(result.timeline.legacy.dayIndex).toBe(state.dayIndex);
  expect(validateCampaignProjection(toCampaignProjection(state))).toEqual(toCampaignProjection(state));
  expect(normalizeCampaignState(state)).toEqual(state);
  return { ...result.timeline, campaign: state };
}
function strategy(seed: number, good: boolean): ClassicTimeline {
  let timeline = step(createCanonicalTimeline(seed, '2025-01-01'), 'start', 'standard');
  for (let round = 1; round <= 4; round += 1) {
    timeline = step(timeline, 'policy', good ? 'investment' : 'stability');
    timeline = step(timeline, 'negotiate', good ? 'birch:services' : 'none:none');
    timeline = step(timeline, 'vote', 'submit');
    timeline = step(timeline, 'respond-event', good ? 'transparent' : 'conceal');
    timeline = step(timeline, 'advance', 'month');
    timeline = step(timeline, 'communicate', good ? 'facts' : 'campaign');
    timeline = step(timeline, 'next', 'continue');
  }
  return step(timeline, 'election', 'run');
}
describe('connected fictional campaign', () => {
  it('produces deterministic distinct winning and losing strategies with conserved votes and finance', () => {
    const good = strategy(42, true); const bad = strategy(42, false);
    expect(good.campaign!.election!.winner).toBe('player');
    expect(bad.campaign!.election!.winner).toBe('defeat');
    expect(JSON.stringify(good.campaign!.election!.votes) === JSON.stringify(bad.campaign!.election!.votes)).toBe(false);
    expect(JSON.stringify(good.campaign!.economy) === JSON.stringify(bad.campaign!.economy)).toBe(false);
    expect(good.campaign!.society.services === bad.campaign!.society.services).toBe(false);
    for (const t of [good, bad]) { expect(t.campaign!.election!.votes.reduce((a, b) => a + b, 0)).toBe(10000); expect(t.campaign!.election!.seats.reduce((a, b) => a + b, 0)).toBe(100); expect(t.campaign!.cohorts.length).toBe(1000); }
    expect(createCanonicalTimelineSnapshot(strategy(42, true)).hash).toBe(createCanonicalTimelineSnapshot(good).hash);
  });
  it('delays effects seven days, requires event resolution and computes each budget once', () => {
    let t = step(createCanonicalTimeline(42, '2025-01-31'), 'start', 'standard');
    t = step(step(step(t, 'policy', 'investment'), 'negotiate', 'birch:services'), 'vote', 'submit');
    expect(t.campaign!.legislation.status).toBe('passed');
    expect(t.campaign!.infrastructure).toBe(0);
    expect(t.campaign!.economy.spending).toBe(0);
    expect(applyCanonicalCampaignCommand(t, action('advance', 'month'), t.sequence + 1).timeline).toBe(t);
    for (let day = 0; day < 6; day += 1) t = step(t, 'advance', 'day');
    expect(t.campaign!.infrastructure).toBe(0);
    t = step(t, 'advance', 'day');
    expect(t.campaign!.infrastructure).toBe(1);
    expect(t.campaign!.economy.spending).toBe(0);
    t = step(step(t, 'respond-event', 'transparent'), 'advance', 'month');
    expect(t.campaign!.date).toBe('2025-02-28');
    expect(t.campaign!.economy.spending).toBe(472);
    expect(t.campaign!.settledMonths).toBe(1);
    expect(applyCanonicalCampaignCommand(t, action('advance', 'month'), t.sequence + 1).timeline).toBe(t);
  });
  it('lets independent parliament reject a proposal and never implements its concession', () => {
    let t = step(createCanonicalTimeline(42, '2025-01-01'), 'start', 'standard');
    t = step(step(step(t, 'policy', 'stability'), 'negotiate', 'none:none'), 'vote', 'submit');
    expect(t.campaign!.legislation.status).toBe('failed');
    expect(t.campaign!.legislation.yes + t.campaign!.legislation.no + t.campaign!.legislation.abstain).toBe(100);
    t = step(step(t, 'respond-event', 'transparent'), 'advance', 'month');
    expect(t.campaign!.austerity).toBe(0);
    expect(t.campaign!.implemented).toBe(false);
  });
  it('negotiation concessions cost money and the bank reacts independently', () => {
    const play = (choice: string) => { let t = step(createCanonicalTimeline(42, '2025-01-01'), 'start', 'standard'); for (const [intent, c] of [['policy', 'investment'], ['negotiate', choice], ['vote', 'submit'], ['respond-event', 'transparent'], ['advance', 'month']] as const) t = step(t, intent, c); return t.campaign!; };
    const noCost = play('birch:none'); const services = play('birch:services');
    expect(services.economy.spending - noCost.economy.spending).toBe(12);
    expect(services.society.services - noCost.society.services).toBe(3);
    expect(services.economy.rateBps === 350).toBe(false);
    expect(isCampaignChoice('bank-rate', '0')).toBe(false);
  });
  it('protects the campaign from both old command dialects and replay overwrites', () => {
    const t = step(createCanonicalTimeline(42, '2025-01-01'), 'start', 'standard');
    expect(applyCanonicalLegacyCommand(t, { type: 'adjust-treasury', delta: 100 }, 2).timeline).toBe(t);
    expect(applyCanonicalSyntheticCommand(t, { type: 'synthetic-open-agenda' }, 2).timeline).toBe(t);
    expect(applyCanonicalCampaignCommand(t, action('start', 'standard'), 2).timeline).toBe(t);
    const replay = replayCanonicalTimeline(t, [{ kind: 'campaign', command: action('vote', 'submit') }, { kind: 'legacy', command: { type: 'advance', unit: 'day', amount: 1 } }]);
    expect(replay.steps.every((s) => !s.accepted)).toBe(true);
    expect(replay.finalTimeline.campaign).toEqual(t.campaign);
    expect(replay.finalTimeline.sequence).toBe(3);
  });
  it('restores mid-play snapshots and preserves historical poll dates after advancing time', () => {
    let t = step(createCanonicalTimeline(12, '2025-01-01'), 'start', 'standard');
    const first = [['policy', 'relief'], ['negotiate', 'cinder:none'], ['vote', 'submit'], ['respond-event', 'transparent'], ['advance', 'month'], ['communicate', 'facts'], ['next', 'continue']] as const;
    for (const [intent, c] of first) t = step(t, intent, c);
    const continued = [{ kind: 'campaign', command: action('policy', 'investment') }, { kind: 'campaign', command: action('negotiate', 'birch:none') }, { kind: 'campaign', command: action('vote', 'submit') }, { kind: 'campaign', command: action('respond-event', 'transparent') }, { kind: 'campaign', command: action('advance', 'month') }];
    const replay = replayCanonicalTimeline(JSON.parse(JSON.stringify(t)), continued);
    expect(replay.steps.every((s) => s.accepted)).toBe(true);
    expect(replay.finalTimeline.campaign!.poll!.publishedOn < replay.finalTimeline.campaign!.date).toBe(true);
    expect(replayCanonicalTimeline(t, continued).finalSnapshot.hash).toBe(replay.finalSnapshot.hash);
    expect(replayCanonicalTimeline(replay.finalTimeline, []).finalTimeline).toEqual(replay.finalTimeline);
  });
  it('rejects malformed actions, dangerous objects, invalid state and projection leaks', () => {
    const t = step(createCanonicalTimeline(42, '2025-01-01'), 'start', 'standard');
    let reads = 0;
    const accessor = Object.defineProperty({}, 'type', { get() { reads += 1; return 'campaign-action'; }, enumerable: true });
    for (const input of [null, accessor, new Proxy(action('policy', 'investment'), {}), { ...action('policy', 'investment'), votes: [90, 5, 5] }, action('policy', 'prototype'), { type: 'campaign-action', intent: '__proto__', choice: 'x' }]) expect(applyCanonicalCampaignCommand(t, input as CampaignAction, 2).timeline).toBe(t);
    expect(reads).toBe(0);
    const p = toCampaignProjection(t.campaign!);
    expect(JSON.stringify(p).includes('cohorts')).toBe(false);
    expect(JSON.stringify(p).includes('"preference":')).toBe(false);
    expect(JSON.stringify(p).includes('seed')).toBe(false);
    expect(Object.isFrozen(p.economy)).toBe(true);
    expect(validateCampaignProjection({ ...p, seed: 42 })).toBe(undefined);
    expect(validateCampaignProjection({ ...p, economy: { ...p.economy, balance: 999 } })).toBe(undefined);
    expect(validateCampaignProjection({ ...p, society: { ...p.society, hidden: 5 } })).toBe(undefined);
    expect(validateCampaignProjection({ ...p, actions: [] })).toBe(undefined);
    expect(validateCampaignProjection({ ...p, economy: { ...p.economy, debtToGdpBps: 0 } })).toBe(undefined);
    throws(() => replayCanonicalTimeline({ ...t, campaign: { ...t.campaign!, economy: { ...t.campaign!.economy, treasury: 999 } } }, []));
    throws(() => replayCanonicalTimeline({ ...t, secret: true } as CanonicalTimeline, []));
  });
  it('normalizes property order without changing canonical hashes or public checkpoint JSON', () => {
    const t = strategy(42, true);
    const reverse = (value: unknown): unknown => Array.isArray(value) ? value.map(reverse) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reverse(v)])) : value;
    const p = toCampaignProjection(t.campaign!);
    expect(JSON.stringify(validateCampaignProjection(reverse(p)))).toBe(JSON.stringify(p));
    expect(replayCanonicalTimeline({ ...t, campaign: reverse(t.campaign) } as CanonicalTimeline, []).finalSnapshot.hash).toBe(replayCanonicalTimeline(t, []).finalSnapshot.hash);
  });
  it('offers only commands that can be accepted at every phase and calendar boundary', () => {
    let t = step(createCanonicalTimeline(42, '2024-02-29'), 'start', 'standard');
    for (const [intent, choice] of [['policy', 'investment'], ['negotiate', 'birch:none'], ['vote', 'submit']] as const) t = step(t, intent, choice);
    while (t.campaign!.date < '2024-03-28') t = step(t, 'advance', 'day');
    const p = toCampaignProjection(t.campaign!);
    expect(p.actions.some((a) => a.intent === 'advance')).toBe(false);
    for (const candidate of p.actions) expect(applyCanonicalCampaignCommand(t, action(candidate.intent, candidate.choice), t.sequence + 1).accepted).toBe(true);
    t = step(step(t, 'respond-event', 'transparent'), 'advance', 'day');
    expect(t.campaign!.date).toBe('2024-03-29');
    expect(t.campaign!.phase).toBe('media');
  });
});
