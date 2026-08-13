from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

try:
    from .etl import ETLError, InputSpec, canonical_json, normalize_inputs
except ImportError:
    # Direct execution keeps this package self-contained even when the host has a
    # top-level `tools` package installed on sys.path.
    from etl import ETLError, InputSpec, canonical_json, normalize_inputs


ROOT = Path(__file__).resolve().parent
FIXTURE = ROOT / "fixtures" / "snapshot.test-only.json"
FIXTURE_PROVENANCE = ROOT / "fixtures" / "snapshot.provenance.test-only.json"


class EtlContractTests(unittest.TestCase):
    def test_json_normalization_is_sorted_and_preserves_provenance(self) -> None:
        result = normalize_inputs([InputSpec(FIXTURE, FIXTURE_PROVENANCE)])

        self.assertEqual([record["id"] for record in result.normalized["records"]], ["record-a", "record-b"])
        self.assertEqual(
            result.normalized["sources"][0],
            {
                "sourceId": result.normalized["records"][0]["sourceId"],
                "sourceUrl": "https://example.invalid/koryto26/etl-fixture",
                "acquiredAt": "2026-01-01T00:00:00Z",
                "license": "TEST-ONLY",
                "sha256": result.normalized["sources"][0]["sha256"],
            },
        )
        self.assertEqual(result.normalized["records"][0]["fields"]["attributes"], {"b": True})
        self.assertEqual(result.normalized["records"][1]["fields"]["attributes"], {"a": 2, "z": 1})
        self.assertEqual(
            result.manifest["normalizedSha256"],
            hashlib.sha256(canonical_json(result.normalized).encode("utf-8")).hexdigest(),
        )
        self.assertEqual(canonical_json(result.normalized), canonical_json(normalize_inputs([InputSpec(FIXTURE, FIXTURE_PROVENANCE)]).normalized))

    def test_csv_input_is_normalized_with_explicit_provenance(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            raw_path = root / "rows.csv"
            raw_path.write_text("name,id\nBeta,row-2\nAlpha,row-1\n", encoding="utf-8", newline="")
            provenance_path = root / "rows.provenance.json"
            provenance_path.write_text(
                json.dumps(
                    {
                        "sourceUrl": "https://example.invalid/koryto26/csv-fixture",
                        "acquiredAt": "2026-01-02T00:00:00Z",
                        "license": "TEST-ONLY",
                        "sha256": hashlib.sha256(raw_path.read_bytes()).hexdigest(),
                    }
                ),
                encoding="utf-8",
            )

            result = normalize_inputs([InputSpec(raw_path, provenance_path)])

        self.assertEqual([record["id"] for record in result.normalized["records"]], ["row-1", "row-2"])
        self.assertEqual(result.normalized["records"][0]["fields"], {"name": "Alpha"})

    def test_missing_provenance_is_rejected(self) -> None:
        with self.assertRaises(ETLError) as raised:
            normalize_inputs([InputSpec(FIXTURE, None)])

        self.assertEqual(raised.exception.code, "MISSING_PROVENANCE")

    def test_duplicate_ids_are_rejected_across_inputs(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            first = root / "first.json"
            second = root / "second.json"
            first.write_text(json.dumps([{"id": "duplicate", "value": "one"}]), encoding="utf-8")
            second.write_text(json.dumps([{"id": "duplicate", "value": "two"}]), encoding="utf-8")
            specs = [InputSpec(first, self._provenance_for(first, "first")), InputSpec(second, self._provenance_for(second, "second"))]

            with self.assertRaises(ETLError) as raised:
                normalize_inputs(specs)

        self.assertEqual(raised.exception.code, "DUPLICATE_ID")

    def test_cli_emits_deterministic_json_and_manifest(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "normalized.json"
            manifest = Path(directory) / "manifest.json"
            completed = subprocess.run(
                [
                    sys.executable,
                    str(ROOT / "etl.py"),
                    "normalize",
                    "--input",
                    str(FIXTURE),
                    "--provenance",
                    str(FIXTURE_PROVENANCE),
                    "--output",
                    str(output),
                    "--manifest",
                    str(manifest),
                ],
                check=False,
                capture_output=True,
                text=True,
            )

            self.assertEqual(completed.returncode, 0, completed.stderr)
            self.assertTrue(output.exists())
            self.assertTrue(manifest.exists())
            parsed = json.loads(output.read_text(encoding="utf-8"))
            parsed_manifest = json.loads(manifest.read_text(encoding="utf-8"))
            self.assertEqual(parsed["kind"], "normalized-snapshot")
            self.assertEqual(parsed_manifest["recordCount"], 2)

    @staticmethod
    def _provenance_for(raw_path: Path, label: str) -> Path:
        provenance_path = raw_path.with_suffix(f".{label}.provenance.json")
        provenance_path.write_text(
            json.dumps(
                {
                    "sourceUrl": f"https://example.invalid/koryto26/{label}",
                    "acquiredAt": "2026-01-03T00:00:00Z",
                    "license": "TEST-ONLY",
                    "sha256": hashlib.sha256(raw_path.read_bytes()).hexdigest(),
                }
            ),
            encoding="utf-8",
        )
        return provenance_path


if __name__ == "__main__":
    unittest.main()
