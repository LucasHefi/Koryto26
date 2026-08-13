# RulePack registry

`packages/rulepacks` is the package-local boundary for temporal constitutional and
procedural RulePacks. It does not import the historical-data package, fetch
locators, verify legal truth, or infer missing periods.

## Contract

A registry is a schema-versioned record with:

- `registryId`, registry `version`, and a `dataCutoff`;
- a non-empty `provenance` list;
- one or more versioned `RulePack` records;
- explicit `periods` using **inclusive `validFrom` / exclusive `validTo`**;
- a SHA-256 checksum declaration for the registry and each RulePack.

Each RulePack carries constitutional metadata and one or more procedural rule
metadata records. Every `sourceIds` reference in the pack, constitutional
metadata, and procedural metadata must resolve to a provenance record. Source
metadata is structural provenance only: the loader does not fetch or confirm a
source.

`version` is explicit and validated. Duplicate `(rulePackId, version)` pairs,
duplicate period IDs, duplicate source references, invalid intervals, and any
overlap between periods are rejected. Adjacent periods are valid: the prior
period stops exactly when the next period starts.

## Temporal selection and OPEN

```ts
const registry = loadRulePackRegistry(input)
const selection = selectRulePack(registry, 'YYYY-MM-DD')
```

Selection is fail-closed:

- a period start is included;
- a period end is excluded;
- a date after `dataCutoff` returns `OPEN / AFTER_DATA_CUTOFF`;
- a gap returns `OPEN / NO_COVERING_PERIOD`;
- a declared period without a verified source is represented structurally as
  `status: "OPEN"`, `reason: "NO_VERIFIED_SOURCE"` and never falls back to a
  neighboring or modern RulePack.

The committed fixture is intentionally synthetic only:
`fixture://rulepacks/synthetic`, `sourceKind: generated-test`,
`trust: test-only`, and `evidence: synthetic-test`. It is test evidence, not
historical truth. Periods for which verified sources have not been supplied
remain explicit `OPEN` entries. No real historical period or legal claim is
invented here.

## Deterministic serialization

`serializeRulePackRegistry` first validates the input and then emits canonical
JSON with recursively lexical object-key ordering and stable ordering for
unordered arrays. Procedure `phases` retain their declared order because phase
order is semantic. The output is suitable as deterministic checksum input; the
runtime does not calculate or silently replace the declared checksum.

## Package-local verification

From `packages/rulepacks`:

```bash
npm test
npm run typecheck
```

The test matrix covers inclusive/exclusive temporal boundaries, explicit OPEN
selection, duplicate IDs/versions, overlapping periods, missing provenance,
checksum/version validation, and deterministic serialization under reordered
input. The package is a root workspace member through `packages/*`; it remains
package-local and requires no root/shared/engine/historical-data integration.
