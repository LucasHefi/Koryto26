# Historical coverage registry

This document defines the offline coverage contract for historical data. The
contract starts **inclusively at `1993-01-01`** and ends **inclusively at the
registry `dataCutoff`**. A registry may not claim dates before the start or after
the cutoff.

The implementation is the framework-free package
`packages/historical-coverage/`. It provides a typed coverage matrix/registry,
point-in-time lookup, deterministic report generation, and explicit gaps.

## Contract

Each registry entry declares:

- an inclusive `range.start`/`range.end` date range;
- `packStatus`: `available`, `partial`, or `missing`;
- `packId` (required for available/partial packs and `null` for a missing pack);
- `sourceCompleteness`: `complete`, `partial`, or `missing`;
- `provenanceCompleteness`: `complete`, `partial`, or `missing`.

Entries are sorted by date and overlapping ranges are rejected. The registry
does not infer facts, fill gaps, fetch sources, or convert an absent pack into a
synthetic historical record.

`queryCoverage(registry, date)` returns `PASS` only when the date is inside the
contract and its entry has an available pack with complete sources and complete
provenance. It returns `OPEN` with a typed gap for:

- `UNSUPPORTED_DATE` — outside `1993-01-01..dataCutoff`;
- `UNMAPPED_DATE` — inside the contract but no matrix entry maps the date;
- `MISSING_PACK` — an entry explicitly has no pack.

Partial packs or incomplete sources/provenance are reported as `PARTIAL` with
`PARTIAL_PACK`, `INCOMPLETE_SOURCES`, or `INCOMPLETE_PROVENANCE`. The complete
report is produced by `buildCoverageReport`; entries and gaps use stable date,
code, and ID ordering so equivalent input order produces identical output.

## OPEN source acquisition

Source acquisition is intentionally **OPEN** and is not performed by this
package. A human-owned or pipeline-owned acquisition step must:

1. select an authoritative public source for the requested historical domain;
2. acquire the exact source bytes outside the runtime package;
3. record the source URL/locator, acquisition timestamp, license, and usage
   terms in a provenance record;
4. calculate and retain a SHA-256 for the acquired bytes;
5. normalize only verified local input into a versioned pack;
6. update the corresponding registry entry's pack status and source/provenance
   completeness only when that evidence exists.

Until those steps are complete, the registry must remain `OPEN` or `PARTIAL`.
This package performs no live scraping and does not assert that any historical
record is true merely because a date is within the supported range.

## Test-only fixture policy

The package tests use IDs prefixed with `fixture:` and synthetic coverage rows
only to exercise boundaries and reporting. They are not historical records,
not source evidence, and not production packs. No real historical names,
results, or claims are added to make a test pass.

## Verification

From the package directory:

```sh
npm test
npm run typecheck
```

The test matrix covers the inclusive `1993-01-01` start, inclusive cutoff,
unsupported dates, missing packs, and deterministic report output.
