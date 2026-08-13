# Characterization status

This suite is intentionally fail-closed: every requested contract is imported directly and asserted with ordinary tests. There are no conditional imports or skipped tests. A missing package, export, or contract fails collection or the relevant test.

## Latest execution

Command: `node --experimental-strip-types --test tests/characterization/*.test.ts`

Result: **PASS — 23 tests, 23 passed, 0 failed, 0 skipped, exit code 0**.

| Area | Current characterization | Boundary |
|---|---|---|
| Deterministic seed/RNG | COVERED | `packages/rng/src/index.ts` direct runtime contract |
| Engine snapshot | COVERED | `packages/engine-core/src/index.ts` direct runtime contract |
| Scheduler cadence | COVERED | `packages/scheduler/src/index.ts` direct runtime contract |
| Shared unit validation | COVERED | Existing `packages/shared/dist/index.js` runtime artifact |
| Scenario/rule pack validation | COVERED | `packages/historical-data/src/index.ts` direct runtime contract |
| Save roundtrip | COVERED | `packages/save-io` codec plus `packages/persistence` envelope/repository/autosave |
| PWA update state | COVERED | Pure update/cache contract in `packages/pwa`; no browser adapter is asserted |

## OPEN / PARTIAL boundaries

- **PARTIAL — workspace integration:** `pnpm-workspace.yaml` includes `apps/*`, `packages/*`, and `tests/*`, and the suite is present in the workspace graph as a test-only manifest. Its manifest intentionally has no `name` or scripts, so the suite is still run explicitly rather than through a named package script.
- **PARTIAL — shared runtime freshness:** shared unit tests execute the checked-in `packages/shared/dist/index.js` artifact because the source package uses `.js` internal imports and this task cannot modify or rebuild source packages. A missing/stale dist artifact fails the suite rather than being skipped.
- **OPEN — browser/service-worker integration:** PWA characterization covers the framework-free state and cache contracts only. Registration, `CacheStorage`, worker messaging, install/activate events, and real browser update UX remain outside this suite.
- **OPEN — live engine/RNG integration:** engine snapshot and RNG contracts are characterized independently; no application-level wiring between the two is present in the current greenfield base to characterize.
