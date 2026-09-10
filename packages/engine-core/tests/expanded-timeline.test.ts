import { describe, expect, it } from 'vitest';
import { applyCanonicalExpandedCommand, applyCanonicalLegacyCommand, createCanonicalTimeline, createCanonicalTimelineSnapshot, replayCanonicalTimeline, type CanonicalTimeline } from '../src/index.ts';
import { toExpandedProjection, type ExpandedMode } from '../src/expanded/index.ts';

const seed = 260426, date = '1993-02-02';
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const start = (mode: ExpandedMode = 'mandate') => ({ type: 'expanded-action', schemaVersion: 1, rulesId: 'fictional-republic-3.0.0', action: { kind: 'start', mode, scenarioId: `fictional-expanded-3.0.0-${mode}` } });
const choose = (intent: string, choice: string) => ({ type: 'expanded-action', schemaVersion: 1, rulesId: 'fictional-republic-3.0.0', action: { kind: 'choose', intent, choice } });
const entry = (command: unknown) => ({ kind: 'expanded', command });
const fsModule = 'node:fs', urlModule = 'node:url', pathModule = 'node:path';
const fs = await import(fsModule) as { readFileSync(path: string, encoding: 'utf8'): string };
const urls = await import(urlModule) as { fileURLToPath(url: string): string };
const paths = await import(pathModule) as { dirname(path: string): string; resolve(...paths: string[]): string };
const repository = paths.resolve(paths.dirname(urls.fileURLToPath((import.meta as { url: string }).url)), '../../..');
type Fixture = { plan: { actions: { intent: string; choice: string }[] }; positions: { terminal: { projection: unknown } } };
const fixture = (mode: ExpandedMode): Fixture => JSON.parse(fs.readFileSync(paths.resolve(repository, `tests/golden-replays/campaign-v1-v2/${mode}.json`), 'utf8')) as Fixture;
const throws = (action: () => unknown): boolean => { try { action(); return false; } catch { return true; } };
const longIt = it as unknown as (name: string, run: () => void, timeout: number) => void;

describe('expanded canonical timeline', () => {
  it('defines fresh legacy state by its values, allowing no-ops but rejecting a changed state', () => {
    for (const command of [{ type: 'set-paused', paused: false }, { type: 'adjust-treasury', delta: 0 }] as const) {
      const noop = applyCanonicalLegacyCommand(createCanonicalTimeline(seed, date), command, 1);
      expect(noop.accepted).toBe(true);
      const begun = applyCanonicalExpandedCommand(noop.timeline, start(), 2);
      expect(begun.accepted).toBe(true);
      expect(begun.timeline.expanded!.operationCount).toBe(1);
      expect(begun.timeline.sequence).toBe(2);
    }
    const changed = applyCanonicalLegacyCommand(createCanonicalTimeline(seed, date), { type: 'adjust-treasury', delta: 1 }, 1);
    expect(applyCanonicalExpandedCommand(changed.timeline, start(), 2).accepted).toBe(false);
  });
  longIt('snapshots all four complete frozen plans and preserves the original public mechanics', () => {
    for (const mode of ['mandate', 'crisis', 'career', 'sandbox'] as const) {
      const data = fixture(mode);
      const commands = [entry(start(mode)), ...data.plan.actions.slice(1).map((action) => entry(choose(action.intent, action.choice)))];
      const replay = replayCanonicalTimeline(createCanonicalTimeline(seed, date), commands);
      expect(replay.steps.every((step) => step.accepted)).toBe(true);
      const state = replay.finalTimeline.expanded!;
      const projection = toExpandedProjection(state);
      expect(projection.simulation).toEqual(data.positions.terminal.projection);
      expect(state.operationCount).toBe(commands.length);
      expect(replay.finalTimeline.sequence).toBe(commands.length);
      expect(replay.finalTimeline.campaign).toBe(undefined);
      expect(createCanonicalTimelineSnapshot(clone(replay.finalTimeline))).toEqual(replay.finalSnapshot);
      expect(replay.steps.some((step) => toExpandedProjection(step.snapshot.timeline.expanded!).pendingEffects.length > 0)).toBe(true);
    }
  }, 180000);

  it('distinguishes malformed commands from consumed rejected slots and replays deterministically', () => {
    const commands = [entry(start()), entry(choose('budget', 'invented')), entry(choose('election', 'run')), entry(choose('budget', 'balanced'))];
    const a = replayCanonicalTimeline(createCanonicalTimeline(seed, date), commands);
    expect(a.steps.map((step) => step.accepted)).toEqual([true, false, false, true]);
    expect(a.steps[1].command).toBe(null);
    expect(a.steps[1].snapshot).toBe(a.steps[0].snapshot);
    expect(a.steps[2].snapshot).toBe(a.steps[0].snapshot);
    expect(a.finalTimeline.sequence).toBe(3);
    expect(a.finalTimeline.expanded!.operationCount).toBe(2);
    expect(a).toEqual(replayCanonicalTimeline(createCanonicalTimeline(seed, date), commands));
    const clean = replayCanonicalTimeline(createCanonicalTimeline(seed, date), [commands[0], commands[3]]);
    expect(toExpandedProjection(a.finalTimeline.expanded!)).toEqual(toExpandedProjection(clean.finalTimeline.expanded!));
    expect(a.finalSnapshot.hash === clean.finalSnapshot.hash).toBe(false);
  });

  it('rejects invalid expanded snapshots without invoking getters and accepts immutable aliases', () => {
    const initial = applyCanonicalExpandedCommand(createCanonicalTimeline(seed, date), start(), 1).timeline;
    const mutable = () => clone(initial) as unknown as Record<string, any>;
    const invalid: Record<string, any>[] = [];
    for (const edit of [
      (value: Record<string, any>) => { value.legacy.schemaVersion = 99; },
      (value: Record<string, any>) => { value.legacy.fiscalLedger.unit = 'invented'; },
      (value: Record<string, any>) => { value.legacy.treasury += 1; },
      (value: Record<string, any>) => { value.sequence = 0; },
      (value: Record<string, any>) => { value.extra = true; },
      (value: Record<string, any>) => { value.campaign = {}; },
      (value: Record<string, any>) => { value.synthetic.seed += 1; },
    ]) { const value = mutable(); edit(value); invalid.push(value); }
    let calls = 0;
    const accessor = mutable(); Object.defineProperty(accessor, 'expanded', { enumerable: true, get() { calls += 1; return initial.expanded; } }); invalid.push(accessor);
    const nested = mutable(); Object.defineProperty(nested.expanded.explanations, 'causes', { enumerable: true, get() { calls += 1; return []; } }); invalid.push(nested);
    const deep = mutable(); let child: unknown = null; for (let index = 0; index < 20000; index += 1) child = { child }; deep.expanded.explanations.causes = child; invalid.push(deep);
    for (const value of invalid) expect(throws(() => createCanonicalTimelineSnapshot(value as unknown as CanonicalTimeline))).toBe(true);
    expect(calls).toBe(0);
    expect(throws(() => createCanonicalTimelineSnapshot(new Proxy(initial, {})))).toBe(true);
    const data = fixture('mandate');
    let timeline = initial, found = false;
    for (const action of data.plan.actions.slice(1)) {
      timeline = applyCanonicalExpandedCommand(timeline, choose(action.intent, action.choice), timeline.sequence + 1).timeline;
      if (toExpandedProjection(timeline.expanded!).pendingEffects.length > 0) {
        expect(createCanonicalTimelineSnapshot(timeline)).toEqual(createCanonicalTimelineSnapshot(clone(timeline)));
        found = true; break;
      }
    }
    expect(found).toBe(true);
  });
});
