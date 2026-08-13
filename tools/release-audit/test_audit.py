from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path


TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from audit import AuditStatus, audit_tree  # noqa: E402


FIXTURES = TOOLS_DIR / "fixtures"


class ReleaseAuditTests(unittest.TestCase):
    def test_current_tree_pwa_public_assets_are_seen_by_release_audit(self) -> None:
        current_root = Path(__file__).resolve().parents[2]
        report = audit_tree(current_root)

        checks = {check.code: check for check in report.gates["pwa"].checks}
        self.assertEqual(checks["BROWSER_MANIFEST"].status, AuditStatus.PASS)
        self.assertEqual(checks["SERVICE_WORKER"].status, AuditStatus.PASS)

    def test_missing_artifact_is_blocked_and_never_local_build_pass(self) -> None:
        report = audit_tree(FIXTURES / "missing-artifact" / "root")

        self.assertEqual(report.status, AuditStatus.BLOCKED)
        self.assertEqual(report.gates["dist_artifact"].status, AuditStatus.BLOCKED)
        self.assertEqual(report.gates["apache"].status, AuditStatus.OPEN)
        self.assertNotEqual(report.gates["dist_artifact"].status, AuditStatus.PASS)
        self.assertTrue(any("missing" in check.detail.lower() for check in report.gates["dist_artifact"].checks))

    def test_stale_provenance_is_open_even_when_dist_files_exist(self) -> None:
        report = audit_tree(FIXTURES / "stale-provenance" / "root")

        self.assertEqual(report.gates["dist_artifact"].status, AuditStatus.OPEN)
        self.assertTrue(any("stale" in check.detail.lower() for check in report.gates["dist_artifact"].checks))
        self.assertFalse(report.claims["production_ready"])
        self.assertFalse(report.claims["local_build_is_production_ready"])

    def test_report_is_json_serializable_and_keeps_gate_statuses(self) -> None:
        report = audit_tree(FIXTURES / "stale-provenance" / "root")
        payload = report.to_dict()

        json.dumps(payload)
        self.assertEqual(payload["schemaVersion"], 1)
        self.assertIn("signing", payload["gates"])
        self.assertIn("updater", payload["gates"])
        self.assertIn("rollback", payload["gates"])
        self.assertIn("checks", payload["gates"]["dist_artifact"])


if __name__ == "__main__":
    unittest.main()
