# Koryto26 — current-state evidence

**Fresh evidence timestamp:** 2026-08-13T19:21:12+02:00
**Repository:** `/home/jolanda/Projekty/Koryto26`
**Branch:** `main`
**Baseline commit:** `ed5362c7353933517aa489efb8fd44a639167a12`
**Worktree:** dirty with product runtime/persistence changes; no commit/push performed.

This report supersedes stale point-in-time claims in older audit notes. Historical entries remain preserved as provenance; this file is the current evidence boundary.

## Local toolchain and source inventory

- Node: `v22.23.1`, Linux x64.
- Package manager: `corepack pnpm 9.15.9`; standalone `pnpm` is not available in PATH.
- Workspace inventory: 39 package manifests, 39 package entrypoints, 37 package test files.
- No secrets, credentials, or agent files are part of the product change scope.

## Fresh quality gates

- `./tools/ci/check-quality.mjs` — `QUALITY_GATES_PASS`.
  - Forbidden API scan: 172 authoritative source files.
  - Schema/fixture validation: 97 JSON documents and 1 replay fixture.
- `corepack pnpm run test` — PASS; game suite **17/17**.
- `corepack pnpm run typecheck` — PASS.
- `corepack pnpm run build` — PASS; Vite emitted JS `387813 B` / gzip `122.90 kB`.
- Recursive workspace typecheck/test/build — PASS.
- `node --experimental-strip-types --test tests/characterization/*.test.ts` — **23/23 PASS**.
- `node --test apps/game/src/ui-audit/audit.test.mjs` — **3/3 PASS**.
- `git diff --check` — PASS.

## Fresh baseline

Command: `node tools/baseline/baseline.mjs --root . --package apps/game --iterations 10000`

- Build: PASS, 1.77 s, max RSS 247436 KiB.
- Test: PASS, 0.44 s, max RSS 98580 KiB.
- Dist: 7 files, 405773 bytes total; assets 402293 bytes; JS 387813 bytes.
- Benchmark: 10000 ticks, 54.947 ms, 181991.901 ticks/s.
- Deterministic: `true`; final hash `fnv1a64:c8f234e27c27b46c`.
- Heap delta: 14600 bytes; benchmark RSS after: 72019968 bytes.

This is a local measurement, not a production performance or regression-threshold claim.

## Fresh runtime evidence

Tracked Vite process: `http://127.0.0.1:5173/`.

- HTTP `GET /`, `/manifest.webmanifest`, and `/sw.js`: **200**.
- Browser shell rendered the Czech Briefing and `SAVE / INDEXEDDB` controls.
- `Otevřít agendu` changed Briefing → Agenda; worker became ready; save status changed from `0 akcí` to `1 akcí`.
- Browser reload preserved Agenda and `1 akcí` through IndexedDB read-back.
- Browser console capture: 0 console messages and 0 JavaScript errors.
- Static UI audit: **3/3 PASS**.

## Implemented local slices

- Deterministic engine/RNG/scheduler/replay foundations.
- Typed shared contracts, worker/application boundary, and vertical slice.
- SaveEnvelope persistence with Dexie adapter and newest-valid loading.
- `packages/save-io` checksum-safe encoding, decoding, migration, and backup boundary.
- Game save/load/export/import UI and PWA save-backed update controller.
- Scenario/RulePack/provenance schema and temporal validation contracts.
- Domain contract slices for actors, coalition, legislation, parliament/elections, campaign, economy, budget, central bank, integrity/cases, crises, foreign policy, LLM boundary, regions/services, media, and modding DSL. These are package-level contracts/slices, not proof of complete historical game integration.

## Release and external boundaries

Command: `python3 tools/release-audit/audit.py --root . --json` — process exit 0, report status **BLOCKED**.

- Apache local/subpath contract: PASS; external Apache deployment not tested.
- PWA policy/manifest/service-worker presence: PASS; target installability and production waiting-worker rehearsal are separate gates.
- Android native project/APK/AAB: **BLOCKED**; native project and artifacts absent.
- Dist provenance: **OPEN**; no source-revision/build-input manifest for the generated dist.
- Production signing: **OPEN**.
- Updater/feed: **OPEN**.
- Rollback/recovery: **OPEN**.
- CI release artifact coverage: **PARTIAL**.
- `production_ready`: `false`.

## Remaining honest backlog

- Historical data delivery: ETL/raw archive, licensed provenance, first historical ScenarioPack, exact election fixture, full period coverage, and all-period RulePacks.
- Dedicated browser `new Worker()`/`MessagePort` runtime and native transport parity.
- Android/Capacitor native project, APK/AAB, signing, update/rollback, and physical-device acceptance.
- Complete domain wiring into the game engine/UI, calibration, historical media, owner/product review, legal/privacy/licensing review, expert balancing, and future iOS/cloud scope.

No task is marked `Done` solely from package presence or a green local build when one of these required gates remains open.
