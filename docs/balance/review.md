# Balance review and save migration evidence

## Scope

`@koryto26/balance-review` is a package-local contract for deterministic scenario evaluation reports. The committed fixture is synthetic test data only. It does **not** claim expert review, player research, live telemetry, production balance, or a completed save migration.

The report carries explicit `PASS`, `PARTIAL`, and `OPEN` statuses:

- `PASS`: the package contract has no unresolved findings for the supplied evaluation.
- `PARTIAL`: an executed check has a failure (for example, a failed migration checklist item) or a blocking balance observation.
- `OPEN`: a required human/external gate is unresolved (for example, no named reviewer or approver, or an unexecuted migration rehearsal).

`OPEN` is intentionally fail-closed. It must not be changed to `PASS` by filling a report with synthetic values.

## Report contents

A deterministic report contains:

1. **Score axes** — stable axis IDs (`agency`, `challenge`, `fairness`, `pacing`), bounded scores, weights, rationales, and fixture references.
2. **Replay fixture references** — scenario ID, seed, command hash label, `fixture://` locator, expected outcome, and `synthetic-test` trust.
3. **Balance observations** — deterministic notes with category, severity, and evidence references. A `blocker` observation is `PARTIAL`; watch/info observations remain observations, not approvals.
4. **Expert sign-offs** — named reviewer ID, scope, status, and statement. The synthetic fixture intentionally leaves reviewer IDs and statuses `OPEN`.
5. **Save migration rehearsal** — from/to schema versions, source save fixture, ordered checklist, evidence, overall status, and notes.
6. **Approvals** — explicit balance and save-migration approval records. The synthetic fixture leaves approver IDs and statuses `OPEN`.

The builder sorts all report collections by stable IDs and uses no clock, random ID, network, or insertion-order-dependent behavior. Reordering equivalent input arrays therefore produces the same report.

## Save migration rehearsal checklist

Before treating a save update as complete, replace the synthetic entries with executed evidence for each item:

- read a representative v1 save without mutation;
- preserve scenario state, scores, inventory, and replay seed;
- rerun the migration against v2 and prove idempotence;
- reject a corrupt v1 save without hiding the last valid save;
- record the command/readback and obtain a named reviewer sign-off;
- obtain owner approval for the migration gate.

A failed executed checklist item is `PARTIAL` and emits `SAVE_MIGRATION_REHEARSAL_FAILED`. An unexecuted or unresolved item is `OPEN` and emits `SAVE_MIGRATION_REHEARSAL_OPEN`.

## Verification

Run from the package directory because the root workspace currently registers `apps/*`, not `packages/*`:

```sh
npm run test
npm run typecheck
```

These commands verify the deterministic package contract only. They do not establish expert approval, production calibration, migration safety against real saves, or release readiness.
