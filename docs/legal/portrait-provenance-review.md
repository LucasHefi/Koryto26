# Portrait provenance and legal-review preparation

This package is a **preparation and evidence-tracking aid, not legal advice**. It does not determine whether a portrait may be used, grant a license, establish consent, resolve privacy obligations, or replace qualified legal review and owner approval.

## Scope

`@koryto26/provenance-review` models a typed checklist for each portrait asset:

- license record and license evidence locator;
- source provenance and explicit transform provenance;
- personal-data/privacy fields;
- retention policy and deletion trigger;
- consent status and basis note;
- legal-review status and reviewer role;
- unresolved owner approvals.

`createProvenanceReviewReport` is deterministic and read-only. It reports missing preparation evidence as `PARTIAL` and unresolved human decisions as `OPEN`. A report with no findings is `PASS` only for checklist completeness; it is not a legal clearance.

Status precedence is:

1. `PARTIAL` — required evidence is missing or malformed;
2. `OPEN` — required human/external decision remains unresolved;
3. `PASS` — the preparation checklist is complete for the supplied record.

The exported fixture is synthetic and test-only. It must not be treated as a real portrait, source, license, consent record, or legal opinion. Production assets require separately verified source records, rights-holder evidence, privacy review, retention decisions, consent analysis where applicable, legal review where needed, and owner approvals.

## Current playable runtime

The current playable `synthetic-mvp-1` scenario does not consume the historical K26-012 research dataset and does not display portraits of real people. Its people, media, polling, parties, and outcomes are explicitly synthetic test data. This lowers the current runtime's content risk, but does not clear any future historical dataset, real-person portrait, production data pack, or distribution license.
