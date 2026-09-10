#!/usr/bin/env python3
"""Fail-closed validation for the source-grounded Czech politics dataset."""

from __future__ import annotations

import json
import sys
from datetime import date
from pathlib import Path
from typing import Any, NoReturn

ROOT = Path(__file__).resolve().parent
MANIFEST_PATH = ROOT / "manifest.json"
SOURCES_PATH = ROOT / "sources.jsonl"
JSONL_FILES = [
    "people.jsonl",
    "roles.jsonl",
    "governments.jsonl",
    "government-programs.jsonl",
    "elections.jsonl",
    "election-results.jsonl",
    "parties.jsonl",
    "party-leadership.jsonl",
    "party-programs.jsonl",
    "positions.jsonl",
    "business-interests.jsonl",
    "public-events.jsonl",
]


def fail(message: str) -> NoReturn:
    raise ValueError(message)


def read_json(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as handle:
        value = json.load(handle)
    if not isinstance(value, dict):
        fail(f"{path.name}: expected JSON object")
    return value


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open(encoding="utf-8") as handle:
        for line_number, raw in enumerate(handle, 1):
            if not raw.strip():
                continue
            try:
                value: Any = json.loads(raw)
            except json.JSONDecodeError as exc:
                fail(f"{path.name}:{line_number}: invalid JSON: {exc.msg}")
            if not isinstance(value, dict):
                fail(f"{path.name}:{line_number}: expected JSON object")
            rows.append(value)
    return rows


def valid_iso_date(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    try:
        date.fromisoformat(value[:10])
    except ValueError:
        return False
    return True


def main() -> int:
    manifest = read_json(MANIFEST_PATH)
    if manifest.get("schemaVersion") != 1:
        fail("manifest: unsupported schemaVersion")
    cutoff = manifest.get("dataCutoff")
    if not valid_iso_date(cutoff):
        fail("manifest: dataCutoff must be an ISO date")
    assert isinstance(cutoff, str)

    sources = read_jsonl(SOURCES_PATH)
    source_ids: set[str] = set()
    for row in sources:
        source_id = row.get("sourceId")
        if not isinstance(source_id, str) or not source_id.strip():
            fail("sources.jsonl: every source needs a non-empty sourceId")
        assert isinstance(source_id, str)
        if source_id in source_ids:
            fail(f"sources.jsonl: duplicate sourceId {source_id}")
        source_ids.add(source_id)
        if not isinstance(row.get("url"), str) or not row["url"].startswith(("https://", "http://")):
            fail(f"sources.jsonl:{source_id}: url must be http(s)")
        if not valid_iso_date(row.get("retrievedAt")):
            fail(f"sources.jsonl:{source_id}: retrievedAt must be an ISO date")

    ids_by_file: dict[str, set[str]] = {}
    all_rows: dict[str, list[dict[str, Any]]] = {}
    for filename in JSONL_FILES:
        path = ROOT / filename
        if not path.exists():
            fail(f"missing data file: {filename}")
        rows = read_jsonl(path)
        all_rows[filename] = rows
        id_set: set[str] = set()
        for row in rows:
            record_id = row.get("id")
            if not isinstance(record_id, str) or not record_id.strip():
                fail(f"{filename}: every row needs a non-empty id")
            assert isinstance(record_id, str)
            if record_id in id_set:
                fail(f"{filename}: duplicate id {record_id}")
            id_set.add(record_id)
            truth = row.get("truth")
            if truth not in {"historical_fact", "derived", "reported_claim", "open"}:
                fail(f"{filename}:{record_id}: invalid truth label")
            row_sources = row.get("sourceIds")
            if not isinstance(row_sources, list) or not row_sources:
                fail(f"{filename}:{record_id}: sourceIds must be a non-empty list")
            assert isinstance(row_sources, list)
            missing = [source for source in row_sources if source not in source_ids]
            if missing:
                fail(f"{filename}:{record_id}: unknown sourceIds {missing}")
            for field in ("validFrom", "validTo", "observedAt", "date"):
                if field in row and row[field] is not None and not valid_iso_date(row[field]):
                    fail(f"{filename}:{record_id}: {field} must be an ISO date")
            if row.get("validFrom") and row.get("validTo") and row["validTo"] < row["validFrom"]:
                fail(f"{filename}:{record_id}: validTo precedes validFrom")
            for field in ("validFrom", "validTo", "observedAt", "date"):
                if row.get(field) and row[field] > cutoff:
                    fail(f"{filename}:{record_id}: {field} is after dataCutoff {cutoff}")
        ids_by_file[filename] = id_set

    person_ids = ids_by_file["people.jsonl"]
    event_ids = ids_by_file["elections.jsonl"]
    for row in all_rows["roles.jsonl"]:
        if row.get("personId") not in person_ids:
            fail(f"roles.jsonl:{row['id']}: unknown personId")
    for row in all_rows["election-results.jsonl"]:
        if row.get("electionId") not in event_ids:
            fail(f"election-results.jsonl:{row['id']}: unknown electionId")

    manifest_sources = manifest.get("sourceIds")
    if not isinstance(manifest_sources, list) or set(manifest_sources) != source_ids:
        fail("manifest.sourceIds must exactly match sources.jsonl")

    print(
        "DATASET_VALIDATION_PASS "
        f"sources={len(sources)} "
        + " ".join(f"{name}={len(rows)}" for name, rows in all_rows.items())
        + f" cutoff={cutoff}"
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"DATASET_VALIDATION_FAIL: {exc}", file=sys.stderr)
        raise SystemExit(1)
