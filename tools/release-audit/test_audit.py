from __future__ import annotations

import json
import sys
import tempfile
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

    def test_current_tree_release_controls_ignore_generated_android_assets(self) -> None:
        current_root = Path(__file__).resolve().parents[2]
        report = audit_tree(current_root)

        paths = [
            path
            for gate_name in ("signing", "updater", "rollback")
            for check in report.gates[gate_name].checks
            for path in check.paths
        ]
        self.assertFalse(any("/build/" in path for path in paths))
        self.assertFalse(any("android/app/src/main/assets/" in path for path in paths))
        self.assertFalse(any("capacitor-cordova-android-plugins/" in path for path in paths))

    def test_current_tree_has_a_manual_verified_release_candidate_workflow(self) -> None:
        current_root = Path(__file__).resolve().parents[2]
        report = audit_tree(current_root)
        checks = {check.code: check for check in report.gates["ci"].checks}

        self.assertEqual(checks["CI_RELEASE_WORKFLOW"].status, AuditStatus.PASS)
        self.assertEqual(checks["CI_RELEASE_COVERAGE"].status, AuditStatus.PASS)

    def test_private_internal_packages_do_not_create_a_publishable_version_claim(self) -> None:
        current_root = Path(__file__).resolve().parents[2]
        report = audit_tree(current_root)
        checks = {check.code: check for check in report.gates["versions"].checks}

        self.assertEqual(checks["PRIVATE_PACKAGE_VERSION_SCOPE"].status, AuditStatus.PASS)
        self.assertNotIn("PACKAGE_VERSION_SCOPE", checks)

    def test_debug_android_outputs_are_not_claimed_as_release_artifacts(self) -> None:
        current_root = Path(__file__).resolve().parents[2]
        report = audit_tree(current_root)

        self.assertTrue(report.claims["android_artifact_present"])
        self.assertFalse(report.claims["android_release_artifact"])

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

    def test_strong_provenance_cannot_pass_with_empty_inventories(self) -> None:
        with tempfile.TemporaryDirectory(prefix="koryto26-audit-") as directory:
            root = Path(directory)
            required = {
                "package.json": "{}\n",
                "pnpm-lock.yaml": "lockfileVersion: 9\n",
                "pnpm-workspace.yaml": "packages: []\n",
                "apps/game/index.html": "<main></main>\n",
                "apps/game/package.json": "{}\n",
                "apps/game/tsconfig.json": "{}\n",
                "apps/game/vite.config.ts": "export default { base: './' }\n",
                "tools/release/web-artifact.mjs": "export const fixture = true\n",
                "apps/game/dist/index.html": "<main></main>\n",
                "apps/game/dist/app.js": "console.log('fixture')\n",
            }
            for relative, contents in required.items():
                target = root / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(contents, encoding="utf-8")
            provenance = {
                "schemaVersion": 1,
                "artifactType": "koryto26-web-dist",
                "sourceDigest": "0" * 64,
                "source": {"digestAlgorithm": "sha256", "digest": "0" * 64, "files": []},
                "artifact": {"digestAlgorithm": "sha256", "digest": "0" * 64, "files": []},
            }
            (root / "apps/game/dist/provenance.json").write_text(json.dumps(provenance), encoding="utf-8")

            report = audit_tree(root)
            checks = {check.code: check for check in report.gates["dist_artifact"].checks}
            self.assertEqual(checks["PROVENANCE_MISMATCH"].status, AuditStatus.OPEN)
            self.assertFalse(report.claims["web_artifact_provenance"])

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
