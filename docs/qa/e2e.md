# Koryto26 E2E, visual, save/load, and offline QA

This is the executable QA boundary for the current greenfield tree. The harness is intentionally kept outside application manifests and source packages: it owns only `tests/e2e/**` and this document.

## Exact commands

Run from the repository root:

```bash
node --experimental-strip-types tests/e2e/run.mjs
```

The file has a shebang and may also be invoked directly after preserving its executable bit:

```bash
./tests/e2e/run.mjs
```

Optional flags:

```bash
# Run browser smoke but do not request screenshot artifacts.
node --experimental-strip-types tests/e2e/run.mjs --no-visual

# Provide an explicit device command when an emulator/device and app flow exist.
KORYTO_E2E_DEVICE_COMMAND='your-real-device-command' node --experimental-strip-types tests/e2e/run.mjs

# Select the Playwright browser type used by the browser adapter.
KORYTO_E2E_BROWSER=firefox node --experimental-strip-types tests/e2e/run.mjs

# Use an explicitly isolated Playwright module/browser without editing the
# project manifest or lockfile. The browser executable must be a real binary.
KORYTO_E2E_PLAYWRIGHT_MODULE=/absolute/path/to/node_modules/playwright/index.mjs \
KORYTO_E2E_BROWSER_EXECUTABLE_PATH=/absolute/path/to/firefox \
node --experimental-strip-types tests/e2e/run.mjs
```

The harness discovers package scripts from the current `package.json` files before invoking them. It does not invent a package command, edit a manifest, install a runner, start a device, or use the reference project.

## What is exercised

The harness runs the declared commands currently relevant to this boundary:

- `apps/game`: `test` (the declared `build` script is discoverable but is not run by this harness because the task boundary forbids modifying generated `apps/game/dist/**`)
- deterministic contracts: `packages/shared`, `packages/rng`, `packages/scheduler`, `packages/replay`, `packages/engine-core`, `packages/worker-bridge`
- persistence and save/load: `packages/persistence`, `packages/save-io`
- PWA update/offline policy: `packages/pwa`
- `tests/e2e/probe.mjs`: direct current-tree probe for game shell, deterministic replay/RNG/scheduler/engine behavior, save codec tamper rejection, persistence newest-valid-load behavior, and PWA update/cache policy

The current shell is also checked in a real browser when a Playwright-compatible runner is available. The browser adapter validates the mounted shell, heading, status label, primary button, click path, browser console, manifest, active service worker, shell Cache Storage entries, and offline reload. No service-worker or offline result is inferred from a package-only test.

## Visual fixture contract

`tests/e2e/fixtures/visual.json` declares the route, viewport, expected output path, and exact PNG dimensions for each screenshot. A screenshot is evidence only when all of the following hold:

1. every expected output is removed before capture;
2. every expected output exists after capture and is non-empty;
3. every output is a decodable PNG;
4. every output has the exact fixture dimensions; and
5. every output is fresh relative to the pre-capture artifact snapshot.

A browser runner failure, missing artifact, stale artifact, invalid PNG, or dimension mismatch is never downgraded to a visual pass. Screenshot outputs live under `tests/e2e/artifacts/` and are not required for a run in which the browser runner is unavailable. Existing artifacts are not trusted as evidence.

## PASS / PARTIAL / OPEN / FAIL boundaries

- **PASS** — the declared command or probe actually ran and exited `0`, or the fixture/artifact contract was verified with fresh evidence.
- **PARTIAL** — some static/package evidence exists but a required runtime surface is not covered. The harness treats unresolved `PARTIAL` as non-final.
- **OPEN** — a required capability or declared command is unavailable: no browser automation runner, no device/emulator command/device, no service-worker runtime registration, or a package command is absent. OPEN is printed explicitly and is never silently skipped.
- **FAIL** — an available declared command, probe, browser run, or artifact contract ran and failed. A missing dependency behind a declared command is a FAIL of that command, not a PASS.

Process exit codes are deterministic:

| Exit | Meaning |
| ---: | --- |
| `0` | all recorded gates are PASS |
| `1` | at least one executable gate is FAIL |
| `2` | no executable gate failed, but at least one gate is OPEN or PARTIAL |
| `124` | an individual timed-out child is recorded as a failed command; the harness overall exits `1` |

If both FAIL and OPEN exist, FAIL wins and the harness exits `1`. This is fail-closed: an exit `0` never means “browser/device tests were skipped.”

## Current-tree evidence boundary

Package contracts can be verified without a browser because they are framework-free. A package PASS does **not** prove React rendering, Cache Storage, service-worker install/activate/update messaging, IndexedDB, Android, or physical-device behavior. Browser, PWA runtime, visual, and device claims remain separate gates.

The current `apps/game` entry links `./manifest.webmanifest` and registers `./sw.js` with a relative scope. A browser-capable run now has a real PWA runtime gate: manifest fetch, active registration, `koryto26-app-shell-v1` Cache Storage, and offline reload are asserted. The app also has an accessible waiting-worker banner plus save-envelope read-back/controller tests; a browser run with a real second worker is still OPEN, as are Android/device acceptance.

No visual baseline is fabricated. The fixture defines the required fresh artifacts; no pre-existing screenshot is accepted as a baseline. A later visual run must preserve the exact fixture dimensions and add an explicit comparison policy if pixel-diff regression is required.

## Fresh current-tree run

The following evidence was rerun after the current PWA adapter and E2E harness batch:

| Command | Exit | Result |
| --- | ---: | --- |
| `node --check tests/e2e/run.mjs` plus all E2E `.mjs` syntax checks | `0` | Harness syntax PASS. |
| `node --experimental-strip-types tests/e2e/probe.mjs` | `0` | `PROBE_PASS 9`; all nine framework-free contracts PASS. |
| `node --experimental-strip-types tests/e2e/run.mjs --no-visual` | `2` | Historical pre-PWA-adapter run: `PASS=13`, `OPEN=2`, `FAIL=0`; retained for comparison, not current-tree evidence. |
| `KORYTO_E2E_PLAYWRIGHT_MODULE=... KORYTO_E2E_BROWSER_EXECUTABLE_PATH=... node --experimental-strip-types tests/e2e/run.mjs --visual` | `2` | `PASS=15`, `OPEN=1`, `FAIL=0`; isolated Firefox proves shell, fresh visual artifacts, manifest, active service worker, shell cache and offline reload. Only device flow remains OPEN. |
| `node --experimental-strip-types tests/e2e/browser-runner.mjs` | `2` | OPEN without the explicit external module; no silent dependency installation. |

The earlier `engine-core` `vitest: not found` result is stale. A fresh `node_modules/.bin/vitest run` and the current E2E harness both report the six `engine-core` tests as PASS. With the isolated Playwright module/browser override, the browser shell, visual fixture, manifest, service-worker, shell-cache and offline-reload gates pass; the remaining E2E exit `2` is due only to the explicit device OPEN boundary, not a product test failure.
