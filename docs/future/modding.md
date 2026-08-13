# Modding DSL and Data Studio contract

Status: **INTERNAL CONTRACT — v1 implemented**

This package defines a deliberately limited, data-only modding format for Koryto26. It is an interchange boundary between an internal Data Studio authoring surface and the game/runtime loader. Packs are untrusted JSON data: the validator accepts only an explicit allowlist and returns a deterministic normalized representation.

## Safety boundary

- **No executable expressions:** callbacks, scripts, handlers, formulas, expressions, transforms, functions, and other executable-shaped fields are rejected. There is no `eval`, interpreter, callback registry, plugin hook, or runtime code loading in `packages/modding-dsl`.
- **Fail closed:** unknown fields, unsupported schema versions, invalid IDs/references, non-plain objects, accessors, cycles, non-finite numbers, `undefined`, and malformed JSON are rejected.
- **Bounded input:** the default limits are 64 KiB encoded JSON, depth 8, strings of at most 4 KiB, and collections of at most 256 items. Callers may supply stricter limits; the parser never relaxes the safety boundary accidentally.
- **Provenance required:** every pack carries a source ID, locator, license, and source kind (`authoring`, `community`, or `generated-test`). Provenance is metadata, not a claim that the source has been independently verified.

## v1 envelope

```json
{
  "kind": "koryto-mod-pack",
  "schemaVersion": 1,
  "packId": "pack:example",
  "title": "Example pack",
  "provenance": {
    "sourceId": "source:example-pack",
    "sourceKind": "authoring",
    "locator": "studio://packs/example",
    "license": "CC-BY-4.0"
  },
  "content": {
    "labels": [{ "id": "label:welcome", "locale": "en", "text": "Welcome" }],
    "locations": [{ "id": "location:capital", "name": "Capital", "region": "central", "tags": ["urban"] }],
    "factions": [{ "id": "faction:reformers", "name": "Reformers", "description": "A civic coalition", "tags": ["civic"] }]
  }
}
```

Each content collection has a stable ID and is normalized into deterministic ID order. Tags are deduplicated and sorted. Object keys are recursively sorted for serialization. The canonical string is available through `serializeModPack` and is suitable for stable fixture comparisons or a future content hash.

## Internal Data Studio contract

Data Studio should produce a JSON-compatible object matching the v1 envelope and should display validator errors using their stable `code` and `path` fields. The current package exposes:

- `parseModPack(input)` for an already decoded untrusted value;
- `parseModPackJson(json)` for a JSON string with the byte cap checked before parsing;
- `serializeModPack(pack)` for deterministic normalized JSON;
- `ModdingDslValidationError` for machine-readable validation failures;
- `DEFAULT_MODDING_DSL_LIMITS` and `ModdingDslLimits` for bounded-input configuration.

The parser is pure and does not fetch provenance locators, write files, mutate the input, contact the runtime, or infer missing content. A host can layer editor-specific draft state around the contract, but draft-only fields must be removed before validation/export rather than added to the v1 pack.

## FUTURE / OPEN integration work

The following are intentionally **not implemented** and remain **FUTURE / OPEN**:

1. External editor import/export adapters and a hosted Data Studio UI.
2. Runtime/content-loader integration and compatibility policy for installed packs.
3. Pack signing, trust-store policy, revocation, and provenance retrieval/verification.
4. Asset references, localization catalogs beyond inline labels, and migration tooling for future schema versions.
5. A user-facing diagnostic protocol and editor autocomplete/schema publication.

Those integrations must consume this validated, normalized data boundary. They must not introduce executable mod code or bypass the allowlist, version check, provenance requirement, or size/depth caps.
