# ETL contract for raw snapshots

This package-local ETL foundation turns **explicit local raw snapshots** into deterministic JSON and a manifest. It is intentionally offline: the runtime never downloads URLs, scrapes a website, discovers files, or imports source data from application code.

## Scope and input contract

- Runtime code lives under `tools/etl/` and is invoked with local paths supplied by the caller.
- Accepted raw formats are UTF-8 `.json` and `.csv`.
- JSON may be one record, an array of records, or `{ "records": [...] }`.
- CSV must have a unique header containing `id`.
- Every record requires a non-empty string `id`.
- IDs must be unique across all inputs in one invocation.
- Each raw input must be paired with a provenance sidecar JSON file.
- The sidecar must contain exactly these fields:

```json
{
  "sourceUrl": "https://data.example.test/snapshot",
  "acquiredAt": "2026-01-01T00:00:00Z",
  "license": "CC-BY-4.0",
  "sha256": "<64 lowercase hexadecimal characters>"
}
```

`sha256` is checked against the bytes of the local raw input. `sourceUrl`, `acquiredAt`, and `license` are preserved in the normalized `sources` array; `sourceId` is deterministically derived as `source:<sha256>`.

The implementation rejects missing or invalid provenance, non-local input URLs, hash mismatches, unsupported extensions, malformed records, duplicate IDs, invalid CSV rows, and non-standard/non-finite JSON values.

## Command

Run from the repository root:

```bash
python3 tools/etl/etl.py normalize \
  --input /path/to/snapshot.json \
  --provenance /path/to/snapshot.provenance.json \
  --output /path/to/normalized.json \
  --manifest /path/to/manifest.json
```

Repeat `--input` and `--provenance` in matching positional order for multiple snapshots:

```bash
python3 tools/etl/etl.py normalize \
  --input /data/people.json \
  --provenance /data/people.provenance.json \
  --input /data/offices.csv \
  --provenance /data/offices.provenance.json \
  --output build/normalized.json \
  --manifest build/manifest.json
```

The command exits `0` on success and writes both output files. Contract/input failures are printed to stderr with a stable code and exit `2`. Output directories are created when necessary.

## Deterministic output

The normalized output has this shape:

```json
{
  "kind": "normalized-snapshot",
  "schemaVersion": 1,
  "records": [
    {
      "id": "record-1",
      "sourceId": "source:<sha256>",
      "fields": { "name": "Example" }
    }
  ],
  "sources": [
    {
      "sourceId": "source:<sha256>",
      "sourceUrl": "https://data.example.test/snapshot",
      "acquiredAt": "2026-01-01T00:00:00Z",
      "license": "CC-BY-4.0",
      "sha256": "<sha256>"
    }
  ]
}
```

Records are sorted by `id`, sources by `sourceId`, and object keys are serialized recursively in lexical order with compact UTF-8 JSON. No runtime timestamp, random ID, network response, or source-file import affects the result.

The manifest includes `recordCount`, `sourceCount`, ordered `sourceIds`, and `normalizedSha256`, which is SHA-256 over the canonical normalized JSON bytes (without the trailing output newline):

```json
{
  "kind": "etl-manifest",
  "schemaVersion": 1,
  "recordCount": 1,
  "sourceCount": 1,
  "sourceIds": ["source:<sha256>"],
  "normalizedSha256": "<sha256>"
}
```

## OPEN source acquisition

Acquisition is an **OPEN, human- or pipeline-owned step** outside this runtime:

1. Select an openly accessible source and confirm its URL and license/terms.
2. Acquire a snapshot using an approved external process.
3. Store the exact raw bytes locally; do not modify them after hashing.
4. Record the source URL, UTC acquisition time, license, and SHA-256 in a sidecar.
5. Run this ETL command with both explicit local paths.
6. Review the emitted manifest and retain it with the normalized snapshot.

This tool does not decide whether a source is historically accurate, does not invent facts, and does not verify a license or the truth of the source URL. The provenance fields are an auditable declaration supplied by the acquisition process. `sourceUrl` may point to an open source, but the ETL runtime must still receive a local raw snapshot and never fetch it itself.

The committed fixture `tools/etl/fixtures/snapshot.test-only.json` is intentionally synthetic and marked **test-only**. It is not an OPEN source and must not be used as production data.

## Focused verification

```bash
python3 tools/etl/test_etl.py
```

The tests cover deterministic JSON normalization and provenance preservation, CSV normalization, missing provenance, duplicate IDs, and CLI output/manifest emission. The fixture is synthetic and carries `TEST-ONLY` license metadata.
