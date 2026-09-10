# Android release evidence and verification contract

## Current local artifact evidence — 2026-08-27

The repository now contains the generated Capacitor Android project and a reproducible debug build boundary. Fresh local JDK 21/Android SDK builds produced a debug APK and debug AAB; the emulator runner installed the exact APK, verified the foreground package, completed the real Worker-backed `briefing → agenda` transition and restored the saved state after a cold process restart.

This advances native packaging and emulator runtime evidence, but it does not change the production contract below. The APK is signed with the standard Android Debug certificate and the debug AAB is unsigned. No production keystore, release-signed AAB, store upload, updater transition or physical-device evidence exists. Generated build outputs remain ignored and must be rebuilt and re-hashed for every candidate.

## Scope and non-claims

`packages/android-release/` is a release-evidence contract and verifier for the Capacitor Android distribution described by `docs/mobile/capacitor-contract.md`. It does **not** create a Capacitor project, Gradle wrapper, APK/AAB, keystore, signing key, store listing, updater feed, or device fixture.

The verifier is fail-closed:

- it emits a typed JSON report;
- it exits `0` only when every declared release gate is `PASS`;
- it exits `2` for a blocked required input/artifact gate;
- it exits `3` when required implementation inputs exist but external/runtime evidence remains `OPEN`;
- it never sets `claims.apk` or `claims.aab` without reading an actual artifact file and inspecting its package metadata;
- missing signing, updater, store, or physical-device evidence remains `OPEN` unless a supplied evidence file is malformed, mismatched, or contradicts readback, in which case it is `BLOCKED`.

The current repository contains the native project and Gradle wrapper. Local debug outputs may satisfy artifact-presence checks after a fresh build, but the verifier must continue to keep release signing, store, updater and physical-device gates open until their exact external evidence files and readbacks exist.

## Typed contract

The source contract is `packages/android-release/src/contract.ts` and is exported by `src/index.ts`.

The contract version is `1`, package ID is `com.koryto26.game`, and the expected inputs are:

| Input | Required path / rule |
| --- | --- |
| Web input | `apps/game/dist/` with `apps/game/dist/index.html` |
| Capacitor config | One of `packages/capacitor-shell/capacitor.config.ts`, `.js`, `.json`; must mention the required package ID |
| Native project | `packages/capacitor-shell/android/` |
| Gradle wrapper | `packages/capacitor-shell/android/gradlew`, executable |
| Wrapper support | `android/gradle/wrapper/gradle-wrapper.jar` and `gradle-wrapper.properties` |
| Gradle settings | `android/settings.gradle` or `settings.gradle.kts` |
| App build | `android/app/build.gradle` or `build.gradle.kts` |
| Manifest | `android/app/src/main/AndroidManifest.xml`, package ID must match |
| APK search root | `android/app/build/outputs/apk/` |
| AAB search root | `android/app/build/outputs/bundle/` |

The contract intentionally requires both debug/package build commands and release evidence. A debug APK is useful for internal smoke, but it cannot satisfy production signing, updater, store, or physical-device release acceptance.

## Run the verifier

From the package boundary:

```bash
cd /home/jolanda/Projekty/Koryto26/packages/android-release
npm test
npm run typecheck
npm --silent run verify > /tmp/koryto26-android-release-report.json
status=$?
printf 'verifier_exit=%s\\n' "$status"
```

The verifier resolves the repository root from its own script path; it does not silently trust the caller's current directory. The JSON report is stdout and can be archived outside the repository. Do not place generated reports under the source package unless explicitly requested.

Direct equivalent commands, useful when npm is unavailable:

```bash
node --experimental-strip-types --test test/**/*.test.ts
node /home/jolanda/.local/lib/node_modules/typescript/bin/tsc -p tsconfig.json --pretty false
node --experimental-strip-types scripts/verify-release.ts > /tmp/koryto26-android-release-report.json
```

The verifier's report contains host probes (`java`, `adb`, `aapt2`, `apksigner`, `bundletool`, `jarsigner`) and a readback of `adb devices -l`. Probes are observational only; the verifier does not install, launch, sign, upload, or publish.

## Exact build and inspection commands

Run these only after the corresponding native inputs exist and after confirming the project-specific commands in the Capacitor package:

```bash
cd /home/jolanda/Projekty/Koryto26

# 1. Fresh shared web input
npm run --prefix apps/game build

# 2. Capacitor sync (from the Capacitor package if its config requires that cwd)
npx cap sync android

# 3. Debug APK for internal install/smoke
cd packages/capacitor-shell/android
./gradlew :app:assembleDebug

# 4. Release AAB for distribution
./gradlew :app:bundleRelease

# 5. Enumerate actual output files; do not guess a filename
find app/build/outputs/apk app/build/outputs/bundle -type f \( -name '*.apk' -o -name '*.aab' \) -print

# 6. Read back the exact artifact selected above
APK=/absolute/path/to/fresh.apk
AAB=/absolute/path/to/fresh.aab
stat --format='%n %s bytes %y' "$APK" "$AAB"
sha256sum "$APK" "$AAB"
sha512sum "$APK" "$AAB"

# 7. APK package metadata and signing
$ANDROID_HOME/build-tools/<version>/aapt2 dump badging "$APK"
apksigner verify --verbose --print-certs "$APK"

# 8. AAB package metadata (bundletool must be installed separately)
bundletool dump manifest --bundle="$AAB"
# If using a locally installed bundletool jar:
java -jar /absolute/path/to/bundletool.jar dump manifest --bundle="$AAB"
```

`aapt2 dump badging` must show the exact package ID, version fields, SDK bounds, and launcher activity. `bundletool dump manifest` must show the same package identity for the AAB. A file that merely exists, has an APK/AAB suffix, or has a ZIP header is not enough to claim an artifact; package metadata must be read back successfully.

## Artifact checksum fields

Every observed artifact entry in the report contains:

| Field | Meaning |
| --- | --- |
| `path` | Repository-relative artifact path; `null` when absent |
| `exists` | A regular file was found |
| `readBack` | The file was read successfully as bytes |
| `bytes` | Exact byte count from readback |
| `checksum.sha256` | Lowercase SHA-256 of the exact bytes read |
| `checksum.sha512` | Lowercase SHA-512 of the exact bytes read |
| `zipContainer` | APK/AAB ZIP local-file signature was present |
| `metadata.tool` | `aapt2` for APK or `bundletool` for AAB |
| `metadata.rawOutputSha256` | SHA-256 of metadata tool stdout |
| `signature.tool` | `apksigner` for APK or `jarsigner` for AAB evidence path |
| `signature.rawOutputSha256` | SHA-256 of signature-tool stdout/stderr |
| `claimable` | True only after actual readback, container check, metadata readback, and package-ID match |

Do not copy a checksum from an earlier build. Rebuild after source/config changes, select the fresh output, and record the checksum from that exact path. A checksum proves byte identity only; it does not prove source provenance, clean Git state, store publication, or updater behavior.

## Evidence file schemas (non-secret fields only)

The verifier accepts external evidence files under `packages/android-release/evidence/`. These files are intentionally not created by this task. Never put passwords, keystore paths, private keys, service-account tokens, or signing secrets in them.

### `signing.json`

Required string fields:

```json
{
  "release": true,
  "artifactSha256": "<sha256 of the exact observed APK/AAB>",
  "certificateSha256": "<public certificate digest>",
  "keyAlias": "<non-secret alias>",
  "verifiedAt": "<ISO-8601 timestamp>",
  "verificationCommand": "apksigner verify --verbose --print-certs <artifact>"
}
```

The evidence is valid only if a real artifact is read back, its checksum matches `artifactSha256`, and the artifact's signature verification command passes. A debug signing result must not be labeled release evidence.

### `device.json`

Required string fields:

```json
{
  "serial": "<physical adb serial>",
  "artifactSha256": "<sha256 of the installed exact artifact>",
  "installCommand": "adb install -r <artifact>",
  "installResult": "Success",
  "launchCommand": "adb shell am start -W -n com.koryto26.game/<activity>",
  "foregroundPackage": "com.koryto26.game",
  "verifiedAt": "<ISO-8601 timestamp>"
}
```

The host probe must show the serial as an online **physical** device. An emulator is useful evidence but does not satisfy the physical-device gate. Runtime acceptance additionally requires fresh UI/screenshot/logcat evidence; a successful install alone is not a launch or product-flow PASS.

### `updater.json`

Required string fields:

```json
{
  "channel": "<channel name>",
  "feedUrl": "<HTTPS updater feed URL>",
  "previousVersion": "<installed version>",
  "nextVersion": "<updated version>",
  "artifactSha256": "<sha256 of the exact next-version artifact>",
  "verifiedAt": "<ISO-8601 timestamp>",
  "verificationCommand": "<exact update/check/install/rollback command>"
}
```

This is evidence of a real update transition, not merely the existence of an updater config. Record install/update result, version readback, and rollback/recovery outcome in the referenced evidence or attached report.

### `store.json`

Required string fields:

```json
{
  "track": "<internal|closed|open|production>",
  "packageId": "com.koryto26.game",
  "artifactSha256": "<sha256 of the uploaded exact artifact>",
  "verifiedAt": "<ISO-8601 timestamp>",
  "verificationCommand": "<exact store/API readback command>"
}
```

Store readiness is separate from local AAB generation and requires a real store-side/package-side readback. Do not claim publication from a local file or a successful Gradle command.

## Gate classification

| Gate | `PASS` | `OPEN` | `BLOCKED` |
| --- | --- | --- | --- |
| `nativeInputs` | all Capacitor/native inputs and complete wrapper exist and match package ID | — | any required input missing/invalid |
| `apkArtifact` / `aabArtifact` | actual artifact readback, checksum, container, metadata, package ID | — | no artifact or metadata/container readback failed |
| `devicePresence` | online physical device observed | only emulator/no device | adb probe failed |
| `deviceSmoke` | evidence file matches exact artifact and physical serial, install/foreground readback passes | evidence absent or no physical target | malformed/mismatched evidence or failed install/foreground readback |
| `signing` | release evidence matches exact artifact and signature verification | evidence absent | malformed/mismatched evidence or failed signature verification |
| `updater` | evidence matches exact artifact and update transition | evidence absent | malformed/mismatched evidence |
| `storePublication` | store-side evidence matches exact artifact/package | evidence absent | malformed/mismatched evidence |

A current report with missing native inputs and missing artifacts is `BLOCKED`. Missing physical-device, signing, updater, and store evidence is `OPEN` when the corresponding evidence has not been supplied. The report explicitly sets `claims.apk=false`, `claims.aab=false`, and `claims.noArtifactClaim=true` when no artifact passes readback.

## Fresh current-tree verification

The current local debug candidate was rebuilt and exercised on 2026-08-27:

| Command | Exit | Result |
| --- | ---: | --- |
| `corepack pnpm --filter @koryto26/capacitor-shell run android:debug` | `0` | Capacitor sync and `assembleDebug` PASS. |
| `corepack pnpm --filter @koryto26/capacitor-shell run android:bundle` | `0` | Capacitor sync and `bundleDebug` PASS. |
| `corepack pnpm --filter @koryto26/capacitor-shell run android:test` | `0` | Android debug unit-test task PASS. |
| Combined browser/device E2E with the built-in Android runner | `0` | `PASS=18`, `OPEN=0`, `FAIL=0`; exact APK installed on `emulator-5554`, foreground activity verified, Worker-backed briefing-to-agenda flow and cold save restoration PASS. |
| `jarsigner -verify -verbose -certs app-debug.aab` | `1` | Expected non-production boundary: `jar is unsigned`. |

Exact current hashes:

- APK: `44bed2a70d543bf6552e3d245239bdbfca26eb8c4bff1672be50fff1c3966e01`
- AAB: `c60e7db3aac3b7f0ee6ed43dcfec0cbbfa6a85f04a3f99a6a1ae0d0f34f2541d`

No physical device was tested. No production keystore, release-signed AAB, store upload, updater transition or rollback/recovery evidence exists.

## Repository-owned update and rollback controls

The repository now owns a fail-closed release-control contract in
`packages/android-release/src/release-controls.ts`. Update manifests are
canonicalized, signed with Ed25519, and rejected when any payload field changes
or the signature cannot be verified. Rollback plans require a different target
version, a SHA-256 artifact digest, an explicit reason, and operator
confirmation. The contract is tested by:

```text
corepack pnpm --filter @koryto26/android-release test
corepack pnpm --filter @koryto26/android-release typecheck
```

This closes the repository-owned updater/rollback implementation gap only. It
does not create publication evidence: a production feed URL, a release-signed
artifact, a real previous artifact, and a device or channel recovery rehearsal
are still required before the corresponding production gates can PASS.

## Required next evidence sequence

1. Resolve the production signing owner/process and create a release variant without committing key material.
2. Build and verify a release-signed AAB; archive only non-secret certificate and checksum evidence.
3. Repeat install/launch/save/load acceptance on a physical device.
4. Exercise updater transition and rollback/recovery on the supported channel.
5. Upload the exact hashed artifact to the intended store track only after explicit approval; perform store-side readback.
6. Rerun the verifier after every artifact/configuration change. Never reuse an older checksum or runtime screenshot.
