# Fast-forward performance and Android stability contract

This document defines the reproducible host benchmark emitted by
`tools/benchmarks/fast-forward.mjs`. It measures an available deterministic
engine/scheduler source API without changing package manifests or source
packages. The current adapters are `engine-core` and `scheduler`.

## Contract

The runner emits JSON schema version `1` (`tools/benchmarks/fast-forward.schema.json`)
with:

- explicit host runtime identity (`runtime.kind: "host"`, Node version,
  platform, architecture);
- target identity: adapter, package name/version, module path, SHA-256 source
  identity, and a reproducible `buildId`;
- fixed seed, start date, warmup count, iterations, and steps per iteration;
- measured elapsed milliseconds, total steps, steps/second, deterministic final
  state identity, and a same-seed replay check;
- benchmark heap/RSS observations plus `/usr/bin/time` maximum RSS when
  available;
- a separate Android gate that is `OPEN` with `metrics: null` until an actual
  Android/Capacitor runtime target and device/emulator execution path exist.

`OPEN` is not an Android pass or failure. Host evidence must not be relabeled as
Android runtime evidence.

## Reproduce

From `/home/jolanda/Projekty/Koryto26`:

```sh
node --test tools/benchmarks/fast-forward.test.mjs
node tools/benchmarks/fast-forward.mjs \
  --root . \
  --package auto \
  --iterations 10000 \
  --steps-per-iteration 1 \
  --warmup-iterations 1 \
  --seed 38 \
  --start-date 2025-01-01
```

The runner defaults to `10000` iterations, one day-step per iteration, one
warmup iteration, seed `38` (`0x26`), and start date `2025-01-01`. All values are
CLI-configurable, so a smoke run can use a smaller count while a recorded run
uses the documented defaults.

`--package auto` selects the first available adapter. Use
`--package engine-core` or `--package scheduler` to pin the target explicitly.
The scheduler adapter uses a fixed daily/weekly system graph and hashes its
final date, accumulated value, and event count as the final state identity.

The TypeScript engine is run in a child Node process using
`--experimental-strip-types`; this avoids treating a source-only package as an
absent engine. The runner also executes a second timed child process under
`/usr/bin/time` to capture maximum RSS in KiB. It does not claim an Android
runtime measurement.

## Verification recorded on 2026-08-13

Focused schema/contract test:

```text
node --test tools/benchmarks/fast-forward.test.mjs
exit code: 0
4 tests passed
```

Smoke benchmark command:

```text
node tools/benchmarks/fast-forward.mjs --root . --iterations 100 --steps-per-iteration 1 --warmup-iterations 1 --seed 38 --start-date 2025-01-01
exit code: 0
```

The command prints a fresh JSON result. Runtime-dependent elapsed time and
memory values are intentionally not stored as a threshold: rerun the command
on the target host to collect current evidence. The result is `PASS` only when
same-seed final state identities match; a missing/unloadable engine is reported
as `OPEN` or `BLOCKED` with null metrics rather than invented data.

## Android stability status

**OPEN — Android target unavailable.** The checkout has no Android/Capacitor
runtime target, emulator/device execution path, or Android-specific benchmark
adapter. The host benchmark is therefore useful for fast-forward regression
comparison only; it does not establish Android stability, frame pacing, memory
limits, APK behavior, or web/Android parity.
