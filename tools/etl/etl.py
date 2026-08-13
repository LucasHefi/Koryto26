from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Sequence
from urllib.parse import urlparse


SCHEMA_VERSION = 1
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_UTC_INSTANT_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$"
)


class ETLError(ValueError):
    """A deterministic, user-facing ETL contract failure."""

    def __init__(self, code: str, message: str, path: str | None = None) -> None:
        location = f" ({path})" if path else ""
        super().__init__(f"[{code}] {message}{location}")
        self.code = code
        self.path = path
        self.message = message


@dataclass(frozen=True)
class InputSpec:
    """One explicit local raw snapshot and its required provenance sidecar."""

    raw_path: Path
    provenance_path: Path | None


@dataclass(frozen=True)
class NormalizationResult:
    normalized: dict[str, Any]
    manifest: dict[str, Any]


def canonical_json(value: Any) -> str:
    """Serialize JSON with recursively sorted keys and stable separators."""

    try:
        return json.dumps(
            value,
            ensure_ascii=False,
            allow_nan=False,
            sort_keys=True,
            separators=(",", ":"),
        )
    except (TypeError, ValueError) as error:
        raise ETLError("INVALID_JSON", "Value cannot be represented as strict JSON.") from error


def normalize_inputs(specs: Sequence[InputSpec]) -> NormalizationResult:
    """Read explicit local JSON/CSV inputs and return deterministic normalized data."""

    if not specs:
        raise ETLError("NO_INPUTS", "At least one raw input is required.")

    records: list[dict[str, Any]] = []
    sources: list[dict[str, str]] = []
    seen_ids: dict[str, str] = {}
    seen_sources: dict[str, dict[str, str]] = {}

    for index, spec in enumerate(specs):
        raw_path = _local_file(spec.raw_path, "raw input")
        if spec.provenance_path is None:
            raise ETLError("MISSING_PROVENANCE", "Every raw input requires a provenance sidecar.", str(raw_path))
        provenance_path = _local_file(spec.provenance_path, "provenance")
        source = _read_provenance(provenance_path, raw_path)
        source_id = f"source:{source['sha256']}"
        source = {"sourceId": source_id, **source}

        previous = seen_sources.get(source_id)
        if previous is not None and previous != source:
            raise ETLError(
                "CONFLICTING_PROVENANCE",
                "The same raw hash was supplied with different provenance metadata.",
                str(provenance_path),
            )
        if previous is None:
            seen_sources[source_id] = source
            sources.append(source)

        for record_index, raw_record in enumerate(_read_raw_records(raw_path)):
            record_id = _record_id(raw_record, f"{raw_path}[{record_index}]")
            previous_source = seen_ids.get(record_id)
            if previous_source is not None:
                raise ETLError(
                    "DUPLICATE_ID",
                    f"Record id {record_id!r} occurs more than once.",
                    f"{raw_path}[{record_index}].id (previous source {previous_source})",
                )
            seen_ids[record_id] = source_id
            fields = {key: raw_record[key] for key in raw_record if key != "id"}
            _assert_strict_json(fields, f"{raw_path}[{record_index}]")
            records.append({"id": record_id, "sourceId": source_id, "fields": fields})

        if not records and index == len(specs) - 1:
            # Empty snapshots are valid, but malformed/empty CSVs are caught by their parser.
            pass

    records.sort(key=lambda record: record["id"])
    sources.sort(key=lambda source: source["sourceId"])
    normalized: dict[str, Any] = {
        "kind": "normalized-snapshot",
        "schemaVersion": SCHEMA_VERSION,
        "records": records,
        "sources": sources,
    }
    normalized_hash = _sha256_bytes(canonical_json(normalized).encode("utf-8"))
    manifest: dict[str, Any] = {
        "kind": "etl-manifest",
        "schemaVersion": SCHEMA_VERSION,
        "recordCount": len(records),
        "sourceCount": len(sources),
        "sourceIds": [source["sourceId"] for source in sources],
        "normalizedSha256": normalized_hash,
    }
    return NormalizationResult(normalized=normalized, manifest=manifest)


def _local_file(value: Path, label: str) -> Path:
    path = Path(value)
    if "://" in str(value):
        raise ETLError("INPUT_NOT_LOCAL", f"{label.capitalize()} must be a local path, not a URL.", str(value))
    if not path.exists():
        raise ETLError("INPUT_NOT_FOUND", f"{label.capitalize()} does not exist.", str(path))
    if not path.is_file():
        raise ETLError("INPUT_NOT_FILE", f"{label.capitalize()} must be a regular file.", str(path))
    return path


def _read_provenance(provenance_path: Path, raw_path: Path) -> dict[str, str]:
    value = _read_json(provenance_path)
    if not isinstance(value, dict):
        raise ETLError("INVALID_PROVENANCE", "Provenance must be a JSON object.", str(provenance_path))
    required = {"sourceUrl", "acquiredAt", "license", "sha256"}
    if set(value) != required:
        missing = sorted(required - set(value))
        extra = sorted(set(value) - required)
        detail = []
        if missing:
            detail.append(f"missing {', '.join(missing)}")
        if extra:
            detail.append(f"unexpected {', '.join(extra)}")
        raise ETLError("INVALID_PROVENANCE", f"Provenance metadata must contain exactly: {', '.join(sorted(required))} ({'; '.join(detail)}).", str(provenance_path))

    source_url = value["sourceUrl"]
    acquired_at = value["acquiredAt"]
    license_name = value["license"]
    declared_hash = value["sha256"]
    if not isinstance(source_url, str) or not _is_http_url(source_url):
        raise ETLError("INVALID_PROVENANCE", "sourceUrl must be an http(s) URL.", f"{provenance_path}.sourceUrl")
    if not isinstance(acquired_at, str) or not _is_utc_instant(acquired_at):
        raise ETLError("INVALID_PROVENANCE", "acquiredAt must be an RFC 3339 UTC instant.", f"{provenance_path}.acquiredAt")
    if not isinstance(license_name, str) or not license_name.strip():
        raise ETLError("INVALID_PROVENANCE", "license must be a non-empty string.", f"{provenance_path}.license")
    if not isinstance(declared_hash, str) or not _SHA256_RE.fullmatch(declared_hash):
        raise ETLError("INVALID_PROVENANCE", "sha256 must be 64 lowercase hexadecimal characters.", f"{provenance_path}.sha256")

    actual_hash = _sha256_bytes(raw_path.read_bytes())
    if actual_hash != declared_hash:
        raise ETLError(
            "HASH_MISMATCH",
            f"Provenance sha256 does not match raw input (declared {declared_hash}, actual {actual_hash}).",
            str(raw_path),
        )
    return {
        "sourceUrl": source_url,
        "acquiredAt": acquired_at,
        "license": license_name,
        "sha256": declared_hash,
    }


def _read_raw_records(raw_path: Path) -> list[dict[str, Any]]:
    suffix = raw_path.suffix.lower()
    if suffix == ".json":
        value = _read_json(raw_path)
        if isinstance(value, list):
            records = value
        elif isinstance(value, dict) and set(value) == {"records"} and isinstance(value["records"], list):
            records = value["records"]
        elif isinstance(value, dict) and "id" in value:
            records = [value]
        else:
            raise ETLError("INVALID_INPUT", "JSON input must be a record, an array of records, or an object with a records array.", str(raw_path))
        output: list[dict[str, Any]] = []
        for index, record in enumerate(records):
            if not isinstance(record, dict):
                raise ETLError("INVALID_INPUT", "Each JSON record must be an object.", f"{raw_path}[{index}]")
            output.append(record)
        return output
    if suffix == ".csv":
        return _read_csv_records(raw_path)
    raise ETLError("UNSUPPORTED_INPUT", "Raw input must use a .json or .csv extension.", str(raw_path))


def _read_csv_records(raw_path: Path) -> list[dict[str, str]]:
    try:
        with raw_path.open("r", encoding="utf-8", newline="") as handle:
            reader = csv.DictReader(handle)
            fieldnames = reader.fieldnames
            if not fieldnames or any(name is None or not name.strip() for name in fieldnames):
                raise ETLError("INVALID_INPUT", "CSV input must have a non-empty header.", str(raw_path))
            if len(set(fieldnames)) != len(fieldnames):
                raise ETLError("INVALID_INPUT", "CSV header names must be unique.", str(raw_path))
            if "id" not in fieldnames:
                raise ETLError("INVALID_INPUT", "CSV input must contain an id column.", str(raw_path))
            records: list[dict[str, str]] = []
            for index, row in enumerate(reader):
                if None in row or any(value is None for value in row.values()):
                    raise ETLError("INVALID_INPUT", "CSV rows must have exactly one value per header.", f"{raw_path}[{index + 1}]")
                records.append({key: row[key] for key in fieldnames})  # type: ignore[index]
            return records
    except UnicodeDecodeError as error:
        raise ETLError("INVALID_INPUT", "Raw input must be UTF-8 encoded.", str(raw_path)) from error


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"), parse_constant=_reject_json_constant)
    except ETLError:
        raise
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ETLError("INVALID_JSON", "Input is not valid UTF-8 JSON.", str(path)) from error


def _reject_json_constant(value: str) -> Any:
    raise ETLError("INVALID_JSON", f"Non-standard JSON constant {value} is not allowed.")


def _record_id(record: dict[str, Any], path: str) -> str:
    if "id" not in record or not isinstance(record["id"], str) or not record["id"].strip():
        raise ETLError("INVALID_RECORD", "Each record requires a non-empty string id.", f"{path}.id")
    return record["id"]


def _assert_strict_json(value: Any, path: str) -> None:
    if value is None or isinstance(value, (str, bool, int)):
        return
    if isinstance(value, float):
        if not _is_finite(value):
            raise ETLError("INVALID_JSON", "JSON numbers must be finite.", path)
        return
    if isinstance(value, list):
        for index, item in enumerate(value):
            _assert_strict_json(item, f"{path}[{index}]")
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise ETLError("INVALID_JSON", "JSON object keys must be strings.", path)
            _assert_strict_json(item, f"{path}.{key}")
        return
    raise ETLError("INVALID_JSON", "Value is not JSON-safe.", path)


def _is_finite(value: float) -> bool:
    return value == value and value not in (float("inf"), float("-inf"))


def _is_http_url(value: str) -> bool:
    parsed = urlparse(value)
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def _is_utc_instant(value: str) -> bool:
    if not _UTC_INSTANT_RE.fullmatch(value):
        return False
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return False
    return True


def _sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def _write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(canonical_json(value) + "\n", encoding="utf-8", newline="\n")


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Normalize explicit local JSON/CSV raw snapshots with provenance.")
    subparsers = parser.add_subparsers(dest="command", required=True)
    normalize = subparsers.add_parser("normalize", help="normalize raw inputs and emit JSON plus a manifest")
    normalize.add_argument("--input", action="append", required=True, metavar="PATH", help="local .json or .csv raw snapshot; repeat per input")
    normalize.add_argument("--provenance", action="append", default=[], metavar="PATH", help="JSON provenance sidecar paired by position with --input")
    normalize.add_argument("--output", required=True, metavar="PATH", help="normalized JSON output path")
    normalize.add_argument("--manifest", required=True, metavar="PATH", help="manifest JSON output path")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    if args.command != "normalize":
        parser.error("unknown command")
    if len(args.provenance) > len(args.input):
        print("[INVALID_ARGUMENT] More provenance paths than input paths.", file=sys.stderr)
        return 2
    specs = [
        InputSpec(Path(raw), Path(args.provenance[index]) if index < len(args.provenance) else None)
        for index, raw in enumerate(args.input)
    ]
    try:
        result = normalize_inputs(specs)
        _write_json(Path(args.output), result.normalized)
        _write_json(Path(args.manifest), result.manifest)
    except ETLError as error:
        print(str(error), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
