import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  ReplayMismatchError,
  canonicalStringify,
  compareCheckpoint,
  hashState,
  replayCommandLog,
  type ReplayCommandLog,
} from '../../packages/replay/src/index.ts';

type FixtureState = {
  readonly seed: number;
  readonly score: number;
  readonly turn: number;
};

type FixtureCommand =
  | { readonly type: 'add-score'; readonly amount: number }
  | { readonly type: 'multiply-score'; readonly factor: number };

type Fixture = ReplayCommandLog<FixtureState, FixtureCommand> & {
  readonly expectedFinalState: FixtureState;
};

async function loadFixture(): Promise<Fixture> {
  const text = await readFile(new URL('./basic-replay.json', import.meta.url), 'utf8');
  return JSON.parse(text) as Fixture;
}

function applyFixtureCommand(state: FixtureState, command: FixtureCommand): FixtureState {
  switch (command.type) {
    case 'add-score':
      return { ...state, score: state.score + command.amount, turn: state.turn + 1 };
    case 'multiply-score':
      return { ...state, score: state.score * command.factor, turn: state.turn + 1 };
  }
}

test('canonical JSON is independent of object key insertion order', () => {
  const first = { z: 1, nested: { b: true, a: [3, null] }, a: 'same' };
  const second = { a: 'same', nested: { a: [3, null], b: true }, z: 1 };

  assert.equal(canonicalStringify(first), '{"a":"same","nested":{"a":[3,null],"b":true},"z":1}');
  assert.equal(canonicalStringify(first), canonicalStringify(second));
});

test('same seed and command log produce the same SHA-256 state hash', async () => {
  const fixture = await loadFixture();
  const first = await replayCommandLog(fixture, applyFixtureCommand);
  const second = await replayCommandLog(fixture, applyFixtureCommand);

  assert.equal(first.finalStateHash, second.finalStateHash);
  assert.equal(first.finalStateHash, fixture.finalStateHash);
  assert.equal(first.finalStateHash, await hashState(first.finalState));
});

test('changing a command changes the replay state hash', async () => {
  const fixture = await loadFixture();
  const { finalStateHash: _finalStateHash, ...fixtureWithoutFinalHash } = fixture;
  const changed = {
    ...fixtureWithoutFinalHash,
    commands: fixture.commands.map((command, index) =>
      index === 0 && command.type === 'add-score' ? { ...command, amount: command.amount + 1 } : command,
    ),
    checkpoints: [],
  };

  const original = await replayCommandLog({ ...fixture, checkpoints: [] }, applyFixtureCommand);
  const modified = await replayCommandLog(changed, applyFixtureCommand);

  assert.notEqual(modified.finalStateHash, original.finalStateHash);
});

test('checkpoint comparison reports a replay mismatch with expected and actual state', async () => {
  const fixture = await loadFixture();
  const replay = await replayCommandLog({ ...fixture, checkpoints: [] }, applyFixtureCommand);
  const expected = fixture.checkpoints?.[1];
  assert.ok(expected);

  const comparison = await compareCheckpoint(expected, {
    state: { ...replay.steps[1]!.state, score: 999 },
  });
  assert.equal(comparison.matches, false);
  assert.match(comparison.message, /Replay mismatch/);
  assert.match(comparison.message, /after command 1/);
  assert.match(comparison.message, /expected state hash/);
  assert.match(comparison.message, /actual state hash/);

  await assert.rejects(
    () => replayCommandLog({ ...fixture, checkpoints: [{ ...expected, stateHash: 'sha256:wrong' }] }, applyFixtureCommand),
    (error: unknown) => {
      if (!(error instanceof ReplayMismatchError)) {
        return false;
      }
      assert.match(error.message, /Replay mismatch/);
      assert.match(error.message, /checkpoint after command 1/);
      assert.match(error.message, /expected state hash sha256:wrong/);
      assert.match(error.message, /actual state hash/);
      return true;
    },
  );
});

test('golden fixture replays to its recorded state and checkpoints', async () => {
  const fixture = await loadFixture();
  const result = await replayCommandLog(fixture, applyFixtureCommand);

  assert.deepEqual(result.finalState, fixture.expectedFinalState);
  assert.equal(result.finalStateHash, fixture.finalStateHash);
  assert.deepEqual(
    result.steps.map((step) => step.stateHash),
    fixture.checkpoints?.map((checkpoint) => checkpoint.stateHash),
  );
});
