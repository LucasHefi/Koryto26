# Historical economy calibration

`@koryto26/economy-calibration` is the package-local boundary for applying dated,
versioned economic calibration parameters. It is deliberately offline: callers
provide a calibration pack and its provenance; the loader does not fetch or
infer sources.

## Pack contract

A pack has `schemaVersion: 1`, `kind: economy-calibration-pack`, a `dataCutoff`,
explicit `sources`, and dated `profiles`. Every profile declares:

- `profileId` — the logical calibration family;
- `version` and `parameterVersion` — explicit versions for audit/replay;
- `validFrom` (inclusive) and optional `validTo` (exclusive);
- numeric `parameters` (multipliers); and
- `sourceIds`, each of which must resolve to a source in the same pack.

Synthetic fixtures must use `sourceKind: generated-test`, `trust: test-only`, and
a `fixture://` locator. They belong in tests only and are not historical truth.

## Date selection and OPEN behavior

Use `loadCalibrationProfile(packInput, asOf, { profileId })` or load once with
`loadCalibrationPack` and call `selectCalibrationProfile`. A date after
`dataCutoff` is `OPEN`. A date covered by no profile is also `OPEN`; the loader
never falls back to a modern profile or another period. `validFrom` is inclusive
and `validTo` is exclusive, so adjacent periods do not overlap at their shared
boundary.

An `OPEN` result carries a stable reason and message. Downstream code must
preserve that status rather than treating missing calibration as calibrated
output.

## Explainability

`explainCalibrationImpact(selection, components)` applies the selected profile's
multipliers to baseline component amounts. Contributions are sorted by
`parameterId` regardless of input object insertion order and include:

- baseline amount;
- selected multiplier;
- calibrated amount; and
- signed delta.

The result also includes base, calibrated, and delta totals plus the selected
profile's provenance. If selection is `OPEN`, explanation remains `OPEN` with
zero contributions. If a component has no selected parameter, explanation is
`OPEN` with `MISSING_PARAMETER`; no implicit factor of `1` is used.

## Provenance and source status

This package records provenance; it does not establish source truth. A future
production pack should replace the generated fixture metadata with reviewed
source records and an explicit acquisition/validation process. Until that
exists, missing calibration or missing source evidence remains an explicit
`OPEN` condition.
