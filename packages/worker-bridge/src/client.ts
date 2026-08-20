import {
  createErrorEnvelope,
  createViewModelEnvelope,
  parseEngineCommand,
  parseWorkerBridgeRequest,
  parseWorkerBridgeResponse,
  projectSnapshot,
  type EngineCommand,
  type JsonValue,
  type JsonObject,
  type WorkerBridgeRequest,
  type WorkerBridgeResponse,
} from './protocol.ts';
import type { WorkerBridgeTransport } from './transport.ts';

export type WorkerBridgeErrorCode =
  | 'INVALID_MESSAGE'
  | 'INVALID_COMMAND'
  | 'UNSUPPORTED_VERSION'
  | 'OUT_OF_ORDER'
  | 'CORRELATION_MISMATCH'
  | 'DUPLICATE_RESPONSE'
  | 'LATE_RESPONSE'
  | 'TIMEOUT'
  | 'OPERATION_INDETERMINATE'
  | 'REMOTE_ERROR';

export interface WorkerBridgeClientOptions {
  /** Reject pending requests after this many milliseconds. Omit to disable timeouts. */
  readonly timeoutMs?: number;
  /** Observe replies which cannot be applied to a pending request. */
  readonly onProtocolError?: (error: WorkerBridgeProtocolError) => void;
  /** Bounded instrumentation hook; values are observational and not game state. */
  readonly onTiming?: (timing: { readonly requestId: string; readonly sequence: number; readonly responseMs: number }) => void;
  /** Optional monotonic clock supplied by the host; omitted timing is intentionally unmeasured. */
  readonly now?: () => number;
}

export interface WorkerBridgeProtocolErrorMetadata {
  readonly requestId?: string;
  readonly sequence?: number;
  readonly remoteCode?: string;
  readonly details?: Readonly<Record<string, JsonValue>>;
}

declare function setTimeout(handler: () => void, timeout?: number): unknown;
declare function clearTimeout(handle: unknown): void;

export class WorkerBridgeProtocolError extends Error {
  readonly name = 'WorkerBridgeProtocolError';
  readonly code: WorkerBridgeErrorCode;
  readonly requestId: string | undefined;
  readonly sequence: number | undefined;
  readonly remoteCode: string | undefined;
  readonly details: Readonly<Record<string, JsonValue>> | undefined;

  constructor(code: WorkerBridgeErrorCode, message: string, metadata: WorkerBridgeProtocolErrorMetadata = {}) {
    super(message);
    this.code = code;
    this.requestId = metadata.requestId;
    this.sequence = metadata.sequence;
    this.remoteCode = metadata.remoteCode;
    this.details = metadata.details;
  }
}

export interface SnapshotResponse<TViewModel extends JsonValue = JsonValue> {
  readonly requestId: string;
  readonly sequence: number;
  readonly stateHash: string;
  readonly viewModel: TViewModel;
  readonly projection?: JsonObject;
}

type Pending<TViewModel extends JsonValue> = {
  readonly requestId: string;
  readonly sequence: number;
  readonly resolve: (response: SnapshotResponse<TViewModel>) => void;
  readonly reject: (error: WorkerBridgeProtocolError) => void;
  timeoutHandle: unknown | undefined;
  startedAt: number | undefined;
  readonly commandKey: string;
  readonly request: WorkerBridgeRequest;
  readonly waiters: Array<{ readonly resolve: (response: SnapshotResponse<TViewModel>) => void; readonly reject: (error: WorkerBridgeProtocolError) => void }>;
};

type SettledRequest = {
  readonly requestId: string;
  readonly sequence: number;
  readonly status: 'resolved' | 'rejected' | 'timed-out';
};

type Indeterminate<TViewModel extends JsonValue> = {
  readonly request: WorkerBridgeRequest;
  readonly commandKey: string;
  response?: SnapshotResponse<TViewModel>;
  rejection?: WorkerBridgeProtocolError;
};

const MAX_LEDGER_ENTRIES = 64;

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
}

export class WorkerBridgeClient<TViewModel extends JsonValue = JsonValue> {
  private nextRequestNumber = 1;
  private nextSequence = 1;
  private expectedResponseSequence = 1;
  private readonly pending = new Map<string, Pending<TViewModel>>();
  private readonly settled = new Map<string, SettledRequest>();
  private readonly indeterminate = new Map<string, Indeterminate<TViewModel>>();
  private readonly unsubscribe: () => void;
  private readonly timeoutMs: number | undefined;
  private readonly onProtocolError: ((error: WorkerBridgeProtocolError) => void) | undefined;
  private readonly onTiming: WorkerBridgeClientOptions['onTiming'];
  private readonly now: (() => number) | undefined;
  private failedClosed = false;
  private cleanupComplete = false;

  private readonly transport: WorkerBridgeTransport;

  constructor(transport: WorkerBridgeTransport, options: WorkerBridgeClientOptions = {}) {
    if (options.timeoutMs !== undefined && (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)) {
      throw new RangeError('timeoutMs must be a positive finite number.');
    }
    this.transport = transport;
    this.timeoutMs = options.timeoutMs;
    this.onProtocolError = options.onProtocolError;
    this.onTiming = options.onTiming;
    this.now = options.now;
    this.unsubscribe = transport.subscribe((message) => this.receive(message));
  }

  sendCommand(command: EngineCommand): Promise<SnapshotResponse<TViewModel>> {
    if (this.failedClosed) {
      return Promise.reject(new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker bridge transport is unavailable.'));
    }
    const parsedCommand = parseEngineCommand(command);
    if (parsedCommand.ok === false) {
      return Promise.reject(new WorkerBridgeProtocolError('INVALID_COMMAND', parsedCommand.error.message));
    }
    const normalizedCommand = parsedCommand.value;
    const commandKey = stableJson(normalizedCommand);
    const existing = this.indeterminate.get(commandKey);
    if (existing !== undefined) {
      if (existing.response !== undefined) {
        this.indeterminate.delete(commandKey);
        this.recordSettled({ requestId: existing.request.requestId, sequence: existing.request.sequence, status: 'resolved' });
        return Promise.resolve(existing.response);
      }
      if (existing.rejection !== undefined) {
        this.indeterminate.delete(commandKey);
        this.recordSettled({ requestId: existing.request.requestId, sequence: existing.request.sequence, status: 'rejected' });
        return Promise.reject(existing.rejection);
      }
      const activePending = this.pending.get(existing.request.requestId);
      if (activePending !== undefined) {
        return new Promise<SnapshotResponse<TViewModel>>((resolve, reject) => activePending.waiters.push({ resolve, reject }));
      }
      return new Promise<SnapshotResponse<TViewModel>>((resolve, reject) => {
        const timeoutHandle = this.timeoutMs === undefined ? undefined : setTimeout(() => this.timeout(existing.request.requestId, existing.request.sequence), this.timeoutMs);
        const pending: Pending<TViewModel> = { requestId: existing.request.requestId, sequence: existing.request.sequence, resolve, reject, timeoutHandle, startedAt: this.now?.(), commandKey, request: existing.request, waiters: [{ resolve, reject }] };
        this.pending.set(existing.request.requestId, pending);
        this.transport.postMessage(existing.request);
      });
    }
    for (const operation of this.indeterminate.values()) {
      if (operation.commandKey !== commandKey) {
        return Promise.reject(new WorkerBridgeProtocolError('OPERATION_INDETERMINATE', 'A previous operation is indeterminate and must be reconciled first.'));
      }
    }
    const requestId = `request-${this.nextRequestNumber}`;
    this.nextRequestNumber += 1;
    const sequence = this.nextSequence;
    this.nextSequence += 1;
    const request: WorkerBridgeRequest = {
      protocolVersion: 1,
      kind: 'EngineCommandRequest',
      requestId,
      sequence,
      command: normalizedCommand,
    };

    return new Promise<SnapshotResponse<TViewModel>>((resolve, reject) => {
      const timeoutHandle = this.timeoutMs === undefined
        ? undefined
        : setTimeout(() => this.timeout(requestId, sequence), this.timeoutMs);
      this.pending.set(requestId, { requestId, sequence, resolve, reject, timeoutHandle, startedAt: this.now?.(), commandKey, request, waiters: [{ resolve, reject }] });
      this.transport.postMessage(request);
    });
  }

  close(): void {
    if (this.cleanupComplete) return;
    this.failedClosed = true;
    this.cleanupComplete = true;
    this.unsubscribe();
    this.transport.close?.();
    for (const pending of this.pending.values()) {
      this.clearPendingTimer(pending);
      this.rejectWaiters(pending, new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker bridge client was closed.'));
    }
    this.pending.clear();
    this.indeterminate.clear();
    this.settled.clear();
  }

  private receive(message: unknown): void {
    if (this.failedClosed) return;
    const parsed = parseWorkerBridgeResponse(message);
    if (parsed.ok === false) {
      const error = new WorkerBridgeProtocolError(parsed.error.code, parsed.error.message);
      this.reportProtocolError(error);
      this.failedClosed = true;
      this.rejectAll(parsed.error.code, parsed.error.message);
      return;
    }
    const response = parsed.value as WorkerBridgeResponse<TViewModel>;
    const pending = this.pending.get(response.requestId);
    const sequencePending = [...this.pending.values()].find((candidate) => candidate.sequence === response.sequence);
    if (pending === undefined && sequencePending !== undefined && this.settled.get(response.requestId) === undefined) {
      this.rejectPending(sequencePending, 'CORRELATION_MISMATCH', 'Response did not correlate to its request.');
      return;
    }
      if (pending === undefined) {
        const settled = this.settled.get(response.requestId);
        if (settled?.sequence === response.sequence) {
          const operation = [...this.indeterminate.values()].find((candidate) => candidate.request.requestId === response.requestId);
          if (settled.status === 'timed-out' && operation !== undefined) {
            if (response.kind === 'ViewModelEnvelope') {
              operation.response = this.snapshotResponse(response);
              this.recordSettled({ requestId: response.requestId, sequence: response.sequence, status: 'resolved' });
              this.expectedResponseSequence += 1;
              return;
            }
            const rejection = this.remoteError(response);
            operation.rejection = rejection;
            this.recordSettled({ requestId: response.requestId, sequence: response.sequence, status: 'rejected' });
            if (this.isNonConsuming(response)) {
              this.expectedResponseSequence = response.sequence;
              this.nextSequence = response.sequence;
            } else this.expectedResponseSequence += 1;
            return;
          }
        this.reportProtocolError(new WorkerBridgeProtocolError(
          settled.status === 'timed-out' ? 'LATE_RESPONSE' : 'DUPLICATE_RESPONSE',
          settled.status === 'timed-out' ? 'A response arrived after its request timed out.' : 'A response was delivered more than once.',
          { requestId: response.requestId, sequence: response.sequence },
        ));
        return;
      }
      this.reportProtocolError(new WorkerBridgeProtocolError(
        'CORRELATION_MISMATCH',
        'Response did not correlate to a pending request.',
        { requestId: response.requestId, sequence: response.sequence },
      ));
      return;
    }
    if (response.sequence !== pending.sequence) {
      this.rejectPending(pending, 'CORRELATION_MISMATCH', 'Response sequence did not match its request.');
      return;
    }
    if (response.sequence !== this.expectedResponseSequence) {
      this.rejectPending(
        pending,
        'OUT_OF_ORDER',
        `Expected response sequence ${this.expectedResponseSequence}, received ${response.sequence}.`,
      );
      return;
    }

    this.clearPendingTimer(pending);
    this.pending.delete(response.requestId);
    this.recordSettled({ requestId: response.requestId, sequence: response.sequence, status: 'rejected' });
    if (this.onTiming !== undefined && pending.startedAt !== undefined && this.now !== undefined) {
      this.onTiming({ requestId: response.requestId, sequence: response.sequence, responseMs: Math.max(0, this.now() - pending.startedAt) });
    }
    if (response.kind === 'ErrorEnvelope') {
      if (this.isNonConsuming(response)) {
        for (const superseded of [...this.pending.values()]) {
          if (superseded.sequence <= response.sequence) continue;
          this.clearPendingTimer(superseded);
          this.pending.delete(superseded.requestId);
          this.recordSettled({ requestId: superseded.requestId, sequence: superseded.sequence, status: 'rejected' });
          this.rejectWaiters(superseded, new WorkerBridgeProtocolError('OPERATION_INDETERMINATE', 'A higher-sequence request was superseded by a non-consuming worker response.', { requestId: superseded.requestId, sequence: superseded.sequence, details: { sequenceConsumed: false } }));
        }
        this.expectedResponseSequence = response.sequence;
        this.nextSequence = response.sequence;
      } else this.expectedResponseSequence += 1;
      this.indeterminate.delete(pending.commandKey);
      this.rejectWaiters(pending, this.remoteError(response));
      return;
    }
    this.expectedResponseSequence += 1;
    this.recordSettled({ requestId: response.requestId, sequence: response.sequence, status: 'resolved' });
    const snapshot = this.snapshotResponse(response);
    this.indeterminate.delete(pending.commandKey);
    this.resolveWaiters(pending, snapshot);
  }

  private snapshotResponse(response: Extract<WorkerBridgeResponse<TViewModel>, { kind: 'ViewModelEnvelope' }>): SnapshotResponse<TViewModel> {
    return {
      requestId: response.requestId,
      sequence: response.sequence,
      stateHash: response.stateHash,
      viewModel: response.viewModel,
      ...(response.projection === undefined ? {} : { projection: response.projection }),
    };
  }

  private timeout(requestId: string, sequence: number): void {
    const pending = this.pending.get(requestId);
    if (pending === undefined) return;
    this.pending.delete(requestId);
    this.recordSettled({ requestId, sequence, status: 'timed-out' });
    this.rememberIndeterminate(pending.commandKey, pending.request);
    this.rejectWaiters(pending, new WorkerBridgeProtocolError('TIMEOUT', `Request ${requestId} timed out.`, { requestId, sequence }));
  }

  private rememberIndeterminate(commandKey: string, request: WorkerBridgeRequest): void {
    this.indeterminate.set(commandKey, { request, commandKey });
    while (this.indeterminate.size > MAX_LEDGER_ENTRIES) this.indeterminate.delete(this.indeterminate.keys().next().value as string);
  }

  private recordSettled(request: SettledRequest): void {
    this.settled.set(request.requestId, request);
    while (this.settled.size > MAX_LEDGER_ENTRIES) this.settled.delete(this.settled.keys().next().value as string);
  }

  private remoteError(response: Extract<WorkerBridgeResponse<TViewModel>, { kind: 'ErrorEnvelope' }>): WorkerBridgeProtocolError {
    return new WorkerBridgeProtocolError('REMOTE_ERROR', response.error.message, {
      requestId: response.requestId,
      sequence: response.sequence,
      remoteCode: response.error.code,
      ...(response.error.details === undefined ? {} : { details: response.error.details }),
    });
  }

  private isNonConsuming(response: Extract<WorkerBridgeResponse<TViewModel>, { kind: 'ErrorEnvelope' }>): boolean {
    return (response.error.code === 'INVALID_COMMAND' || response.error.code === 'OUT_OF_ORDER' || response.error.code === 'DUPLICATE_REQUEST') && response.error.details?.sequenceConsumed === false;
  }

  private rejectWaiters(pending: Pending<TViewModel>, error: WorkerBridgeProtocolError): void {
    for (const waiter of pending.waiters) waiter.reject(error);
  }

  private resolveWaiters(pending: Pending<TViewModel>, response: SnapshotResponse<TViewModel>): void {
    for (const waiter of pending.waiters) waiter.resolve(response);
  }

  private rejectPending(pending: Pending<TViewModel>, code: WorkerBridgeErrorCode, message: string): void {
    this.clearPendingTimer(pending);
    this.pending.delete(pending.requestId);
    this.recordSettled({ requestId: pending.requestId, sequence: pending.sequence, status: 'rejected' });
    const error = new WorkerBridgeProtocolError(code, message, {
      requestId: pending.requestId,
      sequence: pending.sequence,
    });
    this.reportProtocolError(error);
    this.rejectWaiters(pending, error);
  }

  private clearPendingTimer(pending: Pending<TViewModel>): void {
    if (pending.timeoutHandle !== undefined) clearTimeout(pending.timeoutHandle);
  }

  private reportProtocolError(error: WorkerBridgeProtocolError): void {
    this.onProtocolError?.(error);
  }

  private rejectAll(code: 'INVALID_MESSAGE' | 'UNSUPPORTED_VERSION', message: string): void {
    for (const pending of this.pending.values()) {
      this.clearPendingTimer(pending);
      this.recordSettled({ requestId: pending.requestId, sequence: pending.sequence, status: 'rejected' });
      this.rejectWaiters(pending, new WorkerBridgeProtocolError(code, message));
    }
    this.pending.clear();
  }
}

export type FakeWorkerReducer<TCanonicalState, TViewModel extends JsonValue> = (
  state: TCanonicalState,
  command: EngineCommand,
) => {
  readonly state: TCanonicalState;
  readonly stateHash: string;
  readonly viewModel: TViewModel;
};

export interface FakeWorkerOptions<TCanonicalState = Record<string, never>, TViewModel extends JsonValue = JsonValue> {
  readonly autoRespond?: boolean;
  readonly initialState?: TCanonicalState;
  readonly reduce?: FakeWorkerReducer<TCanonicalState, TViewModel>;
}

export class FakeWorker<TCanonicalState = Record<string, never>, TViewModel extends JsonValue = JsonValue>
  implements WorkerBridgeTransport
{
  private readonly listeners = new Set<(message: unknown) => void>();
  private readonly requests: WorkerBridgeRequest[] = [];
  private readonly autoRespond: boolean;
  private readonly reduce: FakeWorkerReducer<TCanonicalState, TViewModel>;
  private state: TCanonicalState;
  private readonly responses = new Map<string, WorkerBridgeResponse>();
  private readonly nonConsumingSequences = new Set<number>();

  constructor(options: FakeWorkerOptions<TCanonicalState, TViewModel> = {}) {
    this.autoRespond = options.autoRespond ?? true;
    this.state = options.initialState ?? ({} as TCanonicalState);
    this.reduce = options.reduce ?? ((currentState, receivedCommand) => ({
      state: currentState,
      stateHash: `ack-${receivedCommand.commandId}`,
      viewModel: ({ acknowledgedCommand: receivedCommand.commandId } as unknown) as TViewModel,
    }));
  }

  postMessage(message: WorkerBridgeRequest): void {
    const parsed = parseWorkerBridgeRequest(message);
    if (parsed.ok === false) {
      this.deliverResponse(createErrorEnvelope({
        requestId: 'unknown',
        sequence: 1,
        error: { code: parsed.error.code, message: parsed.error.message },
      }));
      return;
    }
    const duplicateRequest = this.requests.find((candidate) => candidate.requestId === parsed.value.requestId || candidate.sequence === parsed.value.sequence);
    if (duplicateRequest !== undefined) {
      if (duplicateRequest.requestId !== parsed.value.requestId && this.nonConsumingSequences.has(parsed.value.sequence)) {
        this.requests.push(parsed.value);
        if (this.autoRespond) this.respond(parsed.value.requestId);
        return;
      }
      if (stableJson(duplicateRequest) === stableJson(parsed.value)) {
        if (this.responses.has(duplicateRequest.requestId)) this.deliverResponse(this.responses.get(duplicateRequest.requestId));
        return;
      }
      this.deliverResponse(createErrorEnvelope({
        requestId: parsed.value.requestId,
        sequence: parsed.value.sequence,
        error: {
          code: 'DUPLICATE_REQUEST',
          message: 'The worker already received this request identity.',
        },
      }));
      return;
    }
    this.requests.push(parsed.value);
    if (this.autoRespond) this.respond(parsed.value.requestId);
  }

  subscribe(listener: (message: unknown) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  receivedRequests(): readonly WorkerBridgeRequest[] {
    return this.requests.slice();
  }

  respond(requestId: string): void {
    const previousResponse = this.responses.get(requestId);
    if (previousResponse !== undefined) {
      this.deliverResponse(previousResponse);
      return;
    }
    const request = this.requests.find((candidate) => candidate.requestId === requestId);
    if (request === undefined) throw new Error(`Unknown request ${requestId}`);
    const result = this.reduce(this.state, request.command);
    this.state = result.state;
    const response = projectSnapshot({
      requestId: request.requestId,
      sequence: request.sequence,
      stateHash: result.stateHash,
      state: result.state,
      project: () => result.viewModel,
    });
    this.responses.set(request.requestId, response);
    this.deliverResponse(response);
  }

  deliverResponse(response: unknown): void {
    const parsed = parseWorkerBridgeResponse(response);
    const message = parsed.ok ? parsed.value : response;
    if (parsed.ok && parsed.value.kind === 'ErrorEnvelope' && parsed.value.error.details?.sequenceConsumed === false) this.nonConsumingSequences.add(parsed.value.sequence);
    for (const listener of this.listeners) listener(message);
  }
}

export { createErrorEnvelope, createViewModelEnvelope, parseWorkerBridgeRequest, parseWorkerBridgeResponse, projectSnapshot };
