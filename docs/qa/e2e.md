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

# Provide a trusted device command when an emulator/device and app flow exist.
# It must print KORYTO_DEVICE_DEVICE=..., KORYTO_DEVICE_FOREGROUND=..., and
# KORYTO_DEVICE_FLOW=... evidence from the real device/foreground flow.
KORYTO_E2E_DEVICE_COMMAND='your-real-device-command' node --experimental-strip-types tests/e2e/run.mjs

# Select the Playwright browser type used by the browser adapter.
KORYTO_E2E_BROWSER=firefox node --experimental-strip-types tests/e2e/run.mjs

# Use an explicitly isolated Playwright module/browser without editing the
# project manifest or lockfile. The browser executable must be a real binary.
KORYTO_E2E_PLAYWRIGHT_MODULE=/absolute/path/to/node_modules/playwright/index.mjs \
KORYTO_E2E_BROWSER_EXECUTABLE_PATH=/absolute/path/to/firefox \
node --experimental-strip-types tests/e2e/run.mjs
```

The harness discovers package scripts from the current `package.json` files before invoking them. It does not invent a package command, edit a manifest, install a runner, start a device, or use the reference project. When a browser runner is available, it runs the declared `apps/game:build` immediately before the browser adapter and passes a trusted source-linked marker containing the current `HEAD` and binary diff hash for the five-file candidate; the browser adapter recomputes that identity and reports dist provenance OPEN when the marker is absent or mismatched. A direct browser-adapter invocation therefore cannot turn an arbitrary nonempty environment value into provenance evidence. The build may refresh ignored `apps/game/dist/**`; that generated change is not silently treated as a repository no-write.

## What is exercised

The harness runs the declared commands currently relevant to this boundary:

- `apps/game`: `test`, plus `build` immediately before browser execution (the build is required to establish current-candidate dist provenance)
- deterministic contracts: `packages/shared`, `packages/rng`, `packages/scheduler`, `packages/replay`, `packages/engine-core`, `packages/worker-bridge`
- persistence and save/load: `packages/persistence`, `packages/save-io`
- PWA update/offline policy: `packages/pwa`
- `tests/e2e/probe.mjs`: direct current-tree probe for game shell, deterministic replay/RNG/scheduler/engine behavior, save codec tamper rejection, persistence newest-valid-load behavior, and PWA update/cache policy

The current shell is also checked in a real browser when a Playwright-compatible runner is available. The browser adapter validates the mounted shell, heading, status label, primary button, click path, browser console, manifest, active service worker, shell Cache Storage entries, and offline reload. No service-worker or offline result is inferred from a package-only test.

## Visual fixture contract

`tests/e2e/fixtures/visual.json` declares the route, viewport, expected output path, and exact PNG dimensions for each screenshot. Fixture paths must be unique after normalization and after canonical artifact-root resolution; viewport dimensions must be positive integers and match the output dimensions. A screenshot is evidence only when all of the following hold:

1. every expected output is removed before capture;
2. every expected output exists after capture and is non-empty;
3. every output passes bounded structural PNG integrity validation (signature, chunk order, CRC, IHDR/IDAT/IEND); this is artifact integrity, not pixel-diff visual-regression evidence;
4. every output has the exact fixture dimensions; and
5. every output is fresh relative to the pre-capture artifact snapshot.

A browser runner failure, missing artifact, stale artifact, invalid PNG, or dimension mismatch is never downgraded to a visual pass. Screenshot outputs live under `tests/e2e/artifacts/` and are not required for a run in which the browser runner is unavailable. Existing artifacts are preserved as evidence, but are not trusted as fresh evidence; a visual run rejects any filename outside the fixture's expected set.

## PASS / PARTIAL / OPEN / FAIL boundaries

- **PASS** — the declared command or probe actually ran and exited `0`, or the fixture/artifact contract was verified with fresh evidence.
- **PARTIAL** — some static/package evidence exists but a required runtime surface is not covered. The harness treats unresolved `PARTIAL` as non-final.
- **OPEN** — a required capability is unavailable: no browser automation runner, no device/emulator command/device, no service-worker runtime registration, or direct browser execution lacks a trusted fresh-build marker. OPEN is printed explicitly and is never silently skipped. A nonzero exit from any declared package/contract/device command, including `adb devices`, is FAIL; a successful `adb devices` invocation with no connected device remains OPEN. A custom device command with exit `0` is only command-execution evidence, never full device acceptance.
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
| `KORYTO_E2E_PLAYWRIGHT_MODULE=... KORYTO_E2E_BROWSER_EXECUTABLE_PATH=... node --experimental-strip-types tests/e2e/run.mjs --visual` | historical | Superseded isolated-Firefox/browser evidence; it is not current-tree evidence. |
| `node --experimental-strip-types tests/e2e/browser-runner.mjs` | `2` | OPEN without the explicit external module; no silent dependency installation. |

The earlier isolated-Firefox/browser report is historical and superseded. Current post-correction browser evidence is **OPEN** because the Playwright/browser backend is unavailable in this worktree; no current browser, screenshot, PWA, offline, or pixel-diff acceptance is claimed. The explicit `KORYTO_E2E_PLAYWRIGHT_MODULE` and `KORYTO_E2E_BROWSER_EXECUTABLE_PATH` overrides above are trusted-environment inputs only and must point to real isolated dependencies/binaries; they do not install or fabricate evidence. The earlier `engine-core` `vitest: not found` result is stale, but package-only PASS remains separate from browser acceptance.
