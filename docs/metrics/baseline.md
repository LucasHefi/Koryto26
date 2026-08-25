# Baseline evidence

> **Current-state supersession:** The historical run below is preserved. The fresh current-tree run is recorded in `docs/audit/current-state-2026-08-13.md` and the baseline TaskNote; its bundle/runtime numbers differ because runtime persistence was added after the older measurement.

This document records measurements produced by `tools/baseline/baseline.mjs`. The
script is intentionally independent of the root manifest: it invokes the
selected package's existing scripts with `npm`, measures `/usr/bin/time` RSS,
walks the package `dist/` tree, and runs the engine source through Node's
`--experimental-strip-types` mode when the expected API is present.

## Reproduce

From the repository root:

```sh
node --test tools/baseline/baseline.test.mjs
node tools/baseline/baseline.mjs --root . --package apps/game --iterations 10000 > baseline-output.json
```

`--iterations` is a positive safe integer and defaults to `10000`. The output is
JSON schema version `1`; every gate is one of `PASS`, `FAIL`, `OPEN`, or
`BLOCKED`. `OPEN` means the repository does not expose the requested gate;
`BLOCKED` means the gate was available in principle but could not be measured in
the current environment. A gate with either status has `metrics: null` and a
required human-readable `reason`; the tool never substitutes invented numbers.

The baseline command exits non-zero only when a measured gate is `FAIL` (a
blocked/open gate is explicit evidence, not a fabricated failure). The output
includes:

- build and test command, exit code, wall-clock duration, and `/usr/bin/time`
  maximum RSS;
- recursive `dist/` file list, bytes, total bundle bytes, and `dist/assets`
  bytes;
- deterministic engine benchmark, including fixed seed, tick count, elapsed
  time, ticks/second, final state hash, and process memory observations;
- a memory gate summarizing available command RSS and benchmark RSS.

## Run recorded on 2026-08-13

Command used:

```sh
node tools/baseline/baseline.mjs --root . --package apps/game --iterations 10000
```

Runtime: Node `v22.23.1`, Linux `x64`. The command completed with exit code
`0`; all five gates were `PASS`.

| Gate | Status | Evidence |
| --- | --- | --- |
| Build | PASS | `npm run --prefix apps/game build`; exit `0`; `1.549 s`; max RSS `229108 KiB` |
| Test | PASS | `npm run --prefix apps/game test`; exit `0`; `0.406 s`; max RSS `95924 KiB` |
| Bundle | PASS | `dist/`: 7 files, `290689 B`; `dist/assets/`: 2 files, `287209 B` |
| Tick benchmark | PASS | seed `38`, `10000` ticks, `57.826 ms`, `172932.806 ticks/s`, deterministic `true`, final hash `fnv1a64:c8f234e27c27b46c` |
| Memory | PASS | benchmark RSS after `71852032 B`; heap delta `46752 B`; command RSS as above |

Bundle file sizes from that run:

- `apps/game/dist/index.html`: `598 B`
- `apps/game/dist/assets/index-BbDZWYZW.js`: `273465 B`
- `apps/game/dist/assets/index-BEt_hn-S.css`: `13744 B`
- `apps/game/dist/manifest.webmanifest`: `568 B`
- `apps/game/dist/sw.js`: `1470 B`
- `apps/game/dist/icon-192.svg`: `412 B`
- `apps/game/dist/icon-512.svg`: `432 B`

These numbers are a timestamped local observation, not a performance budget or
regression threshold. The tool emits fresh measurements on every run.

## Scope and limitations

Only `apps/game` is measured by default because it is the repository's
available package with `build` and `test` scripts and an existing `dist/`.
Other packages are not silently treated as passing. The engine benchmark uses
the currently exposed `packages/engine-core/src/index.ts` API:
`createInitialState`, `applyCommand`, and `createSnapshot`; if this API is
removed or cannot be loaded, the output reports `OPEN` or `BLOCKED` rather than
making up tick data.

No root manifest, app source, package source, generated dependency tree, old
reference checkout, reset, clean, stash, or commit is modified by the baseline
implementation.
