import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createInitialState,
  createSnapshot,
  createScheduler,
  toViewModel,
  validateInvariants,
  type EngineCommand,
} from '../src/index';

const commands: readonly EngineCommand[] = [
  { type: 'advance', unit: 'day', amount: 3 },
  { type: 'adjust-treasury', delta: 125 },
  { type: 'advance', unit: 'month', amount: 2 },
  { type: 'set-paused', paused: true },
  { type: 'set-paused', paused: false },
];

function run(seed: number): ReturnType<typeof createSnapshot> {
  let state = createInitialState(seed, '2025-01-31');
  for (const command of commands) {
    const result = applyCommand(state, command);
    expect(result.accepted).toBe(true);
    state = result.state;
  }
  return createSnapshot(state);
}

describe('engine-core walking skeleton', () => {
  it('produces identical snapshots and hash inputs for the same seed and commands', () => {
    const first = run(0x26);
    const second = run(0x26);

    expect(second).toEqual(first);
    expect(second.hashInput).toBe(first.hashInput);
    expect(second.hash).toBe(first.hash);
  });

  it('rejects an invalid command without changing the state', () => {
    const state = createInitialState(7);
    const before = createSnapshot(state);
    const result = applyCommand(state, {
      type: 'advance',
      unit: 'hour',
      amount: 1,
    } as never);

    expect(result.accepted).toBe(false);
    expect(result.state).toEqual(state);
    expect(createSnapshot(result.state)).toEqual(before);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it('is frame-independent for repeated day schedules', () => {
    const scheduler = createScheduler();
    const initial = createInitialState(11, '2025-02-24');

    const batched = scheduler.advance(initial, { unit: 'day', amount: 17 });
    let stepped = initial;
    for (let index = 0; index < 17; index += 1) {
      stepped = scheduler.advance(stepped, { unit: 'day', amount: 1 });
    }

    expect(batched).toEqual(stepped);
  });

  it('is frame-independent for capped month schedules', () => {
    const scheduler = createScheduler();
    const initial = createInitialState(13, '2025-01-31');

    const batched = scheduler.advance(initial, { unit: 'month', amount: 2 });
    let stepped = initial;
    for (let index = 0; index < 2; index += 1) {
      stepped = scheduler.advance(stepped, { unit: 'month', amount: 1 });
    }

    expect(batched).toEqual(stepped);
  });

  it('supports deterministic calendar months with end-of-month capping', () => {
    const scheduler = createScheduler();
    const initial = createInitialState(12, '2024-01-31');

    const next = scheduler.advance(initial, { unit: 'month', amount: 1 });
    expect(next.date).toBe('2024-02-29');
    expect(next.dayIndex).toBe(29);
    expect(validateInvariants(next)).toEqual({ valid: true, errors: [] });
  });

  it('returns a serializable snapshot and a pure view model', () => {
    const state = createInitialState(99, '2025-06-15');
    const snapshot = createSnapshot(state);
    const view = toViewModel(state);

    expect(snapshot.state).toEqual(state);
    expect(snapshot.hashInput).toContain('2025-06-15');
    expect(snapshot.hash).toMatch(/^fnv1a64:[0-9a-f]{16}$/);
    expect(view).toEqual({
      date: '2025-06-15',
      dayIndex: 0,
      month: 6,
      year: 2025,
      paused: false,
      treasury: 0,
      phase: 'briefing',
    });
  });

  it('opens agenda exactly once without changing seed or date invariants', () => {
    const initial = createInitialState(99, '2025-06-15');
    const result = applyCommand(initial, { type: 'open-agenda' });
    expect(result).toEqual({ accepted: true, state: { ...initial, phase: 'agenda' }, errors: [], eventSequence: [{ type: 'phase-transition', from: 'briefing', to: 'agenda' }] });
    expect(result.state.seed).toBe(initial.seed);
    expect(result.state.date).toBe(initial.date);
    const repeated = applyCommand(result.state, { type: 'open-agenda' });
    expect(repeated.accepted).toBe(false);
    expect(repeated.state).toEqual(result.state);
    expect(repeated.errors).toEqual(['INVALID_PHASE_TRANSITION: open-agenda requires briefing phase']);
  });

  it('rejects malformed open-agenda commands without mutating state', () => {
    const initial = createInitialState(99, '2025-06-15');
    for (const command of [
      { type: 'open-agenda', payload: { unexpected: true } },
      { type: 'open-agenda', payload: 'bad' },
      { type: 'open-agenda', extra: true },
    ] as const) {
      const result = applyCommand(initial, command as never);
      expect(result.accepted).toBe(false);
      expect(result.state).toEqual(initial);
    }
  });

  it('keeps snapshots and view models deterministic across the phase boundary', () => {
    const first = applyCommand(createInitialState(7), { type: 'open-agenda' });
    const second = applyCommand(createInitialState(7), { type: 'open-agenda' });
    expect(createSnapshot(first.state)).toEqual(createSnapshot(second.state));
    expect(toViewModel(first.state)).toEqual({
      date: '2025-01-01', dayIndex: 0, month: 1, year: 2025,
      paused: false, treasury: 0, phase: 'agenda',
    });
  });
});
