import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createInitialState,
  createSnapshot,
  createScheduler,
  replayCommands,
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
  it('returns one exact immutable event for every accepted command variant', () => {
    const state = createInitialState(1, '2025-01-31');
    const cases = [
      [{ type: 'advance', unit: 'day', amount: 3 } as const, {
        type: 'advance', unit: 'day', amount: 3,
        fromDate: '2025-01-31', toDate: '2025-02-03', fromDayIndex: 0, toDayIndex: 3,
      }],
      [{ type: 'adjust-treasury', delta: 125 } as const, {
        type: 'adjust-treasury', delta: 125, fromTreasury: 0, toTreasury: 125,
      }],
      [{ type: 'set-paused', paused: true } as const, {
        type: 'set-paused', fromPaused: false, toPaused: true,
      }],
      [{ type: 'record-fiscal-period', taxRevenue: 125, spending: 80, debtChange: 20 } as const, {
        type: 'record-fiscal-period', taxRevenue: 125, spending: 80, balance: 45,
        debtChange: 20, fromPublicDebt: 0, toPublicDebt: 20,
      }],
    ] as const;

    for (const [command, expected] of cases) {
      const result = applyCommand(state, command);
      expect(result.accepted).toBe(true);
      expect(result.events.length).toBe(1);
      expect(result.events[0]).toEqual(expected);
      expect(Object.keys(result.events[0]!)).toEqual(Object.keys(expected));
      expect(Object.isFrozen(result.events)).toBe(true);
      expect(Object.isFrozen(result.events[0])).toBe(true);
      let arrayMutationThrew = false;
      try {
        (result.events as unknown as unknown[]).push(expected);
      } catch {
        arrayMutationThrew = true;
      }
      expect(arrayMutationThrew).toBe(true);
      let eventMutationThrew = false;
      try {
        ((result.events[0] as unknown as { delta?: number }).delta = 999);
      } catch {
        eventMutationThrew = true;
      }
      expect(eventMutationThrew).toBe(true);
    }
  });

  it('returns a frozen empty event list for every rejected command', () => {
    const state = createInitialState(2);
    const result = applyCommand(state, { type: 'record-fiscal-period', taxRevenue: 0, spending: 0, debtChange: -1 });

    expect(result.accepted).toBe(false);
    expect(result.events).toEqual([]);
    expect(Object.isFrozen(result.events)).toBe(true);
    let mutationThrew = false;
    try {
      (result.events as unknown as unknown[]).push({});
    } catch {
      mutationThrew = true;
    }
    expect(mutationThrew).toBe(true);
    expect(result.state).toBe(state);
  });

  it('keeps accepted and rejected event logs deterministic without state metadata', () => {
    const log: readonly EngineCommand[] = [
      { type: 'advance', unit: 'month', amount: 1 },
      { type: 'adjust-treasury', delta: 10 },
      { type: 'advance', unit: 'hour', amount: 1 } as never,
      { type: 'set-paused', paused: true },
    ];
    const runLog = () => {
      let state = createInitialState(7, '2025-01-31');
      const events: unknown[] = [];
      for (const command of log) {
        const result = applyCommand(state, command);
        events.push(...result.events);
        state = result.state;
      }
      return { events, snapshot: createSnapshot(state) };
    };
    const first = runLog();
    const second = runLog();
    expect(second).toEqual(first);
    expect(first.events.length).toBe(3);
    expect(/seed|canonical|transport|state/.test(JSON.stringify(first.events))).toBe(false);
  });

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
    expect(snapshot.schemaVersion).toBe(2);
    expect(state.schemaVersion).toBe(2);
    expect(state.fiscalLedger).toEqual({
      unit: 'synthetic-million-currency-units',
      period: 'monthly',
      taxRevenue: 0,
      spending: 0,
      balance: 0,
      debtChange: 0,
      publicDebt: 0,
    });
    expect(snapshot.fiscalLedger).toEqual(state.fiscalLedger);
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

  it('records a fiscal period deterministically and calculates balance and debt', () => {
    const state = createInitialState(1);
    const result = applyCommand(state, {
      type: 'record-fiscal-period',
      taxRevenue: 125,
      spending: 80,
      debtChange: 20,
    });

    expect(result.accepted).toBe(true);
    expect(result.state.fiscalLedger).toEqual({
      unit: 'synthetic-million-currency-units',
      period: 'monthly',
      taxRevenue: 125,
      spending: 80,
      balance: 45,
      debtChange: 20,
      publicDebt: 20,
    });
    expect(createSnapshot(result.state).fiscalLedger.debtChange).toBe(20);
    expect(result.state.treasury).toBe(state.treasury);
  });

  it('rejects invalid fiscal values without mutation', () => {
    const commands = [
      { taxRevenue: -1, spending: 0, debtChange: 0 },
      { taxRevenue: 0.5, spending: 0, debtChange: 0 },
      { taxRevenue: Number.NaN, spending: 0, debtChange: 0 },
      { taxRevenue: 0, spending: -1, debtChange: 0 },
      { taxRevenue: 0, spending: Number.POSITIVE_INFINITY, debtChange: 0 },
      { taxRevenue: 0, spending: 0, debtChange: Number.MAX_SAFE_INTEGER + 1 },
    ];
    for (const command of commands) {
      const state = createInitialState(2);
      const before = createSnapshot(state);
      const result = applyCommand(state, { type: 'record-fiscal-period', ...command });

      expect(result.accepted).toBe(false);
      expect(result.state).toBe(state);
      expect(createSnapshot(result.state)).toEqual(before);
      expect(result.errors.length).toBeGreaterThan(0);
    }
  });

  it('rejects fiscal debt below zero without mutation', () => {
    const state = createInitialState(3);
    const before = createSnapshot(state);
    const result = applyCommand(state, { type: 'record-fiscal-period', taxRevenue: 0, spending: 0, debtChange: -1 });

    expect(result.accepted).toBe(false);
    expect(result.state).toBe(state);
    expect(createSnapshot(result.state)).toEqual(before);
    expect(result.errors).toEqual(['record-fiscal-period would make publicDebt negative']);
  });

  it('rejects unknown fiscal commands without changing snapshot identity', () => {
    const state = createInitialState(4);
    const before = createSnapshot(state);
    const result = applyCommand(state, { type: 'unknown-command' } as never);

    expect(result.accepted).toBe(false);
    expect(createSnapshot(result.state)).toEqual(before);
  });

  it('rejects a command whose type accessor throws without leaking the exception', () => {
    const state = createInitialState(6);
    const command = Object.defineProperty({}, 'type', {
      get() {
        throw new Error('type trap');
      },
      enumerable: true,
    }) as EngineCommand;

    const result = applyCommand(state, command);

    expect(result.accepted).toBe(false);
    expect(result.state).toBe(state);
    expect(result.errors).toEqual(['command could not be inspected safely']);
  });

  it('rejects a command whose proxy inspection trap throws without leaking the exception', () => {
    const state = createInitialState(6);
    const command = new Proxy({}, {
      ownKeys() {
        throw new Error('ownKeys trap');
      },
    }) as EngineCommand;

    const result = applyCommand(state, command);

    expect(result.accepted).toBe(false);
    expect(result.state).toBe(state);
    expect(result.errors).toEqual(['command could not be inspected safely']);
  });

  it('rejects a transparent proxy without invoking its throwing get trap', () => {
    const state = createInitialState(9);
    const before = createSnapshot(state);
    let getTrapInvoked = false;
    const command = new Proxy({ type: 'adjust-treasury', delta: 4 }, {
      get() {
        getTrapInvoked = true;
        throw new Error('get trap');
      },
    }) as EngineCommand;

    const result = applyCommand(state, command);

    expect(result.accepted).toBe(false);
    expect(result.state).toBe(state);
    expect(createSnapshot(result.state)).toEqual(before);
    expect(getTrapInvoked).toBe(false);
  });

  it('rejects a transparent proxy with no custom traps', () => {
    const state = createInitialState(10);
    const before = createSnapshot(state);
    const command = new Proxy({ type: 'adjust-treasury', delta: 4 }, {}) as EngineCommand;

    const result = applyCommand(state, command);

    expect(result.accepted).toBe(false);
    expect(result.state).toBe(state);
    expect(createSnapshot(result.state)).toEqual(before);
  });

  it('accepts exact data-property literals and rejects unsafe command shapes without mutation', () => {
    const valid = applyCommand(createInitialState(7), { type: 'adjust-treasury', delta: 4 });
    expect(valid.accepted).toBe(true);

    const cases: readonly unknown[] = [
      { type: 'adjust-treasury' },
      { type: 'adjust-treasury', delta: 4, extra: true },
      Object.assign(Object.create({ delta: 4 }), { type: 'adjust-treasury' }),
      Object.assign(Object.create(null), { type: 'adjust-treasury', delta: 4, [Symbol('extra')]: true }),
      [],
      new Array(2),
      Object.assign(Object.create({}), { type: 'adjust-treasury', delta: 4 }),
    ];

    for (const command of cases) {
      const state = createInitialState(8);
      const before = createSnapshot(state);
      const result = applyCommand(state, command as EngineCommand);

      expect(result.accepted).toBe(false);
      expect(result.state).toBe(state);
      expect(createSnapshot(result.state)).toEqual(before);
    }
  });

  it('keeps equal fiscal command logs deterministic and keeps the six-field view model', () => {
    const command: EngineCommand = { type: 'record-fiscal-period', taxRevenue: 100, spending: 120, debtChange: 20 };
    const first = applyCommand(createInitialState(5), command).state;
    const second = applyCommand(createInitialState(5), { ...command }).state;

    expect(createSnapshot(first)).toEqual(createSnapshot(second));
    expect(Object.keys(toViewModel(first))).toEqual(['date', 'dayIndex', 'month', 'year', 'paused', 'treasury']);
  });

  it('builds an immutable step-by-step replay trace across accepted and rejected commands', () => {
    const initial = createInitialState(17, '2025-01-31');
    const log: readonly EngineCommand[] = [
      { type: 'adjust-treasury', delta: 10 },
      { type: 'record-fiscal-period', taxRevenue: 0, spending: 0, debtChange: -1 },
      { type: 'advance', unit: 'month', amount: 1 },
    ];

    const trace = replayCommands(initial, log);

    expect(trace.initialSnapshot).toEqual(createSnapshot(initial));
    expect(trace.steps.length).toBe(log.length);
    expect(trace.steps.map((step) => step.accepted)).toEqual([true, false, true]);
    expect(trace.steps[0]!.command).toEqual(log[0]);
    expect(trace.steps[0]!.command === log[0]).toBe(false);
    expect(Object.isFrozen(trace.steps[0]!.command)).toBe(true);
    expect(trace.steps[0]!.events.length).toBe(1);
    expect(trace.steps[1]!.events).toEqual([]);
    expect(trace.steps[1]!.errors).toEqual(['record-fiscal-period would make publicDebt negative']);
    expect(trace.steps[1]!.snapshot).toEqual(trace.steps[0]!.snapshot);
    expect(trace.steps[1]!.snapshot).toBe(trace.steps[0]!.snapshot);
    expect(trace.steps[1]!.snapshot.state).toBe(trace.steps[0]!.snapshot.state);
    expect(trace.steps[1]!.hash).toBe(trace.steps[0]!.hash);
    expect(trace.finalSnapshot).toEqual(trace.steps[2]!.snapshot);
    expect(trace.finalState).toEqual(trace.finalSnapshot.state);
    expect(Object.keys(trace.finalViewModel)).toEqual(['date', 'dayIndex', 'month', 'year', 'paused', 'treasury']);
    expect(trace).toEqual(replayCommands(createInitialState(17, '2025-01-31'), [...log]));
    expect(Object.isFrozen(trace)).toBe(true);
    expect(Object.isFrozen(trace.steps)).toBe(true);
    expect(Object.isFrozen(trace.initialSnapshot)).toBe(true);
    expect(Object.isFrozen(trace.steps[0])).toBe(true);
    expect(Object.isFrozen(trace.steps[0]!.events)).toBe(true);
    expect(Object.isFrozen(trace.steps[0]!.snapshot.state)).toBe(true);
    let mutationThrew = false;
    try { (trace.steps as unknown as unknown[]).pop(); } catch { mutationThrew = true; }
    expect(mutationThrew).toBe(true);
    mutationThrew = false;
    try { ((trace.steps[0]!.snapshot.state as unknown as { treasury: number }).treasury = 999); } catch { mutationThrew = true; }
    expect(mutationThrew).toBe(true);
    expect(initial).toEqual(createInitialState(17, '2025-01-31'));
    expect(log).toEqual([
      { type: 'adjust-treasury', delta: 10 },
      { type: 'record-fiscal-period', taxRevenue: 0, spending: 0, debtChange: -1 },
      { type: 'advance', unit: 'month', amount: 1 },
    ]);
  });

  it('fails closed for invalid initial state and does not skip sparse command slots', () => {
    let invalidInitialError = '';
    try { replayCommands({ ...createInitialState(1), schemaVersion: 99 } as never, []); } catch (error) {
      invalidInitialError = error instanceof Error ? error.message : String(error);
    }
    expect(invalidInitialError).toContain('Cannot replay invalid initial state:');
    const sparse = new Array<EngineCommand>(2);
    const trace = replayCommands(createInitialState(1), sparse);
    expect(trace.steps.length).toBe(2);
    expect(trace.steps.every((step) => !step.accepted)).toBe(true);
    expect(trace.steps[0]!.errors).toEqual(['command is missing at replay index 0']);
    expect(trace.steps[1]!.errors).toEqual(['command is missing at replay index 1']);
  });

  it('does not clone hostile rejected commands or mutate the initial state', () => {
    const initial = createInitialState(18);
    let getterInvoked = 0;
    const accessorCommand = {} as Record<string, unknown>;
    Object.defineProperty(accessorCommand, 'type', {
      enumerable: true,
      get() {
        getterInvoked += 1;
        (initial as unknown as { treasury: number }).treasury = 999;
        return 'unknown-command';
      },
    });
    const cyclicCommand: Record<string, unknown> = { type: 'unknown-command' };
    cyclicCommand.self = cyclicCommand;
    const mapCommand = new Map([['type', 'unknown-command']]);
    const setCommand = new Set(['unknown-command']);

    const trace = replayCommands(initial, [
      accessorCommand,
      cyclicCommand,
      mapCommand,
      setCommand,
      { type: 'adjust-treasury', delta: 5 },
    ]);

    expect(getterInvoked).toBe(0);
    expect(trace.steps.map((step) => step.accepted)).toEqual([false, false, false, false, true]);
    expect(trace.steps[0]!.command).toBe(null);
    expect(trace.steps[1]!.command).toBe(null);
    expect(trace.steps[2]!.command).toBe(null);
    expect(trace.steps[3]!.command).toBe(null);
    expect(trace.steps[1]!.command === cyclicCommand).toBe(false);
    expect(trace.steps[2]!.command === mapCommand).toBe(false);
    expect(trace.steps[3]!.command === setCommand).toBe(false);
    expect(typeof JSON.stringify(trace)).toBe('string');
    expect(trace.steps[0]!.snapshot).toBe(trace.initialSnapshot);
    expect(trace.steps[3]!.snapshot).toBe(trace.initialSnapshot);
    expect(trace.finalState.treasury).toBe(5);
    expect(initial.treasury).toBe(0);
  });
});
