# Expanded simulation engine and public boundary

The expanded engine is an isolated, deterministic foundation for four simulated
campaigns: `mandate`, `crisis`, `career`, and `sandbox`. It currently uses the
existing mandate mechanics and their 12/36 month horizons. Expanded commands use
the shared canonical timeline and Worker handler. Existing campaign routes,
save formats and CLI behavior retain their formats.

## Identity and mechanics

`packages/engine-core/src/expanded/index.ts` exports the foundation API.
`EXPANDED_PROFILES` contains deeply frozen rule/scenario pairs with full identity:

| Field | Value |
| --- | --- |
| `campaignSchemaVersion` | `3` |
| `engineVersion` | `expanded-3.0.0` |
| `rulePackVersion` | `fictional-republic-3.0.0` |
| `scenarioPackId` | `fictional-expanded-3.0.0-MODE` |
| `rulePackHash`, `scenarioPackHash` | Explicit `sha256:` content hashes |

`resolveExpandedProfile` accepts only an exact, complete registered identity.
It does not select a newer profile or fill missing fields. Content hashes cover
compact JSON with recursively ASCII-sorted object keys and preserved array order;
the hash field itself is outside the content. Tests verify these constants with
Node SHA-256. Runtime code does not read source files or compute platform hashes.

The rule content pins the transitive local source closure of the original mandate
mechanics, including type imports and re-exports. The checked-in source manifest
is `packages/engine-core/tests/fixtures/expanded-rule-sources.json`. Its test
discovers the closure independently and checks each source hash. A mechanics
change requires an explicit profile review; regenerating expectations is not a
compatibility fix. These profiles do not yet define a released save format.

## Canonical state and operations

`createExpandedState(origin, startCommand)` takes an explicit
`{seed, initialDate, mode}` origin and a matching start DTO. Seeds are nonnegative
safe integers; calendar dates range from `0001-01-01` through `9994-10-01`.
Invalid inputs return `undefined`.

The engine-only canonical wrapper contains schema version, full identity, origin,
an accepted operation counter, and the original mandate state as its internal
mechanism. Its metadata type is not a public projection: the actual object also
contains private simulation data. Never send this object to the UI or Worker
response, or serialize it as a save. Hiding a property in a TypeScript interface
does not remove it from the runtime object.

Start is operation `op:0001`. `applyExpandedAction` increments the counter only
after an accepted choose action. Invalid commands, invalid state, a repeated start,
and domain rejection return the original state and a null operation ID.
`expandedOperationId` returns the last accepted ID for a valid canonical state.
Validation uses explicit data, so a reconstructed valid state behaves identically
to the original. Operation IDs do not provide authorization or retry deduplication;
request correlation remains an application responsibility.

`applyCanonicalExpandedCommand` synchronizes the legacy fiscal/date shell from
the public simulation while retaining one expanded canonical owner. Active
campaign and synthetic branches, and legacy state changes, prevent expanded
start. Freshness means that legacy values still equal their initial state and
synthetic sequencing has not begun: a legacy no-op or a rejected transport slot
does not itself activate another domain. Once expanded starts, other dialects
are rejected. Timeline snapshot/replay validate each component with its own
schema; private cohorts are not constrained by public array limits. Cause records
shared by the immutable history and pending index are valid, ancestor cycles are
not. Expanded snapshots are internal values, never a save import API.

## Commands and trust

`normalizeExpandedAction` accepts exact data-only DTOs:

```ts
{
  type: 'expanded-action',
  schemaVersion: 1,
  rulesId: 'fictional-republic-3.0.0',
  action: {
    kind: 'start',
    mode: 'mandate',
    scenarioId: 'fictional-expanded-3.0.0-mandate',
  },
}
```

The choose action has exactly `{kind: 'choose', intent, choice}`. Valid pairs come
from the frozen rule pack's `chooseOptions`; availability still depends on the
current game state. Normalization returns ordinary deeply frozen records or
`undefined`. Unknown fields, accessors, symbols, custom prototypes, cycles,
arrays, and Proxy objects are rejected. Plain records with a null prototype are
accepted and normalized to ordinary records.

The command budget is 1024 UTF-8 bytes, depth 6, 128 nodes, 32 total keys,
12 keys per object, 16 items per array, and 64 UTF-16 units per string. The current
exact two-record shape is smaller than these structural limits. Fields and enum
values are checked before cloning the small original object to reject Proxies;
only detached normalized records are serialized.

The application package exports a separate capability API:
`createTrustedExpandedAction`, `isTrustedExpandedAction`,
`serializeTrustedExpandedAction`, and `deserializeTrustedExpandedAction`.
Invalid factory input throws `TypeError`. A copied or parsed object is not trusted
until it passes the factory. Deserialization checks raw string and UTF-8 bounds
before `JSON.parse`, then validates the complete DTO. These capabilities are not
members of the existing `AppAction` capability family. Both application adapters
explicitly accept this separate trusted capability in their internal dispatch.

## Public explanations and forecasts

`toExpandedProjection` constructs the exact v3 allowlist: schema version,
simulated provenance, full identity, date, day index, phase, stage, operation ID,
`simulation`, causes, cause count, pending effects and monthly history.
`simulation` is the existing validated **public** mandate projection at schema 2;
it contains no canonical base, seed, private cohorts or integrity risk.
`validateExpandedProjection` returns a detached frozen value or `undefined`.
It checks individual current-period ledger components against current public
accounts. A standalone value validator is not replay authentication of historical
flows. Both adapters preserve the last accepted public projection and validate
continuity: one next accepted operation, immutable prior causes and monthly rows,
at most eight new causes and one settlement, and evidence closing removed pending
effects. The first accepted response must be start operation 1 at day 0, round 1,
agenda/budget, with empty causes, pending effects and monthly history. New service
and approval explanations must match the actual difference between the accepted
public values. New ledger causes are checked against current accounts before they can
become historical. Consequently a later response cannot redistribute previously
observed components while preserving only their sum.
New lifecycle causes must also match the exact expected public transition:
budget approval, law enactment or effect, resolved crisis, or a failed/withdrawn
proposal. Extra, missing and duplicate lifecycle causes are rejected, including
changes to their origin, effective date, references or requested crisis amount.
The observed transition must respect explicit command outcomes: withdrawal cannot
become approval or enactment, compromise must approve the budget, and choosing
opposition must enter the opposition stage with an approved budget and a majority
or tolerated minority administration. Budget and legislative procedures must
finish in one of their allowed public stages: a completed budget decision cannot
remain pending, and a completed legislative decision cannot remain idle. These
checks allow every actual voting result without selecting which result occurred.
Within a round the role and government
actor remain stable, and fiscal status can change only through the applicable
budget decision or compromise. These checks prevent a coherent forged outcome
and cause from contradicting the dispatched choice; they do not reproduce private
voting or random outcomes.
A module-private observer records accepted public operation references for the
proposal, budget, enacted law and crisis, keyed by the accepted immutable
projection; it never reads the canonical state. This preserves the actual
proposal origin across institutional returns without guessing an operation
number. Each new monthly row and its five ledger views must also retain the
observed budget origin and exact related operation references. Rejected candidates
do not advance the observer. Settlement dates derive from the public start or latest monthly
row using calendar-month clamping, including shortened months.
`expandedPublicCheckpoint(seed, projection)` uses the same FNV-32 public marker
algorithm as `replayMarker(seed, [JSON.stringify(normalizedProjection)])`, with
explicit normalized field order. It is not proof that a save was replayed.

Each accepted operation can emit at most eight causes. The latest 120 causes
retain monotonic IDs; at most 16 effects can be pending and monthly history is
bounded to 60 rows. Current scenarios settle 12 or 36 months. Planned causes stay
immutable when later records mark application, payment or cancellation. Registry
IDs and labels carry stable machine-readable meaning.

Payment causes explain actual monthly flows: both tax flows for revenue, all
seven government outflows for spending, and complete revenue minus spending for
balance. Treasury change additionally includes borrowing minus debt repayment;
public debt change is borrowing minus repayment. Services and approval changes
use basis points. These overlapping explanations must not be summed as separate
ledger entries. History stores complete period totals and opening/closing stocks.

Budget origins distinguish initial scenario framework, approval and provisional
decisions. A newly observed rival administration's budget points to the real
transition operation and its actor; it does not assert a separately simulated
parliamentary vote. Law adoption, effectiveness and crisis promises are distinct
from payment. References may identify relevant budget/law/crisis operations, but
do not attribute a complete shared payment to a law's marginal cost. Emergency
purchases include the aggregate of crisis spending and any fine.

`forecastExpandedChoice(publicProjection, completeCommand, horizonMonths)` reads
only validated public values. It returns exact `estimated` or `unavailable`
records, or `undefined` for invalid input. A currently offered crisis response
has a one-month conditional range from zero to its publicly stated requested
cost; assumptions describe financing limits and the selected response, rather
than total government expenditure or statistical confidence. Unsupported choices
or horizons are explicit. `validateExpandedForecast` checks output against the
same public context. No forecast mutates canonical state or reads randomness,
clock, network or private values.

## Worker transport guard

Worker protocol version remains 1. An `EngineCommand` with type
`expanded-action` has exactly `{schemaVersion, rulesId, action}` as its payload.
The command DTO budget includes the reconstructed `type` field. A separate
transport budget bounds the entire command/request wrapper to 4096 UTF-8 bytes,
depth 10, 160 nodes, 48 total keys, 12 keys per object, 16 array items, and
256 UTF-16 units per header string. JSON escapes and multibyte characters count
toward the byte limit.

Both direct command parsing and request parsing run expanded preflight before
the existing general JSON traversal or clone. Exact wrapper fields prevent an
unbounded extra sibling from bypassing the guard. The bridge validates shape and
resource bounds without importing the engine; domain vocabulary and registered
profile combinations are checked by the engine normalizer. Passing the transport
guard alone does not validate domain availability. The shared handler dispatches
the full normalized DTO to the canonical expanded route.

An accepted response carries exactly one `expanded-command` event with schema 1,
the complete normalized command, operation ID and date. Both adapters correlate
all command fields, the public profile, projection metadata and the six-field
view model before publishing. Private fields, altered echoes and inconsistent
money/date values produce a protocol error and retain the previous view.

Malformed payloads preserve the transport slot. Valid domain rejection consumes
and caches a slot without adding an operation or changing the domain projection.
The 64-entry response cache returns the original response for an identical retry.
Consumed expanded request IDs and idempotency keys remain reserved after response
eviction: an evicted retry returns `DUPLICATE_REQUEST` without another effect.

Expanded public data is bounded before general traversal/clone to 262144 UTF-8
bytes, depth 16, 12000 nodes, 8000 total keys, 64 keys per object, 120 array items,
2500 UTF-16 units per string and 100000 aggregate string/key units. Domain limits
are tighter for new IDs (64), labels (256), pending effects and history. The whole
expanded response has separate limits of 524288 bytes, depth 20, 16000 nodes,
10000 keys and 120000 aggregate string units, with the same per-container limits.
Direct projection parsing and response parsing both run the guard before legacy
general traversal. The larger text bound accommodates unchanged public texts.
The nested `expanded` model is checked against its smaller standalone budget
before any copy or clone of the whole projection or response wrapper. These are
distinct boundaries; the outer application projection is not the standalone v3
model itself. Bridge tests cover exact262144/524288-byte limits and verify that
an oversized nested model is rejected before inspecting unrelated siblings.
The private canonical mechanism has a separate early guard with the standalone
byte/depth/node/key/string bounds above and an array limit of 1000 for cohorts.
The original mechanism validator runs only after this bounded detachment. This
internal allowance does not change the public array limit of 120.

Legacy message types keep their original parser branches and limits. The guard
does not make arbitrary same-origin JavaScript safe: reflective operations on a
Proxy can invoke its traps. It avoids invoking ordinary property getters and
rejects Proxies at the native cloning boundary after bounded inspection.

## Verification

The engine suite checks immutable content hashes, the pinned mechanics closure,
value semantics, origins, transitions, and repeated playback of the four frozen
v2 plans against fixed midgame and terminal public results. Boundary suites cover
direct/enveloped malformed inputs and the separate trusted capability. The
existing compatibility test also preserves old full traces and exact save bytes.

```sh
corepack pnpm --filter @koryto26/engine-core test
corepack pnpm --filter @koryto26/worker-bridge test
corepack pnpm --filter @koryto26/app-integration test
node --experimental-strip-types --test apps/game/src/campaign-compatibility.test.ts
./tools/ci/check-quality.mjs
node tools/release/web-artifact.mjs verify
```

Replay-based expanded saves, CLI routing and UI rendering still require their
own integrated implementation and verification. Structured-clone transport tests
exercise the Worker seam; they are not evidence of real browser acceptance or
production readiness.
