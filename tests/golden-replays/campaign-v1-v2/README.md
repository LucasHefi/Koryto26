# Frozen campaign v1/v2 compatibility fixtures

These data preserve the original campaign rules before the K26-039 runtime work.
They were captured once on 10 September 2026 from the accepted K26-040/A source
baseline. All people, parties, choices and outcomes are fictional; provenance is
`simulated`. This archive makes no historical or political accuracy claim.

The origin is seed `260426`, date `1993-02-02`. These are also the original game
save/replay defaults. CLI reports from other origins are not interchangeable with
these browser save files.

| Mode | Rules | Midgame position | Accepted actions, midgame / terminal | Terminal checkpoint |
| --- | --- | --- | --- | --- |
| standard | campaign-1 | Round 2, after settlement | 13 / 30 | MVP-6F8E44F9 |
| mandate | mandate-2 | Month 6, after settlement | 49 / 92 | MVP-E8B7CD12 |
| crisis | mandate-2 | Month 6, after settlement | 53 / 96 | MVP-50B89D92 |
| career | mandate-2 | Month 18, after settlement | 131 / 257 | MVP-B2AC6CEA |
| sandbox | mandate-2 | Month 18, after settlement | 131 / 257 | MVP-567C0890 |

Each mode's JSON contains the explicit accepted plan, the entire canonical trace
(`index`, `intent`, `choice`, `date`, `stateHash`), and two complete public campaign
projections with their UI `GameState`, checkpoint, canonical state hash and save
identity. The midpoint is before communication. `actionCount` counts accepted
actions, so continuation starts at that index in the plan. The terminal position
is after the final election. The standard result also preserves the previously
established votes `[7078, 1455, 1467]`.

The ten `.koryto` files are the exact bytes returned by `GameSaveRuntime.export`,
including their original outer checksum. They have not been pretty-printed or
re-encoded. Save `formatVersion` is 1 and game payload schema is 2 in both rules
generations; the campaign schema and engine/scenario/rule identities distinguish
v1 from v2. Each position records the full identity separately from the state.

`manifest.json` fixes SHA-256 and byte length for all 15 data files. It records
the source fingerprint of all 793 baseline files:
`2f5fc3bf2abbef6824bcb3c1fcc004ec717945a510166307f5e1890ea5598c59`.
The fingerprint uses the algorithm stated in the manifest and includes the
accepted working tree; the Git HEAD alone does not identify that working tree.
Source bytes were checked against this baseline before and after capture.

Action selection used the original CLI's `fictional-public-services-v1` demo
policy only during the one-time capture. The temporary capture script and full
source manifest belong to the external audit evidence, not to this fixture
directory. No generator or demo-policy import participates in the tests.

The permanent gate is `apps/game/src/campaign-compatibility.test.ts`, included in
the existing game test glob. Run it from the repository root:

```sh
node --experimental-strip-types --test apps/game/src/campaign-compatibility.test.ts
```

It checks the pinned manifest and all bytes, replays the frozen actions through
simulation and headless/Worker-handler transports, compares every
canonical hash and both complete projections, and verifies exact exports. Each
save also passes through fresh replay before conditional persistence, closes and
reopens IndexedDB, restores into a fresh runtime and continues the remaining
explicit actions to the fixed ending. Rechecksummed identity, checkpoint and log
tampering must fail while preserving the valid database record and revision.
The existing migration backup stores the incoming document before semantic
validation, even when its format version is already current. A rejected import
therefore replaces that backup with a copy of the incoming document; it is not
a backup of the last valid saved position. The test verifies this behavior
separately from preservation of the valid database position.

These tests use `fake-indexeddb` and the real Dexie repository. The Worker route
uses the real handler with structured message cloning; it is not browser or
device acceptance. Five plans at one seed cover these representative paths,
not every possible old game, action, migration or persistence race. Existing
boundary and concurrency tests remain necessary.

Do not regenerate expectations from a changed engine to make a failing test
pass. Any intentional fixture change needs review of the historical source and
data, an explanation of the compatibility impact, and explicit review of the
manifest hash pinned in the test. Add new scenarios separately when expanding
coverage; preserve these historical observations.
