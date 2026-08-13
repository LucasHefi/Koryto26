import { canonicalStringify } from './canonical-json.ts';
import { hashState, type StateHashAdapter } from './hash.ts';

export interface ReplayCommandLog<TState, TCommand> {
  readonly schemaVersion: 1;
  readonly seed: unknown;
  readonly initialState: TState;
  readonly commands: readonly TCommand[];
  readonly checkpoints?: readonly ReplayCheckpoint<TState>[];
  readonly finalStateHash?: string;
}

export interface ReplayCheckpoint<TState> {
  /** Number of commands applied; zero identifies the initial state. */
  readonly afterCommand: number;
  readonly state: TState;
  readonly stateHash: string;
}

export interface ReplayStep<TState, TCommand> {
  readonly afterCommand: number;
  readonly command?: TCommand;
  readonly state: TState;
  readonly stateHash: string;
}

export interface ReplayResult<TState, TCommand> {
  readonly finalState: TState;
  readonly finalStateHash: string;
  readonly steps: readonly ReplayStep<TState, TCommand>[];
}

export interface ReplayMismatchDetails {
  readonly location: string;
  readonly expectedStateHash?: string;
  readonly actualStateHash: string;
  readonly expectedState?: unknown;
  readonly actualState?: unknown;
}

export class ReplayMismatchError extends Error {
  readonly details: ReplayMismatchDetails;

  constructor(details: ReplayMismatchDetails) {
    const expectedHash = details.expectedStateHash ?? '<missing>';
    super(
      `Replay mismatch at ${details.location}: expected state hash ${expectedHash}, actual state hash ${details.actualStateHash}.`,
    );
    this.name = 'ReplayMismatchError';
    this.details = details;
  }
}

export interface CheckpointComparison {
  readonly matches: boolean;
  readonly message: string;
  readonly expectedStateHash?: string;
  readonly actualStateHash: string;
}

export async function compareCheckpoint<TState>(
  expected: ReplayCheckpoint<TState>,
  actual: { readonly state: TState; readonly stateHash?: string },
  adapter?: StateHashAdapter,
): Promise<CheckpointComparison> {
  const actualStateHash = actual.stateHash ?? await hashState(actual.state, adapter);
  const matches = expected.stateHash === actualStateHash && canonicalStringify(expected.state) === canonicalStringify(actual.state);
  return {
    matches,
    message: matches
      ? `Replay checkpoint after command ${expected.afterCommand} matches.`
      : `Replay mismatch after command ${expected.afterCommand}: expected state hash ${expected.stateHash}, actual state hash ${actualStateHash}.`,
    expectedStateHash: expected.stateHash,
    actualStateHash,
  };
}

function validateCheckpointIndex(checkpoint: ReplayCheckpoint<unknown>, commandCount: number): void {
  if (!Number.isSafeInteger(checkpoint.afterCommand) || checkpoint.afterCommand < 0 || checkpoint.afterCommand > commandCount) {
    throw new RangeError(`Replay checkpoint afterCommand must be between 0 and ${commandCount}.`);
  }
}

/** Execute a command log headlessly and verify all supplied checkpoints plus the final hash. */
export async function replayCommandLog<TState, TCommand>(
  log: ReplayCommandLog<TState, TCommand>,
  applyCommand: (state: TState, command: TCommand, context: { readonly seed: unknown; readonly afterCommand: number }) => TState,
  adapter?: StateHashAdapter,
): Promise<ReplayResult<TState, TCommand>> {
  if (log.schemaVersion !== 1) {
    throw new Error(`Unsupported replay schema version: ${String(log.schemaVersion)}`);
  }
  const checkpoints = log.checkpoints ?? [];
  for (const checkpoint of checkpoints) {
    validateCheckpointIndex(checkpoint, log.commands.length);
  }

  const checkpointByIndex = new Map<number, ReplayCheckpoint<TState>>();
  for (const checkpoint of checkpoints) {
    if (checkpointByIndex.has(checkpoint.afterCommand)) {
      throw new Error(`Duplicate replay checkpoint after command ${checkpoint.afterCommand}.`);
    }
    checkpointByIndex.set(checkpoint.afterCommand, checkpoint);
  }

  let state = log.initialState;
  const steps: ReplayStep<TState, TCommand>[] = [];
  for (let afterCommand = 0; afterCommand <= log.commands.length; afterCommand += 1) {
    const stateHash = await hashState(state, adapter);
    const command = afterCommand === 0 ? undefined : log.commands[afterCommand - 1];
    const step: ReplayStep<TState, TCommand> = command === undefined
      ? { afterCommand, state, stateHash }
      : { afterCommand, command, state, stateHash };
    steps.push(step);

    const expected = checkpointByIndex.get(afterCommand);
    if (expected !== undefined) {
      const comparison = await compareCheckpoint(expected, { state, stateHash }, adapter);
      if (!comparison.matches) {
        throw new ReplayMismatchError({
          location: `checkpoint after command ${afterCommand}`,
          expectedStateHash: expected.stateHash,
          actualStateHash: stateHash,
          expectedState: expected.state,
          actualState: state,
        });
      }
    }

    if (afterCommand < log.commands.length) {
      state = applyCommand(state, log.commands[afterCommand]!, {
        seed: log.seed,
        afterCommand: afterCommand + 1,
      });
    }
  }

  const finalStateHash = steps[steps.length - 1]!.stateHash;
  if (log.finalStateHash !== undefined && log.finalStateHash !== finalStateHash) {
    throw new ReplayMismatchError({
      location: 'final state',
      expectedStateHash: log.finalStateHash,
      actualStateHash: finalStateHash,
      expectedState: undefined,
      actualState: state,
    });
  }
  return { finalState: state, finalStateHash, steps };
}
