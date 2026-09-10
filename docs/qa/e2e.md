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

# Built-in debug APK flow. It installs the current APK, drives the real WebView
# through its debug protocol, checks Worker-backed agenda and cold save restore.
KORYTO_E2E_DEVICE_COMMAND='node tests/e2e/android-runner.mjs' \
node --experimental-strip-types tests/e2e/run.mjs

# A fresh emulator-only run may explicitly clear only com.koryto26.game data.
# Physical-device reset is refused unless separately opted in.
KORYTO_E2E_DEVICE_COMMAND='node tests/e2e/android-runner.mjs --fresh' \
node --experimental-strip-types tests/e2e/run.mjs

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
- `tests/e2e/android-runner.mjs`: optional declared debug-APK install/foreground/WebView Worker action/cold save-restoration flow; it never starts a device and only resets app data with `--fresh`

The current shell is also checked in a real browser when a Playwright-compatible runner is available. The browser adapter validates the mounted shell, heading, status label, primary button, click path, browser console, manifest, active service worker, shell Cache Storage entries, offline reload, and a real second-worker update. The update rehearsal changes the served worker bytes, proves the new worker remains waiting, confirms that the save revision commits before activation, and reloads the preserved game state under the new controller. No service-worker, update, or offline result is inferred from a package-only test.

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
- **OPEN** — a required capability is unavailable: no browser automation runner, no device/emulator command/device, no built debug APK, no service-worker runtime registration, or direct browser execution lacks a trusted fresh-build marker. OPEN is printed explicitly and is never silently skipped. An unavailable/forbidden `adb` executable (`ENOENT`, `EACCES`, `EPERM`) is a capability OPEN; a successfully started `adb devices` command that returns nonzero is FAIL, while a successful no-device result is OPEN. A custom device command with exit `0` is only command-execution evidence, never full device acceptance. The built-in Android runner additionally proves foreground package, a real WebView Worker transition and cold save restoration, but still does not substitute for physical-device/release acceptance.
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

The current `apps/game` entry links `./manifest.webmanifest` and registers `./sw.js` with a relative scope. A browser-capable run now has a real PWA runtime gate: manifest fetch, active registration, `koryto26-app-shell-v1` Cache Storage, offline reload, waiting-worker detection, save commit before activation, controller change and post-update state reload are asserted. Android physical-device and production updater/feed acceptance remain separate.

No visual baseline is fabricated. The fixture defines the required fresh artifacts; no pre-existing screenshot is accepted as a baseline. A later visual run must preserve the exact fixture dimensions and add an explicit comparison policy if pixel-diff regression is required.

## Fresh current-tree run

The following evidence was rerun on 2026-08-27 after the current Worker/save/PWA/Android/UI correction batch:

| Command | Exit | Result |
| --- | ---: | --- |
| `node --check tests/e2e/run.mjs` plus all E2E `.mjs` syntax checks | `0` | Harness syntax PASS. |
| `node --experimental-strip-types tests/e2e/probe.mjs` | `0` | `PROBE_PASS 9`; all nine framework-free contracts PASS. |
| `node --experimental-strip-types tests/e2e/run.mjs --no-visual` | `2` | Capability-baseline without overrides: `PASS=13`, `OPEN=2`, `FAIL=0`; browser and ADB are truthfully OPEN when their explicit trusted runtimes are not supplied. |
| `./tools/ci/check-quality.mjs` | `0` | All authoritative package typecheck/test/build and policy gates PASS. |
| In-app browser source runtime at 320/375/768/1440 px | manual | The real action chain reached agenda, coalition, legislation, implementation, media, election and result at every width, then reset to a zero-action briefing. No horizontal overflow, visible sub-44px button, runtime alert, or mobile drawer isolation/focus-return failure was observed. |
| Current Android debug APK/AAB build plus Android unit test | `0` | Capacitor sync, `assembleDebug`, `bundleDebug`, and `testDebugUnitTest` PASS with JDK 21 and SDK 35. The AAB is debug-only and `jarsigner` reports it unsigned; this is not production signing evidence. |
| Trusted Playwright/Firefox overrides plus `KORYTO_E2E_DEVICE_COMMAND='node tests/e2e/android-runner.mjs --fresh' node tests/e2e/run.mjs` | `0` | Current exact tree: `PASS=18`, `OPEN=0`, `FAIL=0`; browser flow, save/export/import/invalid rejection, console/page/network diagnostics, typed sequence/hash changes, focus containment/contrast, reduced motion, touch targets, frame budgets, PWA cache/offline reload, four fresh PNGs and emulator cold-save restoration PASS. APK SHA-256 `44bed2a70d543bf6552e3d245239bdbfca26eb8c4bff1672be50fff1c3966e01`. The follow-up browser-only run additionally proved a real waiting-worker save-before-activation and post-update reload while leaving only the intentionally absent device command OPEN. |
| `KORYTO_E2E_PLAYWRIGHT_MODULE=... KORYTO_E2E_BROWSER_EXECUTABLE_PATH=... node --experimental-strip-types tests/e2e/run.mjs` | `2` | Browser and four fresh canonical PNG gates PASS; only the intentionally absent device command remains OPEN in this browser-only variant (`PASS=16`, `OPEN=1`, `FAIL=0`). |
| `node --experimental-strip-types tests/e2e/browser-runner.mjs` | `2` | OPEN without the explicit external module; no silent dependency installation. |

The repository runner used the locally bundled Codex runtime's Playwright module and isolated Firefox executable through the existing explicit override boundary; no manifest/lockfile edit or dependency download was required. Fresh structurally validated `320/375/768/1440` PNGs now exist under `tests/e2e/artifacts/` and were visually inspected after capture. The in-app browser run remains complementary evidence. Formal external screen-reader operation, a physical Android device and production release controls are still separate from this local `PASS=18` result. The earlier `engine-core` `vitest: not found` result is stale, but package-only PASS remains separate from browser acceptance.

## Projection-driven campaign browser runner

The new default fictional campaign has a separate browser runner; the legacy
`browser-runner.mjs` remains available for its original synthetic-loop contract.
The main `tests/e2e/run.mjs` harness runs `campaign-runner.mjs` by default.
Build the current application immediately before running the campaign check:

```bash
node tools/release/web-artifact.mjs build
KORYTO_E2E_PLAYWRIGHT_MODULE=/absolute/path/to/node_modules/playwright/index.mjs \
KORYTO_E2E_BROWSER=firefox \
KORYTO_E2E_BROWSER_EXECUTABLE_PATH=/absolute/path/to/firefox \
node --experimental-strip-types tests/e2e/campaign-runner.mjs --visual
```

The overrides are optional when an existing `playwright` module and its browser
are already available. The runner does not install dependencies or rebuild the
application itself. It verifies the current build with the read-only
`tools/release/web-artifact.mjs verify` command before launching the browser.
It serves only `apps/game/dist` on an ephemeral loopback
port, rejects path traversal and files escaping that directory, and uses fresh
browser contexts without touching a personal browser profile.

The intended executable checks cover two complete four-round strategies, exact
intent/choice payloads in exported saves, projection checkpoints verified against
engine replay, import and rejection preservation, reload during play, live
financial metrics, election output, restart, and a service-worker-controlled
offline reload. A separate PWA regression installs a real replacement worker,
then deliberately delays delivery of its native `controllerchange` event to
application listeners. It checks that navigation to Agenda cannot enqueue a
command or change the persisted briefing during activation, and that the same
action succeeds after the captured event is delivered.

Screenshots and viewport/keyboard/touch-target checks cover 320, 375, 768 and
1440 CSS pixels. Diagnostic screenshots are written beneath
`/tmp/k26-engine-ui-20260908/browser`. With `--visual`, the runner additionally
replaces the four outputs declared in `tests/e2e/fixtures/visual.json` using the
existing safe-path, freshness, PNG-integrity and exact-dimension contract. Omit
`--visual` to preserve those repository artifacts. Browser operations have a
30-second timeout. Exit `0` means the campaign assertions ran successfully,
`1` means a check or build-provenance verification failed, and `2` means a
required browser or platform capability was unavailable. This command
description is not execution evidence or a visual-review approval.

## Long-game browser coverage

The default harness also runs `tests/e2e/mandate-runner.mjs` after the original
campaign compatibility check. The long-game runner uses the same installed
Playwright/browser overrides and a current verified build. It selects modes
through the actual new-game controls, plays a twelve-month mandate, a crisis
strategy, a three-election career including opposition, and the full 36-month
sandbox. It checks that each mode reaches its final month without retiring early
and compares the rendered date/stage and exported decisions with deterministic
engine replay.

Every long mode exercises all six views, controls at 320/375/768/1440 CSS pixels,
and a second-month recovery checkpoint. The runner advances beyond an exported
position before importing it, checks exact restoration of the earlier decisions,
then submits a checksum-valid v2 save whose replay checkpoint is incorrect.
Rejection must preserve both the displayed game and the IndexedDB revision and
envelope. A direct reload, without saving the active game first, must recover the
original document; service-worker-controlled offline reload must recover that
same document. Subsequent UI decisions then continue to the mode's ending.
The real delayed-controllerchange PWA activation barrier remains a separate
shared regression.

```bash
node tools/release/web-artifact.mjs build
KORYTO_E2E_PLAYWRIGHT_MODULE=/absolute/path/to/node_modules/playwright/index.mjs \
KORYTO_E2E_BROWSER=chromium \
KORYTO_E2E_BROWSER_EXECUTABLE_PATH=/absolute/path/to/chrome \
node --experimental-strip-types tests/e2e/mandate-runner.mjs --visual
```

`--visual` captures the existing four canonical fixture dimensions once, in
mandate mode. Each mode writes its own four viewport screenshots and ending
image to `/tmp/k26-full-game-20260908/browser`. The command does not install a
browser, change a personal browser profile, or imply
Android/release acceptance. These are executable coverage instructions, not a
record of a completed test run.
