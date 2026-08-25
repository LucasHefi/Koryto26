# Engine-core contract after local lineage integration

## Canonical tree

The `packages/engine-core` tree follows the later synthetic-loop/fiscal contract integrated from K26-022/K26-025/K26-026/K26-027/K26-028/K26-031:

- legacy deterministic commands: `advance`, `adjust-treasury`, `set-paused`, and `record-fiscal-period`;
- synthetic gameplay commands: the `synthetic-*` discriminated command surface;
- immutable canonical snapshots and projection-only view models;
- ordered `events` metadata and explicit validation/rejection results.

`WorkerBackedRuntime.openAgenda()` is a compatibility facade and intentionally maps to the trusted `advance-requested` application action. It does not dispatch an `open-agenda` engine command.

## Superseded lineage

The older K26-002/K26-003/K26-004 tests exercised a different political/media engine contract (`open-agenda`, `open-negotiation`, `mediaElection`, `eventSequence`, and the older phase-shaped view model). Those tests were removed from the final tree because they cannot typecheck or execute against the canonical later engine without introducing a second authoritative state model.

Their implementation commits remain in Git history and were merged as history; their incompatible test fixtures are not presented as active coverage. The current `engine-core.test.ts` retains the canonical synthetic negotiation, legislation, media, election, hostile-input, replay, fiscal, and deterministic-state coverage.

## Review status

This is a local integration decision under the user-authorized 2026-08-25 QA/Pi waiver. The code gates are still required and the result must not be described as a production or review approval until fresh QA/Pi and target-runtime evidence exist.
