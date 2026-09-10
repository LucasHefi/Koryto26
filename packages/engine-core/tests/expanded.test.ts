import { describe, expect, it } from 'vitest';
import { isMandateChoice, toMandateProjection, type MandateState, type MandateProjection } from '../src/mandate.ts';
import {
  EXPANDED_COMMAND_LIMITS, EXPANDED_RULES_ID, EXPANDED_RULE_PACK, EXPANDED_SCENARIO_PACKS, EXPANDED_PROFILES,
  normalizeExpandedAction, boundedUtf8Length, resolveExpandedProfile, createExpandedState, applyExpandedAction, expandedOperationId,
  toExpandedProjection, validateExpandedProjection, expandedPublicCheckpoint, EXPANDED_PUBLIC_LIMITS,
  type ExpandedActionDTO, type ExpandedMode, type ExpandedState,
} from '../src/expanded/index.ts';

// Node belongs to the fixture verifier only, not the headless production engine.
// Runtime module names keep Node ambient types out of the ES2022 engine contract.
const fsModule = 'node:fs', cryptoModule = 'node:crypto', urlModule = 'node:url', pathModule = 'node:path';
const fs = await import(fsModule) as { readFileSync(path: string, encoding: 'utf8'): string; existsSync(path: string): boolean };
const crypto = await import(cryptoModule) as { createHash(name: 'sha256'): { update(input: string): { digest(format: 'hex'): string } } };
const urls = await import(urlModule) as { fileURLToPath(url: string): string };
const paths = await import(pathModule) as { resolve(...paths: string[]): string; dirname(path: string): string; relative(from: string, to: string): string };
const repository = paths.resolve(paths.dirname(urls.fileURLToPath((import.meta as { readonly url: string }).url)), '../../..');
const read = (path: string): string => fs.readFileSync(paths.resolve(repository, path), 'utf8');
const sha = (text: string): string => `sha256:${crypto.createHash('sha256').update(text).digest('hex')}`;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const start = (mode: ExpandedMode): ExpandedActionDTO => ({ type: 'expanded-action', schemaVersion: 1, rulesId: EXPANDED_RULES_ID, action: { kind: 'start', mode, scenarioId: `fictional-expanded-3.0.0-${mode}` } });
const choose = (intent = 'budget', choice = 'balanced'): unknown => ({ type: 'expanded-action', schemaVersion: 1, rulesId: EXPANDED_RULES_ID, action: { kind: 'choose', intent, choice } });
const origin = { seed: 260426, initialDate: '1993-02-02', mode: 'mandate' as const };
const initial = (): ExpandedState => createExpandedState(origin, start('mandate'))!;
// Test-only read-back of the private mechanism. No such accessor is exported to callers.
const mechanics = (state: ExpandedState): MandateState => (state as ExpandedState & { readonly base: MandateState }).base;

function canonical(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonical);
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]));
}
function isDeeplyFrozen(value: unknown): boolean {
  return value === null || typeof value !== 'object' || Object.isFrozen(value) && Object.values(value).every(isDeeplyFrozen);
}

describe('expanded foundation immutable registries', () => {
  it('pins the complete local legacy source closure and independently verifies its digest', () => {
    const fixture = JSON.parse(read('packages/engine-core/tests/fixtures/expanded-rule-sources.json')) as {
      schemaVersion: number; entryPoints: string[]; sources: { path: string; sha256: string }[]; closureHash: string;
    };
    expect(fixture.schemaVersion).toBe(1);
    expect(fixture.entryPoints).toEqual(['packages/engine-core/src/mandate.ts']);
    const visited = new Set<string>();
    const visit = (path: string): void => {
      if (visited.has(path)) return;
      visited.add(path);
      const source = read(path);
      for (const match of source.matchAll(/(?:import|export)\s+(?:[^;]*?\sfrom\s*)?['"]([^'"]+)['"]/g)) {
        expect(match[1].startsWith('.')).toBe(true);
        let dependency = paths.resolve(repository, paths.dirname(path), match[1]);
        if (!fs.existsSync(dependency) && dependency.endsWith('.js')) dependency = dependency.slice(0, -3) + '.ts';
        visit(paths.relative(repository, dependency));
      }
    };
    fixture.entryPoints.forEach(visit);
    const sources = [...visited].sort().map((path) => ({ path, sha256: sha(read(path)) }));
    expect(sources).toEqual(fixture.sources);
    expect(sha(JSON.stringify(sources))).toBe(fixture.closureHash);
    expect(fixture.closureHash).toBe(EXPANDED_RULE_PACK.content.mechanics.sourceClosureHash);
  });

  it('hashes canonical pack content including legacy mechanics, and freezes every profile', () => {
    expect(isDeeplyFrozen(EXPANDED_PROFILES)).toBe(true);
    expect(EXPANDED_PROFILES.length).toBe(4);
    for (const pack of [EXPANDED_RULE_PACK, ...EXPANDED_SCENARIO_PACKS]) {
      expect(pack.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(sha(JSON.stringify(canonical(pack.content)))).toBe(pack.contentHash);
      expect(sha(JSON.stringify(canonical({ ...pack.content, changed: true }))) === pack.contentHash).toBe(false);
    }
    expect(EXPANDED_SCENARIO_PACKS.map((pack) => pack.content.totalMonths)).toEqual([12, 12, 36, 36]);
    for (const [intent, choices] of Object.entries(EXPANDED_RULE_PACK.content.chooseOptions)) {
      for (const choice of choices) {
        expect(isMandateChoice(intent, choice)).toBe(true);
        expect(normalizeExpandedAction(choose(intent, choice))?.action).toEqual({ kind: 'choose', intent, choice });
      }
    }
  });

  it('requires a complete exact known identity with no profile or hash fallback', () => {
    for (const profile of EXPANDED_PROFILES) {
      expect(resolveExpandedProfile(clone(profile.identity))).toBe(profile);
      expect(resolveExpandedProfile(Object.assign(Object.create(null), profile.identity))).toBe(profile);
      for (const key of Object.keys(profile.identity)) {
        const missing = { ...profile.identity } as Record<string, unknown>;
        delete missing[key];
        expect(resolveExpandedProfile(missing)).toBe(undefined);
        expect(resolveExpandedProfile({ ...profile.identity, [key]: 'unknown' })).toBe(undefined);
      }
      expect(resolveExpandedProfile({ ...profile.identity, latest: true })).toBe(undefined);
      expect(resolveExpandedProfile(new Proxy(profile.identity, {}))).toBe(undefined);
    }
    expect(resolveExpandedProfile({ ...EXPANDED_PROFILES[0].identity, scenarioPackHash: EXPANDED_PROFILES[1].identity.scenarioPackHash })).toBe(undefined);
  });
});

describe('bounded expanded command normalization', () => {
  it('normalizes exact starts and matching choices into detached immutable standard records', () => {
    for (const { scenarioPack } of EXPANDED_PROFILES) {
      const input = start(scenarioPack.content.mode);
      const output = normalizeExpandedAction(input)!;
      expect(output).toEqual(input);
      expect(output === input).toBe(false);
      expect(output.action === input.action).toBe(false);
      expect(isDeeplyFrozen(output)).toBe(true);
      const nullRecords = Object.assign(Object.create(null), input, { action: Object.assign(Object.create(null), input.action) });
      expect(normalizeExpandedAction(nullRecords)).toEqual(output);
      expect(Object.getPrototypeOf(normalizeExpandedAction(nullRecords)!)).toBe(Object.prototype);
      expect(Object.getPrototypeOf(normalizeExpandedAction(nullRecords)!.action)).toBe(Object.prototype);
    }
    expect(normalizeExpandedAction({ ...start('mandate'), action: { kind: 'start', mode: 'mandate', scenarioId: 'fictional-expanded-3.0.0-crisis' } })).toBe(undefined);
  });

  it('rejects wrong fields, unsupported rules, old formats, object values, and future variants', () => {
    const invalid: unknown[] = [null, false, [], 42, 'expanded-action', {},
      { type: 'campaign-action', intent: 'start', choice: 'mandate' },
      { ...start('mandate'), schemaVersion: 3 }, { ...start('mandate'), rulesId: 'fictional-republic-3.2.0' },
      { ...start('mandate'), effects: {} }, { ...start('mandate'), action: { kind: 'configure-policy', policyId: 'policy:education', intensity: 2 } },
      { ...start('mandate'), action: { kind: 'start', mode: 'standard', scenarioId: 'fictional-expanded-3.0.0-standard' } },
      { ...start('mandate'), action: { kind: 'choose', intent: 'budget', choice: 'balanced', state: {} } },
      choose('start', 'mandate'), choose('unknown', 'balanced'), choose('budget', 'submit'), choose('__proto__', 'balanced'),
      { ...start('mandate'), action: { kind: 'choose', intent: 'budget', choice: { value: 'balanced' } } },
      { ...start('mandate'), action: { kind: 'choose', intent: 'budget', choice: ['balanced'] } },
      { ...start('mandate'), action: { kind: 'choose', intent: 'budget', choice: 'x'.repeat(65) } },
    ];
    for (const input of invalid) expect(normalizeExpandedAction(input)).toBe(undefined);
    for (const key of ['type', 'schemaVersion', 'rulesId', 'action']) {
      const input = { ...start('mandate') } as Record<string, unknown>;
      delete input[key]; expect(normalizeExpandedAction(input)).toBe(undefined);
    }
    for (const scalar of [NaN, Infinity, -1, 1.5, undefined, () => {}, Symbol('choice')]) {
      expect(normalizeExpandedAction({ ...start('mandate'), action: { kind: 'choose', intent: 'budget', choice: scalar } })).toBe(undefined);
    }
  });

  it('does not invoke getters or toJSON and rejects symbols, hidden keys, prototypes, proxies, and cycles', () => {
    let calls = 0;
    const getRoot = { ...start('mandate') };
    Object.defineProperty(getRoot, 'action', { enumerable: true, get: () => { calls += 1; return start('mandate').action; } });
    const getAction = { kind: 'choose', intent: 'budget', get choice() { calls += 1; return 'balanced'; } };
    const hiddenRoot = { ...start('mandate') };
    Object.defineProperty(hiddenRoot, 'rulesId', { enumerable: false, value: EXPANDED_RULES_ID });
    const hiddenAction = { kind: 'choose', intent: 'budget', choice: 'balanced' };
    Object.defineProperty(hiddenAction, 'choice', { enumerable: false, value: 'balanced' });
    const revoked = Proxy.revocable(start('mandate'), {}); revoked.revoke();
    const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
    let deep: unknown = 'balanced'; for (let n = 0; n < 10000; n += 1) deep = { child: deep };
    const candidates = [getRoot, { ...start('mandate'), action: getAction }, hiddenRoot,
      { ...start('mandate'), action: hiddenAction }, { ...start('mandate'), [Symbol('hidden')]: true },
      Object.assign(Object.create({ inherited: true }), start('mandate')),
      { ...start('mandate'), action: Object.assign(Object.create({ inherited: true }), start('mandate').action) },
      new Proxy(start('mandate'), {}), { ...start('mandate'), action: new Proxy(start('mandate').action, {}) }, revoked.proxy,
      { ...start('mandate'), action: cyclic }, { ...start('mandate'), action: { kind: 'choose', intent: 'budget', choice: deep } },
      { ...start('mandate'), toJSON() { calls += 1; return start('mandate'); } },
    ];
    for (const input of candidates) expect(normalizeExpandedAction(input)).toBe(undefined);
    expect(calls).toBe(0);
  });

  it('measures UTF-8 early, including supplementary characters and malformed surrogates', () => {
    expect(EXPANDED_COMMAND_LIMITS).toEqual({ maxUtf8Bytes: 1024, maxDepth: 6, maxNodes: 128, maxTotalKeys: 32, maxObjectKeys: 12, maxArrayItems: 16, maxStringUnits: 64 });
    for (const [value, bytes] of [['', 0], ['abc', 3], ['ě', 2], ['€', 3], ['🙂', 4], ['\ud800', 3], ['\udc00', 3], ['\ud800x', 4]] as const) {
      expect(boundedUtf8Length(value, bytes)).toBe(bytes);
      if (bytes > 0) expect(boundedUtf8Length(value, bytes - 1)).toBe(undefined);
    }
    expect(boundedUtf8Length('x'.repeat(1024), 1024)).toBe(1024);
    expect(boundedUtf8Length('x'.repeat(1025), 1024)).toBe(undefined);
    expect(boundedUtf8Length('ě'.repeat(513), 1024)).toBe(undefined);
    expect(boundedUtf8Length('x', Infinity)).toBe(undefined);
  });
});

describe('expanded canonical state value semantics', () => {
  it('creates operation one from an explicit validated origin and supports its legal boundaries', () => {
    const state = initial();
    expect(state.schemaVersion).toBe(3); expect(state.origin).toEqual(origin);
    expect(state.operationCount).toBe(1); expect(expandedOperationId(state)).toBe('op:0001');
    expect(isDeeplyFrozen(state)).toBe(true);
    for (const [seed, initialDate] of [[0, '0001-01-01'], [Number.MAX_SAFE_INTEGER, '9994-10-01'], [0, '2000-02-29']] as const) {
      expect(createExpandedState({ ...origin, seed, initialDate }, start('mandate'))?.origin).toEqual({ ...origin, seed, initialDate });
    }
    for (const badOrigin of [{ ...origin, seed: -1 }, { ...origin, seed: 1.5 }, { ...origin, seed: Number.MAX_SAFE_INTEGER + 1 },
      { ...origin, seed: NaN }, { ...origin, seed: '260426' }, { ...origin, initialDate: '1900-02-29' },
      { ...origin, initialDate: '0000-01-01' }, { ...origin, initialDate: '9994-10-02' }, { ...origin, initialDate: '1993-02-30' },
      { ...origin, mode: 'crisis' }, { ...origin, dayIndex: 0 }, { seed: 1, initialDate: '1993-02-02' }, new Proxy(origin, {})]) {
      expect(createExpandedState(badOrigin, start('mandate'))).toBe(undefined);
    }
    expect(createExpandedState(origin, choose())).toBe(undefined);
    expect(createExpandedState(origin, {})).toBe(undefined);
  });

  it('increments only accepted operations and keeps rejected state reference and counter intact', () => {
    const state = initial();
    for (const [input, errorCode] of [[{}, 'INVALID_COMMAND'], [choose('budget', 'invalid'), 'INVALID_COMMAND'],
      [choose('advance', 'month'), 'COMMAND_REJECTED'], [start('mandate'), 'COMMAND_REJECTED']] as const) {
      const result = applyExpandedAction(state, input);
      expect(result.accepted).toBe(false); expect(result.errorCode).toBe(errorCode);
      expect(result.state).toBe(state); expect(result.operationId).toBe(null); expect(state.operationCount).toBe(1);
    }
    const accepted = applyExpandedAction(state, choose());
    expect(accepted.accepted).toBe(true); expect(accepted.errorCode).toBe(null);
    expect(accepted.state.operationCount).toBe(2); expect(accepted.operationId).toBe('op:0002');
    expect(state.operationCount).toBe(1); expect(mechanics(state).stage).toBe('budget');
    expect(isDeeplyFrozen(accepted)).toBe(true);
    const retry = applyExpandedAction(accepted.state, choose());
    expect(retry.state).toBe(accepted.state); expect(retry.accepted).toBe(false); expect(retry.operationId).toBe(null);
  });

  it('applies reconstructed canonical values identically and rejects inconsistent wrappers', () => {
    const state = initial(), reconstructed = clone(state);
    expect(applyExpandedAction(reconstructed, choose())).toEqual(applyExpandedAction(state, choose()));
    expect(Object.isFrozen(reconstructed)).toBe(false);
    const rejectedCopy = applyExpandedAction(reconstructed, choose('advance', 'month'));
    expect(rejectedCopy.state).toBe(reconstructed);
    const malformed: ExpandedState[] = [
      { ...state, schemaVersion: 2 } as unknown as ExpandedState,
      { ...state, operationCount: 0 }, { ...state, operationCount: 1.5 }, { ...state, operationCount: Infinity },
      { ...state, identity: { ...state.identity, scenarioPackHash: 'sha256:unknown' } },
      { ...state, origin: { ...state.origin, seed: 2 } },
      { ...state, origin: { ...state.origin, initialDate: '1993-02-03' } },
      { ...state, origin: { ...state.origin, mode: 'crisis' } },
      { ...state, base: { ...mechanics(state), startDayIndex: 1 } } as ExpandedState,
      { ...state, base: { ...mechanics(state), economy: {} } } as ExpandedState,
      new Proxy(state, {}),
    ];
    for (const invalid of malformed) {
      const result = applyExpandedAction(invalid, choose());
      expect(result.errorCode).toBe('INVALID_STATE'); expect(result.state).toBe(invalid); expect(result.operationId).toBe(null);
    }
    const saturated = { ...state, operationCount: Number.MAX_SAFE_INTEGER };
    expect(applyExpandedAction(saturated, choose()).state).toBe(saturated);
    expect(applyExpandedAction(saturated, choose()).errorCode).toBe('COMMAND_REJECTED');
  });
});

interface FixedReplay {
  readonly origin: { readonly seed: number; readonly initialDate: string };
  readonly mode: ExpandedMode;
  readonly plan: { readonly actions: readonly { readonly intent: string; readonly choice: string }[] };
  readonly positions: Readonly<Record<'midgame' | 'terminal', { readonly actionCount: number; readonly projection: MandateProjection }>>;
}
const longIt = it as unknown as (name: string, run: () => void, timeout: number) => void;
describe('expanded foundation preserves fixed v2 mechanical results', () => {
  for (const mode of ['mandate', 'crisis', 'career', 'sandbox'] as const) {
    longIt(`replays both independent ${mode} runs against the original midgame and terminal fixtures`, () => {
      const fixture = JSON.parse(read(`tests/golden-replays/campaign-v1-v2/${mode}.json`)) as FixedReplay;
      expect(fixture.mode).toBe(mode);
      expect(fixture.plan.actions[0]).toEqual({ intent: 'start', choice: mode });
      const runOrigin = { ...fixture.origin, mode };
      let first = createExpandedState(runOrigin, start(mode))!;
      let second = createExpandedState(clone(runOrigin), clone(start(mode)))!;
      let largestProjection = 0;
      for (let index = 1; index < fixture.plan.actions.length; index += 1) {
        const action = fixture.plan.actions[index];
        const a = applyExpandedAction(first, choose(action.intent, action.choice));
        const b = applyExpandedAction(second, choose(action.intent, action.choice));
        expect(a.accepted).toBe(true); expect(b.accepted).toBe(true);
        expect(a.state.operationCount).toBe(index + 1); expect(b.operationId).toBe(a.operationId);
        first = a.state; second = b.state;
        const publicProjection = toExpandedProjection(first);
        expect(validateExpandedProjection(publicProjection)).toEqual(publicProjection);
        const bytes = boundedUtf8Length(JSON.stringify(publicProjection), EXPANDED_PUBLIC_LIMITS.maxUtf8Bytes);
        expect(bytes !== undefined).toBe(true); largestProjection = Math.max(largestProjection, bytes!);
        for (const position of Object.values(fixture.positions)) {
          if (position.actionCount === index + 1) {
            expect(toMandateProjection(mechanics(first))).toEqual(position.projection);
            expect(toMandateProjection(mechanics(second))).toEqual(position.projection);
            expect(second).toEqual(first);
            expect(publicProjection.simulation).toEqual(position.projection);
            expect(expandedPublicCheckpoint(runOrigin.seed, publicProjection)).toBe(expandedPublicCheckpoint(runOrigin.seed, toExpandedProjection(second)));
          }
        }
      }
      expect(mechanics(first).phase).toBe('complete');
      expect(first.operationCount).toBe(fixture.positions.terminal.actionCount);
      expect(isDeeplyFrozen(first)).toBe(true);
      const terminal = toExpandedProjection(first);
      expect(terminal.monthlyHistory.length).toBe(mode === 'career' || mode === 'sandbox' ? 36 : 12);
      expect(terminal.pendingEffects).toEqual([]);
      expect(terminal.causes.length).toBe(Math.min(terminal.causeCount, 120));
      if (mode === 'career' || mode === 'sandbox') {
        expect(terminal.causeCount > terminal.causes.length).toBe(true);
        expect(terminal.causes.length).toBe(120);
        expect(terminal.monthlyHistory[0].period).toBe(1);
        expect(terminal.causes[0].causeId === 'cause:0001').toBe(false);
      }
      expect(largestProjection < EXPANDED_PUBLIC_LIMITS.maxUtf8Bytes).toBe(true);
      const rejected = applyExpandedAction(first, choose('next', 'continue'));
      expect(rejected.state).toBe(first); expect(rejected.operationId).toBe(null);
    }, 60000);
  }
});
