import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FakeWorker,
  WorkerBridgeClient,
  WorkerBridgeProtocolError,
  createEngineCommand,
  createEngineCommandRequest,
  createErrorEnvelope,
  createOpenAgendaCommand,
  createProposeLegislationCommand,
  createViewModelEnvelope,
  parseWorkerBridgeRequest,
  parseWorkerBridgeResponse,
  type EngineCommand,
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

test('validates the open-agenda intent payload at the protocol boundary', () => {
  const intent = createOpenAgendaCommand({
    commandId: 'agenda-1',
    idempotencyKey: 'agenda-1',
    issuedAt: '2026-08-13T00:00:00.000Z',
    expectedSequence: 0,
  });
  assert.equal(parseWorkerBridgeRequest(makeRequest(intent)).ok, true);
  assert.equal(parseWorkerBridgeRequest({ ...makeRequest(), command: { ...intent, payload: { unexpected: true } } }).ok, false);
  assert.equal(parseWorkerBridgeRequest({ ...makeRequest(), command: { ...intent, payload: 'bad' } }).ok, false);
});

test('accepts a valid legislation command envelope and rejects malformed payloads', () => {
  const legislation = createProposeLegislationCommand({
    commandId: 'legislation-1',
    idempotencyKey: 'legislation-1',
    issuedAt: '2026-08-13T00:00:00.000Z',
    expectedSequence: 0,
    payload: {
      proposalId: 'law-1',
      title: 'Public services act',
      kind: 'ordinary',
      institution: 'Ministry of Synthetic Services',
      resources: 100,
      implementationLagDays: 3,
    },
  });
  assert.equal(parseWorkerBridgeRequest(makeRequest(legislation)).ok, true);

  const malformedPayloads = [
    { ...legislation.payload, proposalId: ' ' },
    { ...legislation.payload, title: null },
    { ...legislation.payload, kind: 'unknown' },
    { ...legislation.payload, institution: 42 },
    { ...legislation.payload, resources: -1 },
    { ...legislation.payload, implementationLagDays: 0 },
    { ...legislation.payload, unexpected: true },
  ];
  for (const payload of malformedPayloads) {
    const result = parseWorkerBridgeRequest({
      ...makeRequest(),
      command: { ...legislation, payload },
    });
    assert.equal(result.ok, false);
  }
});

test('rejects whitespace-only negotiation fields before transport acceptance', () => {
  const negotiation = {
    ...command,
    type: 'make-offer',
    payload: { offerId: ' ', actorId: 'party:river', subject: 'support', expiresOn: '2026-08-20' },
  };
  assert.equal(parseWorkerBridgeRequest({ ...makeRequest(), command: negotiation }).ok, false);
});

test('rejects a request whose required fields are inherited from polluted Object.prototype without ledger mutation', () => {
  const worker = new FakeWorker({ autoRespond: false });
  const keys = ['protocolVersion', 'kind', 'requestId', 'sequence', 'command'] as const;
  const previous = new Map<string, PropertyDescriptor | undefined>();
  try {
    for (const key of keys) {
      previous.set(key, Object.getOwnPropertyDescriptor(Object.prototype, key));
      Object.defineProperty(Object.prototype, key, { configurable: true, value: key === 'protocolVersion' ? 1 : key === 'kind' ? 'EngineCommandRequest' : key === 'sequence' ? 1 : key === 'command' ? command : 'inherited' });
    }
    const sparse = {};
    const result = parseWorkerBridgeRequest(sparse);
    assert.equal(result.ok, false);
    worker.postMessage(sparse as unknown as Parameters<typeof worker.postMessage>[0]);
    assert.deepEqual(worker.receivedRequests(), []);
  } finally {
    for (const key of keys) {
      const descriptor = previous.get(key);
      if (descriptor === undefined) delete (Object.prototype as Record<string, unknown>)[key];
      else Object.defineProperty(Object.prototype, key, descriptor);
    }
  }
});

test('rejects accessor-backed request fields without invoking accessors or mutating the worker ledger', () => {
  const worker = new FakeWorker({ autoRespond: false });
  const responses: unknown[] = [];
  worker.subscribe((message) => responses.push(message));
  const request = { ...makeRequest() } as Record<string, unknown>;
  let getterReads = 0;
  Object.defineProperty(request, 'requestId', {
    configurable: true,
    enumerable: true,
    get: () => {
      getterReads += 1;
      throw new Error('getter-hit');
    },
  });

  let parsed: ReturnType<typeof parseWorkerBridgeRequest> | undefined;
  let parseThrew = false;
  try {
    parsed = parseWorkerBridgeRequest(request);
  } catch {
    parseThrew = true;
  }
  assert.equal(parseThrew, false);
  assert.equal(parsed?.ok, false);
  assert.equal(getterReads, 0);

  let postThrew = false;
  try {
    worker.postMessage(request as unknown as Parameters<typeof worker.postMessage>[0]);
  } catch {
    postThrew = true;
  }
  assert.equal(postThrew, false);
  assert.deepEqual(worker.receivedRequests(), []);
  assert.equal(responses.length, 1);
  assert.equal((responses[0] as { readonly kind: string }).kind, 'ErrorEnvelope');

  const proxy = new Proxy(makeRequest(), {
    ownKeys: () => { throw new Error('ownKeys-hit'); },
  });
  let proxyParsed: ReturnType<typeof parseWorkerBridgeRequest> | undefined;
  let proxyParseThrew = false;
  try {
    proxyParsed = parseWorkerBridgeRequest(proxy);
  } catch {
    proxyParseThrew = true;
  }
  assert.equal(proxyParseThrew, false);
  assert.equal(proxyParsed?.ok, false);

  let proxyPostThrew = false;
  try {
    worker.postMessage(proxy as unknown as Parameters<typeof worker.postMessage>[0]);
  } catch {
    proxyPostThrew = true;
  }
  assert.equal(proxyPostThrew, false);
  assert.deepEqual(worker.receivedRequests(), []);
  assert.equal(responses.length, 2);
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
  const invalidRequest = { ...makeRequest(), command: { ...command, type: '' } };
  assert.equal(parseWorkerBridgeRequest(invalidRequest).ok, false);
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

test('rejects a pending request with a stable timeout error and ignores a late reply', async () => {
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
  assert.equal(protocolErrors[0]?.code, 'LATE_RESPONSE');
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
