# Worker bridge boundary

`packages/worker-bridge` is the platform-neutral protocol boundary between the canonical engine worker and UI consumers. Browser adapters may implement `WorkerBridgeTransport`; this package does not import `Worker`, `MessagePort`, DOM, React, storage, or network APIs.

## Contract

- Transport protocol version is the literal `WORKER_BRIDGE_PROTOCOL_VERSION` and is separate from `EngineCommand.schemaVersion`.
- Every request has a non-empty `requestId` and a positive safe-integer `sequence`. The client owns monotonic request and sequence allocation and validates commands before posting them.
- Every response repeats the request identity. A response is applied only when both `requestId` and `sequence` match the pending request and the sequence is the next expected response sequence.
- A later response delivered first is rejected with `OUT_OF_ORDER`; it cannot advance the expected sequence or apply its snapshot. A response for an unknown/settled request is reported as `DUPLICATE_RESPONSE`, `LATE_RESPONSE`, or `CORRELATION_MISMATCH` through `onProtocolError` and is never applied.
- Malformed or unsupported wire data is rejected with structured validation errors. A command rejected locally uses `INVALID_COMMAND` and never crosses the transport.

## Error and timeout semantics

`WorkerBridgeProtocolError` is the stable client-side error type. Its `code` identifies the boundary failure and optional `requestId`, `sequence`, `remoteCode`, and `details` preserve correlation and remote error context.

- `REMOTE_ERROR` rejects a correlated worker error and preserves the worker's error code/details.
- `TIMEOUT` rejects a request when `timeoutMs` is configured and the worker does not answer in time.
- A reply arriving after timeout is ignored and reported as `LATE_RESPONSE`.
- `close()` unsubscribes and rejects all still-pending requests. Timers are cleared on every settlement path.

Timeouts are opt-in to preserve the original API behavior. Protocol diagnostics are also opt-in through `WorkerBridgeClient`'s `onProtocolError` callback.

## Projection-only snapshots

Canonical state belongs to the worker/fake worker and is never returned by the client. `projectSnapshot` accepts worker-owned state and an explicit projection function, then creates a `ViewModelEnvelope` containing only `requestId`, `sequence`, `stateHash`, and `viewModel`. Client results expose only the same snapshot fields; they do not expose `state`, reducer internals, or worker secrets.

View models and error details are recursively validated as JSON-safe values: finite numbers, strings, booleans, `null`, arrays, and plain objects. Cycles, class instances, functions, `undefined`, and other runtime-only values are rejected at the wire boundary.

## Fake worker

`FakeWorker` implements the same `WorkerBridgeTransport` port. It supports `autoRespond: false`, `receivedRequests()`, `respond(requestId)`, and `deliverResponse(response)` so tests can control delivery order and inject replies. It keeps reducer state private, caches each generated response by request identity, and replays that response on duplicate `respond()` calls without reducing the command twice. The fake is a deterministic test adapter, not a browser or production worker implementation.

## Regression coverage

`packages/worker-bridge/test/worker-bridge.test.ts` covers:

- versioned request/view-model/error envelopes and malformed/unsupported values;
- out-of-order responses and request correlation mismatches;
- local invalid-command rejection before transport;
- duplicate and late replies;
- timeout rejection and timer cleanup path;
- preservation of remote error code/details;
- request/sequence transport evidence;
- snapshot-only projection with canonical fields/secrets absent.
