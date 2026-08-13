# Replay package

`@koryto26/replay` defines the deterministic replay boundary for headless engine tests and golden fixtures.

- `canonicalStringify` normalizes JSON object keys lexically at every depth while preserving array order.
- `hashState` computes a `sha256:<64 lowercase hex>` digest from canonical JSON.
- `createWebCryptoHashAdapter` and `createNodeCryptoHashAdapter` are injected adapters; the package does not import a platform crypto module.
- `replayCommandLog` applies a command log from an initial state and verifies optional checkpoints and final hash.
- `ReplayMismatchError` includes the checkpoint/final-state location and expected/actual hashes.

A checkpoint with `afterCommand: 0` describes the initial state. `afterCommand: N` describes the state after the first `N` commands.
