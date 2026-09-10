# Offline simulation runner

The simulation backend runs locally through the same canonical command handler as the browser Worker. It needs no server, React, database, account or network connection. JSON supplies a finite sequence of campaign decisions. The existing engine remains authoritative for time, events, money, votes and every resulting state.

Use the repository's Node runtime with TypeScript stripping enabled:

```sh
node --experimental-strip-types tools/simulation/run.mjs --help
node --experimental-strip-types tools/simulation/run.mjs --demo mandate > /tmp/mandate-report.json
node --experimental-strip-types tools/simulation/run.mjs --demo crisis --seed 17 --date 1993-02-02
node --experimental-strip-types tools/simulation/run.mjs --plan /tmp/plan.json > /tmp/replay-report.json
node --experimental-strip-types --test tools/simulation/run.test.mjs
```

`--demo` supports `standard` (the original four-month tutorial), `mandate`, `crisis`, `career` and `sandbox`. Default origin is seed `260426` and date `1993-02-02`. Dates identify simulated time; these modes contain fictional people, parties, regions and economic values, with no claim of historical calibration.

The explicitly named demo strategy `fictional-public-services-v1` generates choices only from the public projection: services and education, balanced budgets (prudent in crisis), investment allocation by need, coalition service guarantees, institutional compromises, transparent event responses and factual communication. It restores party resources when needed, continues to elections and attempts a service coalition. Each time advance targets the next monthly settlement. The strategy is an example rather than a player decision, a recommendation, a historical record or a guarantee of victory. It runs only when explicitly requested with `--demo`; it never participates in plan replay or browser player decisions. The generated plan is replayed from its origin to produce the report.

## Plan contract

```json
{
  "schemaVersion": 1,
  "seed": 260426,
  "initialDate": "1993-02-02",
  "actions": [
    { "intent": "start", "choice": "mandate" },
    { "intent": "budget", "choice": "balanced" },
    { "intent": "vote", "choice": "submit" }
  ]
}
```

Only these fields are accepted. `actions` contains explicit finite `intent`/`choice` pairs from the existing campaign vocabulary, starting with `start` and a supported mode. It must have at least one entry. The seed must be a nonnegative safe integer. The date must be a real calendar date in `YYYY-MM-DD` format, starting at `0001-01-01`, with an upper bound of `9998-01-01` for the tutorial or `9994-10-01` for long modes. These bounds reserve time for the existing engine rules. `--seed` and `--date` apply only to demos; a replay takes its origin exclusively from its plan.

The CLI reads a regular UTF-8 JSON file capped at 2 MiB (2,097,152 bytes), checks its size before parsing and also bounds actual reads if the file grows. The API caps plans at 2,048 actions. It validates the whole shape and action vocabulary before starting the runtime. Unknown fields, unsupported schema versions, malformed dates or numbers, and invalid intent/choice pairs are errors. JSON cannot supply code, plugins, event handlers or rule overrides. Valid vocabulary does not imply availability: the engine may reject an election during a budget stage, for example.

## Report and replay

`runSimulation(input)` in `packages/app-integration/src/simulation.ts` validates input and returns a report with schema version `1`, provenance `simulated`, the complete replayable `plan`, an accepted-action `trace`, final public campaign `projection`, and `status`. Each trace entry contains a zero-based `index`, the exact `intent` and `choice`, canonical `stateHash`, and resulting game `date`. Private canonical state, hidden cohorts and private preferences are not exported. Demo reports add a `demo` object identifying the mode and fictional strategy.

Status meanings:

- `completed`: the final accepted projection has reached the end of the game.
- `paused`: the explicit plan is exhausted before the game ends. The caller supplies further decisions; the runner invents none.
- `rejected`: the engine refused an action. `failure` provides its zero-based `index`, `code` and `message`. The trace and projection preserve the last accepted result, and later actions are not run. The report still retains the whole requested plan.

The CLI writes report JSON to stdout. Both `completed` and `paused` exit with code `0`. Rejection writes the report plus a concise stderr diagnostic and exits `1`. Invalid arguments, malformed input or a CLI failure write a diagnostic to stderr and exit `2`. Node may independently emit its TypeScript-stripping warning on stderr.

To replay a demo, extract **only** the `plan` object from the report, then pass that file to `--plan`:

```sh
node --input-type=module -e 'import {readFileSync,writeFileSync} from "node:fs"; const report = JSON.parse(readFileSync("/tmp/mandate-report.json", "utf8")); writeFileSync("/tmp/plan.json", JSON.stringify(report.plan, null, 2));'
node --experimental-strip-types tools/simulation/run.mjs --plan /tmp/plan.json > /tmp/replay-report.json
```

With the same engine/rules version, replaying the same seed, date and exact action sequence yields the same trace hashes and public result. Demo metadata is not part of replay. Hashes identify deterministic canonical checkpoints; they do not authenticate the input or prove that a result was produced by a trusted party. Different command boundaries can produce different canonical trace identities even when elapsed game time agrees.

A report is not the application's saved-game format and cannot replace save metadata, import validation, revision/CAS protection or persistence. Resume by appending explicit choices to a plan and replaying from its original origin. Engine/rule changes require compatibility verification; this local runner alone establishes no historical, deployment or device acceptance.

## Deterministic strategy benchmark

The benchmark compares four explicitly fictional, versioned strategies over the same seeds. It runs offline through the public application integration and Worker transport. It does not import private canonical state or inspect hidden cohorts. Every decision after starting the selected mode is selected from the available public actions. The engine owns all rules, settlement timing and endings.

```sh
node --experimental-strip-types tools/simulation/benchmark.mjs --help
node --experimental-strip-types tools/simulation/benchmark.mjs --suite baseline --seed-count 100 > /tmp/k26-baseline.json
node --experimental-strip-types tools/simulation/benchmark.mjs --suite baseline --seed-count 1 --workers 4 > /tmp/k26-pilot.json
node --experimental-strip-types tools/simulation/benchmark.mjs --suite baseline --modes standard,mandate,crisis,career,sandbox --seed-count 1 > /tmp/k26-all-modes.json
node --experimental-strip-types --test tools/simulation/benchmark.test.mjs tools/simulation/run.test.mjs
```

The default baseline is **800 jobs**: `mandate` and `crisis`, four strategies, and common seeds `0..99`, with origin `1993-02-02`. `--seed-count N` uses seeds `0..N-1` in every mode/strategy group. Jobs have a stable index ordered by mode, strategy and seed. Subset arguments are normalized to the documented order, so spelling the same subset in another order does not change the matrix. `standard`, `career` and `sandbox` are optional. The strategies pursue the native horizons: four months for standard, twelve for mandate/crisis, and thirty-six for career/sandbox. They continue through elections and government formation and never select voluntary retirement. An engine-produced defeat is a completed game, not a harness failure.

| Strategy | Budget and allocation | Policy priorities | Other bundled choices |
| --- | --- | --- | --- |
| `services-v1` | Balanced; regional need | Education, then investment | Service coalition, factual communication, program research, transparent event response, opposition oversight |
| `austerity-v1` | Prudent; population shares | Stabilization | Program agreement with Cinder, factual communication, program research, targeted event response, opposition compromise |
| `growth-v1` | Growth; capital region | Investment, then education | Program agreement with Birch, broadcast communication, debates, transparent event response, opposition compromise |
| `relief-v1` | Balanced; regional need | Household relief, then education | Tax-relief coalition, local communication, canvassing, targeted event response, opposition oversight |

For schema 2, each policy priority stops at two publicly visible levels before moving to the next; after completing its priorities the strategy maintains its course. A rejected or defeated bill can be proposed again while its level remains below the target. Schema 1 has no levels: it repeats the first supported policy priority and uses factual communication and transparent event responses. Campaign actions restore resources when the preferred action is unavailable. All strategies accept institutional compromises and respect court review. Formation selects a service or tax-relief coalition consistent with the strategy's preferred partner.

These are bundled strategies: budgets, allocation, policy, coalition, communication and campaign choices differ together. Differences in outcomes do not isolate the causal effect of one policy. They are simulated comparisons, with no historical calibration or recommendation to a player. Services and growth share their first supported policy in the smaller schema-1 vocabulary but differ in their coalition choices. Strategy definitions contain no mutable counters or random state. If no preferred action is available, selection falls back deterministically to the first public action sorted by intent and choice, excluding retirement. Each fallback is counted; an empty usable list fails the job.

### Limits and cancellation

| CLI option | Default | Accepted range / behavior |
| --- | --- | --- |
| `--suite` | Required | Only `baseline` |
| `--seed-count` | 100 | 1–100 common seeds |
| `--modes` | `mandate,crisis` | Unique comma-separated subset of the five modes |
| `--strategies` | All four | Unique comma-separated subset of the four versioned IDs |
| `--date` | `1993-02-02` | Same real-calendar and mode-specific origin bounds as plans |
| `--workers` | 2 | 1–4 isolated child processes at once |
| `--max-jobs` | 2000 | 1–2000; oversized matrices fail before launch |
| `--max-actions` | 2048 | 1–2048 per plan; exhaustion is an incomplete failed job |
| `--job-timeout-ms` | 30000 | 1–60000 ms including child startup, generation and replay |
| `--batch-timeout-ms` | 1800000 | 1–3600000 ms for the worker pool |
| `--output-limit-bytes` | 8388608 | 1–8388608 combined stdout and stderr bytes per child |

Unknown or duplicate flags, duplicate subset entries, missing values and non-integer or out-of-range budgets are rejected. Tiny budgets are supported for failure tests. Each job starts a fresh Node child with `--max-old-space-size=256`, which limits V8 old space to 256 MiB; this is not a total process-memory cap. The parent bounds retained child output, discards child stderr content, and emits bounded progress messages to its own stderr.

Job timeout and output overflow terminate the affected child. Batch timeout, `SIGINT` and `SIGTERM` stop launching jobs and terminate all active children. Termination uses `SIGTERM`, followed by `SIGKILL` after 100 ms if needed, and waits for child close. Every scheduled matrix slot appears in the final report, including jobs never launched. Unstarted or killed jobs have explicit failure status and unavailable plan/metrics; their results are not imputed or silently dropped. Startup/configuration failure before a matrix can run exits `2` with a concise stderr message.

### Benchmark report and evidence

The report has `reportFormatVersion: 1`, `provenance: "simulated"`, configuration, the full matrix and common-seed manifest, strategy definitions, source identity and fingerprint, per-job results, overall and per-mode/strategy aggregates, and a separate `execution` section. It writes JSON to stdout. Exit `0` requires every job to complete with successful replay and invariant checks and an unchanged source fingerprint. Exit `1` covers incomplete, rejected, invalid-output, failed, cancelled or timed-out jobs and source drift. These statuses differ from game endings such as victory or defeat.

Each generated action retains its accepted state hash and game date in an in-memory trace. The exported schema-1 plan is replayed from a fresh runtime with the same seed and date using `runSimulation`. The checker compares **every accepted trace entry and the entire final public projection**, including order and values. Reports retain the replayable plan, accepted/rejected action counts, canonical `finalHash`, SHA-256 `traceDigest` and `finalProjectionDigest`, compact public metrics and check results; they do not retain every intermediate projection. The parent validates successful child evidence, including replay/invariant statuses and consistent accepted-action counters, before counting a completion. Hashes provide reproducibility evidence, not authentication.

Metrics include public goals, election seats and vote shares, annualized nominal GDP, real GDP, public debt and debt/GDP, inflation, unemployment, fiscal balance, treasury, services, trust, approval, action and fallback counts, date and rounds, and the game's ending. Rate and vote values use basis points. Money and output use synthetic millions; fiscal balances are monthly while GDP is annualized. Region metrics retain final public values, changes from the initial projection and final distributions (minimum, maximum, mean, range and population-weighted mean). Real GDP, goals, regions and monthly accounting are explicitly unavailable with `null` and a reason in schema 1. Election values are `null` with a reason until an election is observed.

The independent arithmetic checker observes every accepted public projection and checks each newly observed monthly account once. It reconstructs sector inflows, outflows, net changes, closing cash and the sequential transfer ledger, including funding before each transfer. It checks total cash before/after and conservation without trusting `conserved: true`; opening balances against the previous closing balances; public treasury against government cash; debt against bank government bonds; borrowing/redemption and debt changes; government revenue, expenditure, interest and balance; disposable income; and foreign cash changes. It also verifies `balance = taxRevenue - spending`, `currentAccount = exports - imports`, `nominalGdp = 12 × (C + I + G + X - M)`, `gdp = nominalGdp`, `realGdp = round(nominalGdp × 10000 / priceIndexBps)` and the debt/GDP ratio. Reports include named check counts, failed-check counts and up to 100 failure details, with an explicit truncation marker if more fail. Schema 1 checks only the economic identities exposed by its smaller projection.

Aggregates retain counts of every status and the scheduled denominator. Game-ending counts use the explicit completed-game denominator. Goal-status counts use the number of observable goals in completed games. Each mean reports its sum, observable sample size and mean, using completed jobs only; an empty sample yields `null`. Failed and unstarted slots remain visible in the completion rate and status counts. Per-mode/strategy groups preserve the same accounting, enabling paired comparisons over common seeds without obscuring missing runs.

`execution` contains nondeterministic timestamps, generation/replay and child/batch elapsed times, process exit information, and the runtime/OS environment. Each normally returning child's `process.resourceUsage().maxRSS` is its process high-water memory mark in **KiB**, covering startup, generation and replay. It is not a JavaScript heap sample or shared worker-thread measurement. Terminated children have `maxRSS: null`; the benchmark does not invent a memory observation. Timing and memory fields are kept outside the deterministic per-job results.

The source fingerprint is SHA-256 over a deterministic, sorted manifest of paths, byte counts and content hashes. It covers all `packages/*/src` files, package manifests, all `tools/simulation` files, root package/lock/workspace manifests and `apps/game/src/game-save.ts`, including untracked files. Symlinks and non-regular source files are rejected. Limits are 10,000 files, 8 MiB per file, 64 MiB total and recursion depth 24; file descriptors also bound actual reads if a file grows. The source is hashed before and after execution. A changed or unreadable ending fingerprint fails the batch; keep source files stable during accepted benchmark runs.

Engine, rule-pack and scenario labels are read from `gameSaveIdentity` in `apps/game/src/game-save.ts`: schema 1 uses `campaign-1`, `synthetic-campaign-1`, `synthetic:campaign-1` and `fictional-campaign-1`; schema 2 uses `mandate-2`, `fictional-mandate-2-<mode>`, `synthetic:mandate-2:<mode>` and `fictional-republic-2`. The source manifest distinguishes implementation changes within those labels. This benchmark does not invent a newer engine version.

Extract a job's `plan` for standalone replay, choosing a job that actually produced one:

```sh
node --input-type=module -e 'import {readFileSync,writeFileSync} from "node:fs"; const report = JSON.parse(readFileSync("/tmp/k26-baseline.json", "utf8")); writeFileSync("/tmp/k26-replay-plan.json", JSON.stringify(report.results[0].result.plan, null, 2));'
node --experimental-strip-types tools/simulation/run.mjs --plan /tmp/k26-replay-plan.json
```

The benchmark report is not a save file, a historical result, a balance certification or production-readiness evidence. Its tests cover public-only deterministic strategies, full native horizons, exact replay checks, independently corrupted accounting, strict CLI bounds, malformed child evidence, real subprocess output/timeout/cancellation behavior, source fingerprinting and denominator preservation. Run the subprocess tests in an environment that permits Node to launch children and read their pipes; sandbox-denied or empty pipe output is a failed verification, not a passing simulation.
