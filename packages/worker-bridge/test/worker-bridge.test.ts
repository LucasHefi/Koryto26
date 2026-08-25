import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FakeWorker,
  WorkerBridgeClient,
  WorkerBridgeProtocolError,
  createEngineCommand,
  createEngineCommandRequest,
  createErrorEnvelope,
  createViewModelEnvelope,
  parseWorkerBridgeRequest,
  parseWorkerBridgeResponse,
  parseEngineCommand,
  type EngineCommand,
  createMessagePortTransport,
} from '../src/index.ts';

const command = createEngineCommand({
  commandId: 'command-1',
  idempotencyKey: 'idempotency-1',
  issuedAt: '2026-08-13T00:00:00.000Z',
  expectedSequence: 0,
  type: 'adjust-score',
  payload: { delta: 1 },
});

function makeRequest(commandValue: EngineCommand = command) {
  return createEngineCommandRequest({
    requestId: 'request-1',
    sequence: 1,
    command: commandValue,
  });
}

test('accepts valid versioned request, view-model response, and error envelopes', () => {
  const request = makeRequest();
  const viewModel = createViewModelEnvelope({
    requestId: request.requestId,
    sequence: request.sequence,
    stateHash: 'snapshot-hash-1',
    viewModel: { score: 1, label: 'ready' },
  });
  const error = createErrorEnvelope({
    requestId: request.requestId,
    sequence: request.sequence,
    error: { code: 'COMMAND_REJECTED', message: 'Command was rejected.' },
  });

  assert.equal(parseWorkerBridgeRequest(request).ok, true);
  assert.equal(parseWorkerBridgeResponse(viewModel).ok, true);
  assert.equal(parseWorkerBridgeResponse(error).ok, true);
});

test('rejects transparent proxy-backed request and response envelopes at the boundary', () => {
  let requestReads = 0;
  let responseReads = 0;
  const request = new Proxy(makeRequest(), { get() { requestReads += 1; throw new Error('request normalization read') } });
  const response = new Proxy(createViewModelEnvelope({
    requestId: 'request-1',
    sequence: 1,
    stateHash: 'hash',
    viewModel: { score: 1, label: 'ready' },
  }), { get() { responseReads += 1; throw new Error('response normalization read') } });

  assert.equal(parseWorkerBridgeRequest(request).ok, false);
  assert.equal(parseWorkerBridgeResponse(response).ok, false);
  assert.equal(requestReads, 0);
  assert.equal(responseReads, 0);
});

test('rejects invalid protocol versions and malformed messages without throwing', () => {
  const invalidRequest = { ...makeRequest(), protocolVersion: 99 };
  const invalidResponse = {
    ...createViewModelEnvelope({
      requestId: 'request-1',
      sequence: 1,
      stateHash: 'hash',
      viewModel: { score: 1 },
    }),
    viewModel: { score: Number.NaN },
  };

  const requestResult = parseWorkerBridgeRequest(invalidRequest);
  const responseResult = parseWorkerBridgeResponse(invalidResponse);

  assert.equal(requestResult.ok, false);
  assert.equal(responseResult.ok, false);
  if (requestResult.ok === false) assert.equal(requestResult.error.code, 'UNSUPPORTED_VERSION');
  if (responseResult.ok === false) assert.equal(responseResult.error.code, 'INVALID_MESSAGE');
});

test('rejects an accessor-backed error sequence without invoking its getter', () => {
  let getterInvoked = false;
  const response = createErrorEnvelope({
    requestId: 'request-1',
    sequence: 1,
    error: { code: 'COMMAND_REJECTED', message: 'nope' },
  }) as unknown as Record<string, unknown>;
  Object.defineProperty(response, 'sequence', {
    configurable: true,
    enumerable: true,
    get() {
      getterInvoked = true;
      throw new Error('sequence getter must not run');
    },
  });

  let thrown: unknown;
  try {
    const result = parseWorkerBridgeResponse(response);
    assert.equal(result.ok, false);
    if (result.ok === false) assert.equal(result.error.code, 'INVALID_MESSAGE');
  } catch (error: unknown) {
    thrown = error;
  }
  assert.equal(thrown, undefined);
  assert.equal(getterInvoked, false);
});

test('rejects accessor-backed object payload fields without invoking getters', () => {
  let getterInvoked = false;
  const viewModel = {} as Record<string, unknown>;
  Object.defineProperty(viewModel, 'score', {
    enumerable: true,
    get() {
      getterInvoked = true;
      return 1;
    },
  });
  const result = parseWorkerBridgeResponse(createViewModelEnvelope({
    requestId: 'request-1',
    sequence: 1,
    stateHash: 'hash',
    viewModel: viewModel as never,
  }));
  assert.equal(result.ok, false);
  assert.equal(getterInvoked, false);
});

test('rejects sparse and accessor-backed array payloads without invoking getters', () => {
  const sparse = [] as unknown[];
  sparse.length = 1;
  const sparseResult = parseWorkerBridgeResponse(createViewModelEnvelope({
    requestId: 'request-1',
    sequence: 1,
    stateHash: 'hash',
    viewModel: sparse as never,
  }));
  assert.equal(sparseResult.ok, false);

  let getterInvoked = false;
  const accessorArray = [1] as unknown[];
  Object.defineProperty(accessorArray, '0', {
    configurable: true,
    enumerable: true,
    get() {
      getterInvoked = true;
      return 1;
    },
  });
  const accessorResult = parseWorkerBridgeResponse(createViewModelEnvelope({
    requestId: 'request-1',
    sequence: 1,
    stateHash: 'hash',
    viewModel: accessorArray as never,
  }));
  assert.equal(accessorResult.ok, false);
  assert.equal(getterInvoked, false);
});

test('rejects an out-of-order response and then accepts the next expected snapshot', async () => {
  const worker = new FakeWorker({ autoRespond: false });
  const client = new WorkerBridgeClient(worker);
  const first = client.sendCommand(command);
  const second = client.sendCommand({ ...command, commandId: 'command-2' });

  worker.respond('request-2');
  await assert.rejects(second, (error: unknown) => {
    return error instanceof WorkerBridgeProtocolError && error.code === 'OUT_OF_ORDER';
  });

  worker.respond('request-1');
  const snapshot = await first;
  assert.equal(snapshot.sequence, 1);
  assert.deepEqual(snapshot.viewModel, { acknowledgedCommand: 'command-1' });
});

test('rejects a response whose request correlation does not match', async () => {
  const worker = new FakeWorker({ autoRespond: false });
  const client = new WorkerBridgeClient(worker);
  const pending = client.sendCommand(command);
  worker.deliverResponse(
    createViewModelEnvelope({
      requestId: 'wrong-request',
      sequence: 1,
      stateHash: 'hash',
      viewModel: { score: 1 },
    }),
  );

  await assert.rejects(pending, (error: unknown) => {
    return error instanceof WorkerBridgeProtocolError && error.code === 'CORRELATION_MISMATCH';
  });
});

test('projects a worker-owned canonical state into a snapshot-only view model', async () => {
  type CanonicalState = { score: number; secretSeed: number };
  const worker = new FakeWorker<CanonicalState>({
    initialState: { score: 0, secretSeed: 8675309 },
    reduce(state, receivedCommand) {
      return {
        state: { ...state, score: state.score + 1 },
        stateHash: `hash-${receivedCommand.commandId}`,
        viewModel: { score: state.score + 1, status: 'updated' },
      };
    },
  });
  const client = new WorkerBridgeClient<{ readonly score: number; readonly status: string }>(worker);

  const snapshot = await client.sendCommand(command);

  assert.deepEqual(snapshot.viewModel, { score: 1, status: 'updated' });
  assert.equal('state' in snapshot, false);
  assert.equal('canonicalState' in snapshot, false);
  assert.equal('secretSeed' in snapshot.viewModel, false);

  const leakedEnvelope = {
    ...createViewModelEnvelope({
      requestId: 'request-1',
      sequence: 1,
      stateHash: 'hash-command-1',
      viewModel: { score: 1, status: 'updated' },
    }),
    state: { score: 1, secretSeed: 8675309 },
  };
  assert.equal(parseWorkerBridgeResponse(leakedEnvelope).ok, false);
});


test('serializes request correlation and sequence in the fake worker transport', async () => {
  const worker = new FakeWorker();
  const client = new WorkerBridgeClient(worker);
  const snapshot = await client.sendCommand(command);

  assert.equal(snapshot.requestId, 'request-1');
  assert.equal(snapshot.sequence, 1);
  assert.deepEqual(worker.receivedRequests().map((request) => request.sequence), [1]);
});

test('rejects an invalid command before it crosses the transport boundary', async () => {
  const worker = new FakeWorker({ autoRespond: false });
  const client = new WorkerBridgeClient(worker);
  const invalidCommand = { ...command, type: '' } as EngineCommand;

  const pending = client.sendCommand(invalidCommand);

  await assert.rejects(pending, (error: unknown) => {
    return error instanceof WorkerBridgeProtocolError && error.code === 'INVALID_COMMAND';
  });
  assert.deepEqual(worker.receivedRequests(), []);
});

test('reports duplicate replies without resolving or mutating a request twice', async () => {
  const protocolErrors: WorkerBridgeProtocolError[] = [];
  let reductions = 0;
  const worker = new FakeWorker({
    reduce(state, receivedCommand) {
      reductions += 1;
      return {
        state,
        stateHash: `hash-${receivedCommand.commandId}`,
        viewModel: { acknowledgedCommand: receivedCommand.commandId },
      };
    },
  });
  const client = new WorkerBridgeClient(worker, {
    onProtocolError: (error) => protocolErrors.push(error),
  });

  const pending = client.sendCommand(command);
  const snapshot = await pending;
  worker.respond('request-1');

  assert.equal(reductions, 1);
  assert.equal(protocolErrors.length, 1);
  assert.equal(protocolErrors[0]?.code, 'DUPLICATE_RESPONSE');
  assert.deepEqual(snapshot.viewModel, { acknowledgedCommand: 'command-1' });
});

test('retains an indeterminate request so a late reply can reconcile a retry', async () => {
  const worker = new FakeWorker({ autoRespond: false });
  const protocolErrors: WorkerBridgeProtocolError[] = [];
  const client = new WorkerBridgeClient(worker, {
    timeoutMs: 10,
    onProtocolError: (error) => protocolErrors.push(error),
  });

  const pending = client.sendCommand(command);

  await assert.rejects(pending, (error: unknown) => {
    return error instanceof WorkerBridgeProtocolError
      && error.code === 'TIMEOUT'
      && error.requestId === 'request-1'
      && error.sequence === 1;
  });
  worker.respond('request-1');
  const retry = await client.sendCommand(command);
  assert.deepEqual(retry.viewModel, { acknowledgedCommand: 'command-1' });
  assert.equal(protocolErrors.length, 0);
});

test('late success advances the response cursor once and permits the next ordered request', async () => {
  const worker = new FakeWorker({ autoRespond: false });
  const client = new WorkerBridgeClient(worker, { timeoutMs: 2 });
  await assert.rejects(client.sendCommand(command), (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'TIMEOUT');
  worker.respond('request-1');
  const reconciled = await client.sendCommand(command);
  assert.equal(reconciled.sequence, 1);
  const next = client.sendCommand(createEngineCommand({ ...command, commandId: 'command-2', idempotencyKey: 'idempotency-2', expectedSequence: 1 }));
  worker.respond('request-2');
  assert.equal((await next).sequence, 2);
});

test('late remote rejection is cached, coalesced, and clears indeterminate state', async () => {
  const worker = new FakeWorker({ autoRespond: false });
  const client = new WorkerBridgeClient(worker, { timeoutMs: 2 });
  await assert.rejects(client.sendCommand(command), (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'TIMEOUT');
  worker.deliverResponse(createErrorEnvelope({ requestId: 'request-1', sequence: 1, error: { code: 'COMMAND_REJECTED', message: 'nope', details: { reason: 'test' } } }));
  await assert.rejects(client.sendCommand(command), (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'REMOTE_ERROR' && error.remoteCode === 'COMMAND_REJECTED' && error.details?.reason === 'test');
  const next = client.sendCommand(createEngineCommand({ ...command, commandId: 'command-2', idempotencyKey: 'idempotency-2', expectedSequence: 1 }));
  worker.respond('request-2');
  assert.equal((await next).sequence, 2);
});

test('reattached retries have their own timeout and concurrent retries share one transport attempt', async () => {
  const worker = new FakeWorker({ autoRespond: false });
  const client = new WorkerBridgeClient(worker, { timeoutMs: 2 });
  await assert.rejects(client.sendCommand(command), (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'TIMEOUT');
  const firstRetry = client.sendCommand(command);
  const secondRetry = client.sendCommand(command);
  assert.equal(worker.receivedRequests().length, 1);
  await assert.rejects(firstRetry, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'TIMEOUT');
  await assert.rejects(secondRetry, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'TIMEOUT');
  client.close();
});

test('close rejects every coalesced retry waiter and permanently detaches the bridge', async () => {
  const listeners = new Set<(message: unknown) => void>();
  let posts = 0;
  let closes = 0;
  let unsubscribes = 0;
  const transport = {
    postMessage() { posts += 1; },
    subscribe(listener: (message: unknown) => void) {
      listeners.add(listener);
      return () => { unsubscribes += 1; listeners.delete(listener); };
    },
    close() { closes += 1; },
  };
  const client = new WorkerBridgeClient(transport, { timeoutMs: 2 });
  await assert.rejects(client.sendCommand(command), (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'TIMEOUT');
  const firstRetry = client.sendCommand(command);
  const secondRetry = client.sendCommand(command);
  client.close();
  await assert.rejects(firstRetry, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'INVALID_MESSAGE' && /closed/i.test(error.message));
  await assert.rejects(secondRetry, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'INVALID_MESSAGE' && /closed/i.test(error.message));
  client.close();
  assert.equal(posts, 2);
  assert.equal(closes, 1);
  assert.equal(unsubscribes, 1);
  await assert.rejects(client.sendCommand(command), (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'INVALID_MESSAGE');
  assert.equal(posts, 2);
  for (const listener of listeners) listener(createViewModelEnvelope({ requestId: 'request-1', sequence: 1, stateHash: 'late', viewModel: { late: true } }));
});

test('non-consuming INVALID_COMMAND reuses sequence one while isolating an old late duplicate', async () => {
  const worker = new FakeWorker({ autoRespond: false });
  const protocolErrors: WorkerBridgeProtocolError[] = [];
  const client = new WorkerBridgeClient(worker, { onProtocolError: (error) => protocolErrors.push(error) });
  const first = client.sendCommand(command);
  worker.deliverResponse(createErrorEnvelope({ requestId: 'request-1', sequence: 1, error: { code: 'INVALID_COMMAND', message: 'unsupported', details: { sequenceConsumed: false } } }));
  await assert.rejects(first, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'REMOTE_ERROR' && error.remoteCode === 'INVALID_COMMAND' && error.details?.sequenceConsumed === false);
  const next = client.sendCommand(createEngineCommand({ ...command, commandId: 'command-2', idempotencyKey: 'idempotency-2', expectedSequence: 0 }));
  assert.equal(worker.receivedRequests().at(-1)?.sequence, 1);
  worker.deliverResponse(createViewModelEnvelope({ requestId: 'request-1', sequence: 1, stateHash: 'late-old', viewModel: { old: true } }));
  worker.deliverResponse(createViewModelEnvelope({ requestId: 'request-2', sequence: 1, stateHash: 'fresh', viewModel: { fresh: true } }));
  assert.equal((await next).requestId, 'request-2');
  assert.equal(protocolErrors.some((error) => error.code === 'DUPLICATE_RESPONSE'), true);
});

test('consuming COMMAND_REJECTED still advances to sequence two', async () => {
  const worker = new FakeWorker({ autoRespond: false });
  const client = new WorkerBridgeClient(worker);
  const first = client.sendCommand(command);
  worker.deliverResponse(createErrorEnvelope({ requestId: 'request-1', sequence: 1, error: { code: 'COMMAND_REJECTED', message: 'consumed', details: { sequenceConsumed: true } } }));
  await assert.rejects(first, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'REMOTE_ERROR');
  const next = client.sendCommand(createEngineCommand({ ...command, commandId: 'command-2', idempotencyKey: 'idempotency-2', expectedSequence: 1 }));
  assert.equal(worker.receivedRequests().at(-1)?.sequence, 2);
  worker.respond('request-2');
  assert.equal((await next).sequence, 2);
});

test('protocol failure followed by close cleans up the transport exactly once', async () => {
  const listeners = new Set<(message: unknown) => void>();
  let posts = 0;
  let closes = 0;
  let unsubscribes = 0;
  const transport = {
    postMessage() { posts += 1; },
    subscribe(listener: (message: unknown) => void) { listeners.add(listener); return () => { unsubscribes += 1; listeners.delete(listener); }; },
    close() { closes += 1; },
  };
  const client = new WorkerBridgeClient(transport, { timeoutMs: 2 });
  await assert.rejects(client.sendCommand(command), (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'TIMEOUT');
  const firstRetry = client.sendCommand(command);
  const secondRetry = client.sendCommand(command);
  for (const listener of listeners) listener({ protocolVersion: 1, kind: 'MalformedResponse' });
  await assert.rejects(firstRetry, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'INVALID_MESSAGE');
  await assert.rejects(secondRetry, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'INVALID_MESSAGE');
  client.close();
  client.close();
  assert.equal(posts, 2);
  assert.equal(unsubscribes, 1);
  assert.equal(closes, 1);
  assert.equal(listeners.size, 0);
});

test('earliest non-consuming response supersedes higher pending sequence and permits a fresh sequence-one request', async () => {
  const worker = new FakeWorker({ autoRespond: false });
  const protocolErrors: WorkerBridgeProtocolError[] = [];
  const client = new WorkerBridgeClient(worker, { timeoutMs: 20, onProtocolError: (error) => protocolErrors.push(error) });
  const first = client.sendCommand(command);
  const second = client.sendCommand(createEngineCommand({ ...command, commandId: 'command-2', idempotencyKey: 'idempotency-2', expectedSequence: 1 }));
  worker.deliverResponse(createErrorEnvelope({ requestId: 'request-1', sequence: 1, error: { code: 'INVALID_COMMAND', message: 'unsupported', details: { sequenceConsumed: false } } }));
  await assert.rejects(first, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'REMOTE_ERROR');
  await assert.rejects(second, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'OPERATION_INDETERMINATE' && error.details?.sequenceConsumed === false);
  const third = client.sendCommand(createEngineCommand({ ...command, commandId: 'command-3', idempotencyKey: 'idempotency-3', expectedSequence: 0 }));
  assert.deepEqual(worker.receivedRequests().at(-1), { protocolVersion: 1, kind: 'EngineCommandRequest', requestId: 'request-3', sequence: 1, command: createEngineCommand({ ...command, commandId: 'command-3', idempotencyKey: 'idempotency-3', expectedSequence: 0 }) });
  worker.deliverResponse(createViewModelEnvelope({ requestId: 'request-1', sequence: 1, stateHash: 'late-one', viewModel: { late: 1 } }));
  worker.deliverResponse(createViewModelEnvelope({ requestId: 'request-2', sequence: 2, stateHash: 'late-two', viewModel: { late: 2 } }));
  worker.deliverResponse(createViewModelEnvelope({ requestId: 'request-3', sequence: 1, stateHash: 'fresh-three', viewModel: { fresh: 3 } }));
  assert.equal((await third).requestId, 'request-3');
  assert.equal(protocolErrors.some((error) => error.code === 'DUPLICATE_RESPONSE'), true);
});

test('preserves remote error code and details while rejecting the correlated request', async () => {
  const worker = new FakeWorker({ autoRespond: false });
  const client = new WorkerBridgeClient(worker);
  const pending = client.sendCommand(command);

  worker.deliverResponse(createErrorEnvelope({
    requestId: 'request-1',
    sequence: 1,
    error: {
      code: 'COMMAND_REJECTED',
      message: 'The command is not allowed in this phase.',
      details: { phase: 'review' },
    },
  }));

  await assert.rejects(pending, (error: unknown) => {
    return error instanceof WorkerBridgeProtocolError
      && error.code === 'REMOTE_ERROR'
      && error.remoteCode === 'COMMAND_REJECTED'
      && error.details?.phase === 'review';
  });
});

test('adapts a MessagePort-like worker boundary and detaches listeners on close', async () => {
  const listeners = new Set<(event: { readonly data: unknown }) => void>();
  const posted: unknown[] = [];
  const port = {
    postMessage(message: unknown) { posted.push(message); },
    addEventListener(_type: 'message', listener: (event: { readonly data: unknown }) => void) { listeners.add(listener); },
    removeEventListener(_type: 'message', listener: (event: { readonly data: unknown }) => void) { listeners.delete(listener); },
  };
  const transport = createMessagePortTransport(port);
  const client = new WorkerBridgeClient(transport);
  const pending = client.sendCommand(command);
  const request = posted[0] as { requestId: string; sequence: number };
  for (const listener of listeners) listener({ data: createViewModelEnvelope({ requestId: request.requestId, sequence: request.sequence, stateHash: 'h', viewModel: { value: 1 } }) });
  const received = await pending;
  assert.equal((received.viewModel as { readonly value: number }).value, 1);
  transport.close?.();
  assert.equal(listeners.size, 0);
});

test('emits bounded response timing from an injected monotonic clock', async () => {
  let now = 10
  const timings: number[] = []
  const worker = new FakeWorker({ autoRespond: false })
  const client = new WorkerBridgeClient(worker, { now: () => now, onTiming: (timing) => timings.push(timing.responseMs) })
  const pending = client.sendCommand(command)
  now = 17
  worker.respond('request-1')
  await pending
  assert.deepEqual(timings, [7])
  assert.equal(timings[0] >= 0 && timings[0] < 1000, true)
})

test('returns INVALID_MESSAGE instead of throwing for hostile request and response objects', () => {
  const prototypeTrap = new Proxy({}, { getPrototypeOf() { throw new Error('prototype trap') } })
  const hostileRequestResult = parseWorkerBridgeRequest(prototypeTrap)
  assert.equal(hostileRequestResult.ok, false)
  if (!hostileRequestResult.ok) assert.equal(hostileRequestResult.error.code, 'INVALID_MESSAGE')

  const requestWithThrowingVersion = Object.create(null) as Record<string, unknown>
  Object.assign(requestWithThrowingVersion, makeRequest())
  Object.defineProperty(requestWithThrowingVersion, 'protocolVersion', { get() { throw new Error('version getter') } })
  const requestResult = parseWorkerBridgeRequest(requestWithThrowingVersion)
  assert.equal(requestResult.ok, false)
  if (!requestResult.ok) assert.equal(requestResult.error.code, 'INVALID_MESSAGE')

  const responseWithThrowingVersion = Object.create(null) as Record<string, unknown>
  Object.assign(responseWithThrowingVersion, createViewModelEnvelope({ requestId: 'request-1', sequence: 1, stateHash: 'h', viewModel: { value: 1 } }))
  Object.defineProperty(responseWithThrowingVersion, 'protocolVersion', { get() { throw new Error('version getter') } })
  const responseResult = parseWorkerBridgeResponse(responseWithThrowingVersion)
  assert.equal(responseResult.ok, false)
  if (!responseResult.ok) assert.equal(responseResult.error.code, 'INVALID_MESSAGE')
})

test('returns INVALID_MESSAGE instead of throwing for a hostile direct command object', () => {
  const hostileInputs: unknown[] = [
    new Proxy({}, { getPrototypeOf() { throw new Error('prototype trap') } }),
    Object.defineProperty({ ...command }, 'schemaVersion', { get() { throw new Error('version getter') } }),
  ]
  const cyclicCommand = { ...command, payload: {} as Record<string, unknown> }
  cyclicCommand.payload.self = cyclicCommand.payload
  hostileInputs.push(cyclicCommand)

  for (const input of hostileInputs) {
    const result = parseEngineCommand(input)
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.code, 'INVALID_MESSAGE')
  }
})

test('rejects a hostile direct command at the client boundary without mutating transport state', async () => {
  const worker = new FakeWorker({ autoRespond: false })
  const client = new WorkerBridgeClient(worker)
  const hostileCommand = new Proxy({}, { getPrototypeOf() { throw new Error('prototype trap') } }) as EngineCommand

  await assert.rejects(client.sendCommand(hostileCommand), (error: unknown) => {
    return error instanceof WorkerBridgeProtocolError && error.code === 'INVALID_COMMAND'
  })
  assert.deepEqual(worker.receivedRequests(), [])

  const pending = client.sendCommand(command)
  assert.equal(worker.receivedRequests()[0]?.requestId, 'request-1')
  worker.respond('request-1')
  await pending
})

test('rejects inherited, symbol, accessor, and cyclic protocol fields without throwing', () => {
  const inherited = Object.create({ requestId: 'polluted' })
  Object.assign(inherited, { ...makeRequest(), requestId: undefined })
  assert.equal(parseWorkerBridgeRequest(inherited).ok, false)
  const withSymbol = { ...makeRequest(), [Symbol('hidden')]: 1 }
  assert.equal(parseWorkerBridgeRequest(withSymbol).ok, false)
  const accessor = { ...makeRequest() }
  Object.defineProperty(accessor, 'sequence', { get() { throw new Error('sequence getter') } })
  assert.equal(parseWorkerBridgeRequest(accessor).ok, false)
})

test('fails closed after an invalid response and does not accept a later response', async () => {
  const worker = new FakeWorker({ autoRespond: false })
  const errors: WorkerBridgeProtocolError[] = []
  const client = new WorkerBridgeClient(worker, { onProtocolError: (error) => errors.push(error) })
  const pending = client.sendCommand(command)
  worker.deliverResponse({ kind: 'ViewModelEnvelope', protocolVersion: 1 })
  await assert.rejects(pending, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'INVALID_MESSAGE')
  worker.deliverResponse(createViewModelEnvelope({ requestId: 'request-1', sequence: 1, stateHash: 'h', viewModel: { value: 1 } }))
  assert.equal(errors[0]?.code, 'INVALID_MESSAGE')
  assert.equal(errors.length, 1)
})

test('fails closed on MessagePort error and rejects all pending requests', async () => {
  const listeners = new Map<string, Set<(event: { readonly data?: unknown; readonly error?: unknown }) => void>>()
  const posted: unknown[] = []
  let closed = 0
  const port = {
    postMessage(message: unknown) { posted.push(message) },
    addEventListener(type: string, listener: (event: { readonly data?: unknown; readonly error?: unknown }) => void) {
      const registered = listeners.get(type) ?? new Set()
      registered.add(listener)
      listeners.set(type, registered)
    },
    removeEventListener(type: string, listener: (event: { readonly data?: unknown; readonly error?: unknown }) => void) {
      listeners.get(type)?.delete(listener)
    },
    close() { closed += 1 },
  }
  const transport = createMessagePortTransport(port as Parameters<typeof createMessagePortTransport>[0])
  const client = new WorkerBridgeClient(transport)
  const first = client.sendCommand(command)
  const second = client.sendCommand({ ...command, commandId: 'command-2' })

  for (const listener of listeners.get('error') ?? []) listener({ error: new Error('worker crashed') })

  await assert.rejects(first, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'INVALID_MESSAGE')
  await assert.rejects(second, (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'INVALID_MESSAGE')
  assert.equal(posted.length, 2)
  assert.equal(closed, 1)
  assert.equal(listeners.get('error')?.size, 0)
  assert.equal(listeners.get('messageerror')?.size, 0)
  await assert.rejects(client.sendCommand(command), (error: unknown) => error instanceof WorkerBridgeProtocolError && error.code === 'INVALID_MESSAGE')
  assert.equal(posted.length, 2)
})
