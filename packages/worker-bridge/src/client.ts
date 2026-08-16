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
  readonly timeoutHandle: unknown | undefined;
  readonly startedAt: number | undefined;
};

type SettledRequest = {
  readonly requestId: string;
  readonly sequence: number;
  readonly status: 'resolved' | 'rejected' | 'timed-out';
};

export class WorkerBridgeClient<TViewModel extends JsonValue = JsonValue> {
  private nextRequestNumber = 1;
  private nextSequence = 1;
  private expectedResponseSequence = 1;
  private readonly pending = new Map<string, Pending<TViewModel>>();
  private readonly settled = new Map<string, SettledRequest>();
  private readonly unsubscribe: () => void;
  private readonly timeoutMs: number | undefined;
  private readonly onProtocolError: ((error: WorkerBridgeProtocolError) => void) | undefined;
  private readonly onTiming: WorkerBridgeClientOptions['onTiming'];
  private readonly now: (() => number) | undefined;
  private failedClosed = false;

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
    const requestId = `request-${this.nextRequestNumber}`;
    this.nextRequestNumber += 1;
    const sequence = this.nextSequence;
    this.nextSequence += 1;
    const request: WorkerBridgeRequest = {
      protocolVersion: 1,
      kind: 'EngineCommandRequest',
      requestId,
      sequence,
      command: parsedCommand.value,
    };

    return new Promise<SnapshotResponse<TViewModel>>((resolve, reject) => {
      const timeoutHandle = this.timeoutMs === undefined
        ? undefined
        : setTimeout(() => this.timeout(requestId, sequence), this.timeoutMs);
      this.pending.set(requestId, { requestId, sequence, resolve, reject, timeoutHandle, startedAt: this.now?.() });
      this.transport.postMessage(request);
    });
  }

  close(): void {
    this.unsubscribe();
    this.transport.close?.();
    for (const pending of this.pending.values()) {
      this.clearPendingTimer(pending);
      pending.reject(new WorkerBridgeProtocolError('INVALID_MESSAGE', 'Worker bridge client was closed.'));
    }
    this.pending.clear();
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
    if (pending === undefined && sequencePending !== undefined) {
      this.rejectPending(sequencePending, 'CORRELATION_MISMATCH', 'Response did not correlate to its request.');
      return;
    }
    if (pending === undefined) {
      const settled = this.settled.get(response.requestId);
      if (settled?.sequence === response.sequence) {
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
    this.settled.set(response.requestId, { requestId: response.requestId, sequence: response.sequence, status: 'rejected' });
    this.expectedResponseSequence += 1;
    if (this.onTiming !== undefined && pending.startedAt !== undefined && this.now !== undefined) {
      this.onTiming({ requestId: response.requestId, sequence: response.sequence, responseMs: Math.max(0, this.now() - pending.startedAt) });
    }
    if (response.kind === 'ErrorEnvelope') {
      pending.reject(new WorkerBridgeProtocolError(
        'REMOTE_ERROR',
        response.error.message,
        {
          requestId: response.requestId,
          sequence: response.sequence,
          remoteCode: response.error.code,
          ...(response.error.details === undefined ? {} : { details: response.error.details }),
        },
      ));
      return;
    }
    this.settled.set(response.requestId, { requestId: response.requestId, sequence: response.sequence, status: 'resolved' });
    pending.resolve({
      requestId: response.requestId,
      sequence: response.sequence,
      stateHash: response.stateHash,
      viewModel: response.viewModel,
      ...(response.projection === undefined ? {} : { projection: response.projection }),
    });
  }

  private timeout(requestId: string, sequence: number): void {
    const pending = this.pending.get(requestId);
    if (pending === undefined) return;
    this.pending.delete(requestId);
    this.settled.set(requestId, { requestId, sequence, status: 'timed-out' });
    pending.reject(new WorkerBridgeProtocolError('TIMEOUT', `Request ${requestId} timed out.`, { requestId, sequence }));
  }

  private rejectPending(pending: Pending<TViewModel>, code: WorkerBridgeErrorCode, message: string): void {
    this.clearPendingTimer(pending);
    this.pending.delete(pending.requestId);
    this.settled.set(pending.requestId, { requestId: pending.requestId, sequence: pending.sequence, status: 'rejected' });
    const error = new WorkerBridgeProtocolError(code, message, {
      requestId: pending.requestId,
      sequence: pending.sequence,
    });
    this.reportProtocolError(error);
    pending.reject(error);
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
      this.settled.set(pending.requestId, { requestId: pending.requestId, sequence: pending.sequence, status: 'rejected' });
      pending.reject(new WorkerBridgeProtocolError(code, message));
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
    const duplicateRequest = this.requests.find((candidate) => (
      candidate.requestId === parsed.value.requestId || candidate.sequence === parsed.value.sequence
    ));
    if (duplicateRequest !== undefined) {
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
    for (const listener of this.listeners) listener(message);
  }
}

export { createErrorEnvelope, createViewModelEnvelope, parseWorkerBridgeRequest, parseWorkerBridgeResponse, projectSnapshot };
