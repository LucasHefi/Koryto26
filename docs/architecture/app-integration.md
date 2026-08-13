# Application integration boundary

## Purpose

`packages/app-integration` is the typed application boundary between a UI and the
worker-owned simulation. It composes the first vertical slice without making the
UI an owner of canonical engine state:

```text
UI action
  -> AppAction
  -> EngineCommand (JSON/structured-clone safe)
  -> WorkerBridgeClient / WorkerBridgeTransport
  -> engine-core + scheduler in the worker
  -> ViewModelEnvelope (projection only)
  -> ApplicationState + ApplicationViewModel
```

The package is intentionally framework-free and has no DOM, React, IndexedDB,
Cache API, or browser Worker dependency. A browser worker adapter can implement
`WorkerBridgeTransport`; tests and headless consumers can use the supplied
`createEngineWorkerTransport`.

## Ports and ownership

- `ApplicationCommandPort.dispatchAction` accepts only a closed `AppAction` union.
  It validates action payloads before sending anything to the bridge.
- `ApplicationViewModelPort` exposes immutable application lifecycle state and
  projected UI data. The view model contains date, elapsed day index, calendar
  fields, paused status, and treasury only.
- `WorkerBridgeTransport` is the worker-safe command/event port from
  `packages/worker-bridge`. Command envelopes contain JSON-safe payloads,
  correlation IDs, and explicit sequence numbers.
- `createEngineWorkerTransport` is the first vertical-slice composition: it
  invokes `engine-core` and returns `ViewModelEnvelope` responses. The canonical
  state (`seed`, schema metadata, and the rest of the engine state) remains on
  the worker side and is never returned by the application adapter.
- `composeVerticalSlice` records the surrounding scheduler, historical-data,
  persistence/save-io, and PWA dependencies as ports. Those dependencies are
  supplied by their own adapters and are not imported into UI code.

Historical data must enter through a validated `ScenarioDataPort`; saves must be
validated by the save-io/persistence implementation before replacement; PWA
updates must wait for the save confirmation port. These rules keep the adapter
independent from browser storage and update lifecycle details.

## State machine and sequencing

The application state machine is explicit:

- `idle`: no command has been dispatched.
- `dispatching`: a command has been validated and sent; the UI may show pending
  state, but it still has no canonical state.
- `ready`: a correlated, in-order projected snapshot was accepted.
- `error`: validation, bridge/protocol, remote, or lifecycle failure. Error
  states include the last projection where one exists and never contain the
  canonical engine object.

Every action gets a deterministic application command ID. The bridge supplies
transport request IDs and enforces response correlation and sequence ordering.
The adapter serializes application-side sequencing through the bridge's
`expectedSequence`; a command rejected by local validation never reaches the
worker.

## UI boundary and non-leakage rule

Consumers should render from `ApplicationState` and its `viewModel` only. They
must not import engine-core state types or inspect transport messages. The
projection is copied and frozen before publication. `stateHash` is an opaque
identity for diagnostics/replay correlation, not a substitute for canonical
state. No callbacks, class instances, DOM objects, or platform objects cross
the worker port.

## Verification

`test/app-integration.test.ts` covers:

1. action-to-command mapping and payloads;
2. deterministic command/transport sequencing for concurrent actions;
3. projection and ready-state transitions;
4. invalid-command rejection before transport delivery;
5. the absence of canonical-state fields from UI state and view models.

The package can be checked with:

```sh
node --experimental-strip-types --test packages/app-integration/test/app-integration.test.ts
corepack pnpm --filter @koryto26/app-integration test
corepack pnpm --filter @koryto26/app-integration typecheck
```
