# Temporal query package

`@koryto26/temporal-query` is a framework-free TypeScript package for selecting a deterministic historical view at a point in time. It defines its own local `TemporalFact` and does not import `packages/shared` or `packages/historical-data`.

## Temporal semantics

- `validFrom` is **inclusive**.
- `validTo` is **exclusive**. An omitted `validTo` is an open-ended interval.
- A fact is visible at `T0` only when `observedAt <= T0`. This prevents a later observation from leaking into an earlier snapshot, even if its validity interval covers `T0`.
- For one `(subjectId, predicate)`, visible current intervals must not overlap. Adjacent intervals are valid because the previous `validTo` is exclusive.
- The query validates all input facts before selecting visible facts. Duplicate `factId`s and duplicate logical facts are rejected with `TemporalQueryValidationError`.
- Results are sorted by `subjectId`, `predicate`, `validFrom`, `validTo` (open-ended last), `observedAt`, `factId`, and canonical value.

## API

```ts
import {
  createHistoricalSnapshot,
  historicalSnapshotHashInput,
  queryTemporalFacts,
} from '@koryto26/temporal-query'

const current = queryTemporalFacts(facts, '2020-01-01')
const snapshot = createHistoricalSnapshot(facts, '2020-01-01')
const hashInput = historicalSnapshotHashInput(snapshot)
```

`HistoricalSnapshot` is `{ asOf, facts }`. `createHistoricalSnapshot` freezes the result, facts, and JSON values so the point-in-time result cannot be mutated accidentally. `historicalSnapshotHashInput` returns canonical compact JSON with lexical object-key ordering; hash computation remains an adapter concern so this package stays platform-neutral.

Validation errors expose a stable `code` and `path`. Current codes are `INVALID_DATE`, `INVALID_FACT`, `INVALID_INTERVAL`, `INVALID_VALUE`, `DUPLICATE_FACT`, and `OVERLAPPING_FACTS`.

## Focused verification

From this package directory:

```bash
corepack pnpm --filter @koryto26/temporal-query test
corepack pnpm --filter @koryto26/temporal-query typecheck
```

The tests cover interval overlap, inclusive/exclusive boundaries, future observation visibility, duplicate facts, no current fact, deterministic ordering and hash input, and validation code/path behavior.
