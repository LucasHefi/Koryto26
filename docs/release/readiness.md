# Release readiness evidence — Apache, PWA, Android

## Current local release-candidate boundary — 2026-08-27

The canonical root build now creates `apps/game/dist/provenance.json` after the Vite build and immediately verifies it. The manifest binds a sorted inventory of the exact application/package build inputs and every emitted dist file to SHA-256 digests, records the Git revision when available, and explicitly labels a dirty checkout as `modified`. `corepack pnpm run release:web:verify` fails if a source input, output byte, aggregate digest, or file inventory changes after the build.

`.github/workflows/release-candidate.yml` is a manual, read-only GitHub Actions workflow. It installs from the frozen lockfile, runs the complete quality gate, verifies the manifest and retains `apps/game/dist/` as an immutable CI artifact for 14 days. Every third-party action is pinned to a full reviewed commit SHA, and the repository quality scanner now checks all workflow files rather than only the quality workflow. The workflow does not deploy, sign, publish or modify a release.

Current local commands:

```text
corepack pnpm run build
corepack pnpm run release:web:verify
python3 tools/release-audit/audit.py --root . --json
```

This closes the repository-owned web build-provenance and release-candidate retention gaps only. A local/CI artifact is still not production-ready. Target-origin selection and live Apache evidence remain blocked by K26-032; production Android signing, updater/store behavior, physical-device acceptance, target-specific retention/rollback rehearsal, independent QA/Pi and owner approval remain separate gates.

Fresh local evidence for this candidate:

- complete repository quality gate: `QUALITY_GATES_PASS`;
- browser plus Android-emulator E2E: `PASS=18`, `OPEN=0`, `FAIL=0`;
- real PWA update rehearsal: changed worker waits, save revision commits before activation, controller changes, and the preserved state reloads under the new worker;
- current web source digest: `bfb0b7ec4745d2de3c49dcd949b0a8a716e43f17d2a8605bdef8be8ad50afe85`;
- current web artifact digest: `06a9eef77180614a528aa31bf583ef9859aca49f58880927b25608e5791076a8`;
- debug APK SHA-256: `44bed2a70d543bf6552e3d245239bdbfca26eb8c4bff1672be50fff1c3966e01`;
- debug AAB SHA-256: `c60e7db3aac3b7f0ee6ed43dcfec0cbbfa6a85f04a3f99a6a1ae0d0f34f2541d`; `jarsigner` reports it unsigned.

The native Capacitor project, Gradle wrapper, debug APK/AAB and named emulator evidence now exist. The PWA save-before-update lifecycle is also exercised locally with a real second worker. Repository-owned Ed25519 update-manifest verification and operator-confirmed rollback planning are now covered by package tests. These close local implementation gaps only; the artifacts are not production-signed and no physical-device, published updater/feed, store, rollback-channel or target-deployment acceptance is claimed.

The application release version is `0.1.0` in the root and game manifests. Workspace packages that retain `0.0.0` are all explicitly `private: true`; they are internal modules, not independently publishable release artifacts, so the release audit records that boundary as PASS instead of inventing a package-publication matrix.

> **Current-state supersession:** The report below is a preserved 2026-08-13 historical snapshot. It predates the native project, current save integration, release workflow and artifact provenance above. Its missing-artifact findings must not be read as current source-state claims.

## Historical audit snapshot — 2026-08-13

**Audit date:** 2026-08-13T07:01:53+02:00
**Audit root:** `/home/jolanda/Projekty/Koryto26`
**Audit implementation:** `tools/release-audit/audit.py`
**Evidence mode:** static release-audit inspection plus separately recorded current-tree package/build evidence; no deployment, signing, or device side effect

## Verdict

**Overall: `BLOCKED`**

This verdict is intentionally fail-closed. The tree contains a web `dist`, but that is not treated as production readiness. The decisive blockers are:

- **Apache/subpath: `PARTIAL`** — `apps/game/vite.config.ts` declares `base: './'`, and the current `apps/game/dist/index.html` contains relative `./assets/...` references. The repository-local smoke harness passes; it does not prove an actual Apache or remote deployment.
- **Android packaging: `BLOCKED`** — the typed Capacitor contract exists, but `packages/capacitor-shell/android/`, Gradle wrapper, APK/AAB outputs, and device evidence are absent.
- **Web artifact provenance: `OPEN`** — `apps/game/dist/` exists, but no provenance record links it to a source revision or current build inputs.
- **Production release controls: `OPEN`** — production signing, updater/feed, rollback/recovery, publication, and runtime acceptance are not evidenced.

A local build or an existing `dist` would not change these release gates without fresh artifact/source linkage and target-specific acceptance evidence.

## Gate matrix

| Gate | Status | Current-tree evidence |
|---|---|---|
| Manifests/scripts | `PARTIAL` | Root and app manifests parse; root/app declare build, test, typecheck; root pins `pnpm@9.15.9`. `pnpm-lock.yaml` is present and canonical commands use `corepack pnpm`; frozen install/release artifact provenance is still not proven. |
| CI workflow presence | `PARTIAL` | `.github/workflows/quality.yml` exists and installs with `corepack pnpm install --frozen-lockfile --ignore-scripts`; it has no release build/artifact upload stage, and no release/package/deploy workflow is present. Git tracking cannot be proven because this tree has no `.git` directory. |
| Version coherence | `PARTIAL` | `package.json` and `apps/game/package.json` both report `0.1.0`; 28 package manifests still report `0.0.0`, so there is no complete package release-version matrix. |
| Dist artifact | `OPEN` | `apps/game/dist/index.html` and 6 supporting assets exist. No `provenance.json`, `release-provenance.json`, or `build-manifest.json` links the output to a source revision/hash. Presence is not current-tree provenance. |
| Apache/subpath | `PARTIAL` | Fresh local smoke passes for `/game`, hash routing, relative assets, and asset HTTP probes. The harness is local-only; no Apache server, remote virtual host, or external deployment was contacted. |
| PWA browser integration | `PARTIAL` | Framework-free policy plus `apps/game/public/manifest.webmanifest` and `sw.js` are present; fresh isolated Firefox proves manifest, active registration, shell Cache Storage and offline reload. The waiting-worker banner, save-envelope read-back and `activate-after-save` controller have focused tests; a fresh browser run with a real second worker remains OPEN, as do target installability and Android/device acceptance. |
| Android packaging contract | `BLOCKED` | `packages/capacitor-shell/src/contract.ts` and `docs/mobile/capacitor-contract.md` declare package ID `com.koryto26.game`, shared web dist path, min/target/compile SDK 26/35/35, and debug-only signing. The native project, Gradle wrapper, APK, AAB, and runtime evidence are absent. |
| Signing | `OPEN` | The Android contract explicitly says `productionSigning: false` / debug-only. No production keystore/configuration or signed release artifact was verified. |
| Updater | `PARTIAL` | `packages/android-release/src/release-controls.ts` verifies canonical Ed25519 update manifests and has negative tests; no published feed, signed production metadata, or channel transition evidence exists. |
| Rollback | `PARTIAL` | The repository has an operator-confirmed rollback-plan contract and negative tests; retained production artifacts, install downgrade/recovery and target-channel evidence remain open. |

## Contract details

### Web and Apache

The intended Apache contract is documented in `docs/deploy/apache-smoke.md`: the local harness can serve a selected `dist` below a subpath and check relative asset paths/hash routing. It explicitly does not configure Apache or prove remote deployment.

The current generated output satisfies the local subpath asset contract:

```text
apps/game/dist/index.html
  ./assets/index-BbDZWYZW.js
  ./assets/index-BEt_hn-S.css
```

`apps/game/vite.config.ts` sets `base: './'`, so the generated asset references are relative and the local `/game` smoke passes. This must not be generalized to Apache or remote deployment readiness without target-server evidence.

### PWA

The PWA package remains a framework-free policy boundary, while `apps/game` now provides the browser adapter: `public/manifest.webmanifest`, `public/sw.js`, manifest link, relative service-worker registration, install shell cache, network-first navigation fallback, an accessible waiting-worker banner, save-envelope localStorage read-back/checksum validation, and explicit `activate-after-save` messaging. Focused controller tests prove that activation is impossible before a successful save and that failed saves leave the worker inactive. Fresh isolated Firefox proves registration, cache population and offline reload; a second-worker browser activation rehearsal, target installability and Android/native acceptance remain OPEN.

### Android

The typed Android contract is useful evidence of intended packaging inputs, but it deliberately remains debug-only. The current tree has no `packages/capacitor-shell/android/` project, Gradle wrapper, Capacitor native generated assets, APK/AAB, signature, or named emulator/device smoke. No artifact claim is made.

The intended command sequence from `docs/mobile/capacitor-contract.md` remains a future gate, not executed evidence:

```text
npm run --prefix apps/game build
npx cap sync android
./gradlew :app:assembleDebug
```

A debug build, if later produced, would still not prove production signing, Play publication, updater, rollback, or device acceptance.

## Fixture/test coverage added

`tools/release-audit/test_audit.py` exercises the audit itself with two explicit fixture boundaries:

1. `fixtures/missing-artifact/root/` — manifests, workflow, and Vite config exist but `apps/game/dist/` is absent. The audit must return `BLOCKED` for `dist_artifact` and must not convert missing output into a local-build or Apache pass.
2. `fixtures/stale-provenance/root/` — a readable dist and `provenance.json` exist, but the declared 2000 timestamps predate current source/config files. The audit returns `OPEN` for provenance and keeps `production_ready` and `local_build_is_production_ready` false.

The third test checks JSON serialization and the presence of signing/updater/rollback gate records.

## Commands actually executed

All commands were run from `/home/jolanda/Projekty/Koryto26`:

| Command | Exit | Evidence |
|---|---:|---|
| `PYTHONDONTWRITEBYTECODE=1 python3 tools/release-audit/test_audit.py` | `0` | 3 tests passed, including missing artifact and stale provenance fixtures. |
| `python3 -m py_compile tools/release-audit/audit.py tools/release-audit/test_audit.py` | `0` | Audit implementation and tests compile. |
| `python3 tools/release-audit/audit.py --root .` | `0` | Report emitted; report status is `BLOCKED`. The default command is a reporting command and does not hide non-PASS findings. |
| `python3 tools/release-audit/audit.py --root . --strict` | `1` | Correct fail-closed result because overall status is `BLOCKED`. |
| `python3 tools/release-audit/audit.py --root . --json` | `0` | Schema version `1`; JSON status `BLOCKED`; claims include `dist_present=true`, `android_release_artifact=false`, `local_build_is_production_ready=false`, `production_ready=false`. |

The release-audit command itself does not run package installation, build, Capacitor sync, Gradle, APK/AAB packaging, Apache, browser/device/PWA runtime checks, signing, publication, updater feed, rollback, or external network checks. Separately, current-tree package typecheck/test/build, quality, E2E, and local Apache smoke evidence are recorded in the reconciliation report; target deployment and native/runtime gates remain open or blocked.

## Provenance and scope limitations

- The audit root has no `.git` directory. Branch, HEAD, tags, remotes, tracked/untracked state, and commit provenance cannot be claimed.
- Existing generated `dist` files are therefore treated as observed filesystem outputs only. Their presence does not prove they came from the current source tree.
- The audit does not read or use the old Koryto tree as implementation input.
- The release-audit implementation and fixtures are limited to `tools/release-audit/**`; this document records the release boundary and does not claim ownership of source/package edits from other lanes.
- No deployment, signing, publication target, tracker record, or old reference tree was modified by the audit/reconciliation.

## Recommended next release gates

1. Establish repository/source-revision provenance and emit a build manifest/checksum linked to the fresh source/build inputs.
2. Add a release workflow that builds from the current source, records source/build identity, uploads artifacts, and emits checksums.
3. Run a fresh browser rehearsal with a real second worker, then add target installability evidence on top of the current manifest/service-worker/offline and save-safe controller PASS.
4. Generate the Capacitor Android project from the shared dist, build APK/AAB on the intended toolchain, inspect package/signature metadata, and run named emulator/device smoke.
5. Provide production signing, publish the signed updater feed, retain the previous artifact, and run the install/upgrade/rollback recovery rehearsal on the selected target channel.
