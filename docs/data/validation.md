# Historical validation report

`@koryto26/historical-validation` is a package-local, framework-free integrity check for normalized historical facts. It consumes JSON-safe `NormalizedFactsPack` values and returns a deterministic `ValidationReport`; it does not fetch sources, repair records, or infer historical truth.

## Checks

The report runs these checks independently and includes a per-check status and finding count:

- **JSON safety** — rejects functions, `undefined`, non-finite numbers, cyclic values, class instances, and other non-JSON-safe input.
- **Input shape** — checks the schema discriminator, required arrays/records, strict unknown-field rejection, IDs, dates, and record-local IDs.
- **Temporal intervals** — validates calendar dates, `end >= start`, observed dates against `dataCutoff`, and observed dates inside a supplied interval. Invalid mandates are excluded from totals.
- **Mandate totals** — compares valid mandate counts per identity with `mandateTotals` and with `declaredMandateTotal`.
- **Source references** — requires every referenced source ID to exist in `sources`, and detects duplicate source declarations/references.
- **Confidence/trust policy** — `confidence: test` requires `trust: test-only`; test-only sources must be `generated-test` sources, and generated-test sources must use `fixture://` locators in fixtures.
- **Duplicate identities** — detects duplicate identity IDs and duplicate canonical names after trimming, lowercasing, and whitespace folding.
- **Cross-pack references** — resolves references against `ValidationOptions.knownPacks` when supplied. Without context, unresolved external references are explicit `OPEN` findings rather than silently passing.

## Report status

- **PASS** — no errors, warnings, or open findings.
- **PARTIAL** — one or more integrity findings were produced. This includes malformed input, invalid intervals, total mismatches, source problems, policy violations, and duplicate identities.
- **OPEN** — no integrity error was found, but at least one requested cross-pack resolution remains unresolved because its context was not supplied.

A report is data, not an exception. Consumers can inspect `findings` by stable machine-readable `code` and JSON-like `path`, or use the aggregate `summary` and `checks` fields.

## Test-only fixture policy

The package test fixture is deliberately synthetic and is not a historical source. It uses a `generated-test` source, `test-only` trust, `test` confidence, and a `fixture://` locator. No production historical data is added by this package.

## Verification

Run from `packages/historical-validation`:

```sh
npm test
npm run typecheck
```

The test suite covers the valid PASS path plus negative paths for invalid intervals, mandate totals, missing/duplicate sources, confidence/trust mismatch, duplicate identities, unresolved and resolved cross-pack references, and non-JSON-safe input.
