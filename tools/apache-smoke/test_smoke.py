from __future__ import annotations

import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path


MODULE_PATH = Path(__file__).with_name("smoke.py")
SPEC = importlib.util.spec_from_file_location("apache_smoke", MODULE_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Unable to load smoke harness module")
SMOKE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = SMOKE
SPEC.loader.exec_module(SMOKE)


class ApacheSmokeHarnessTests(unittest.TestCase):
    def write_fixture(self, root: Path, index: str, assets: dict[str, str]) -> Path:
        dist = root / "dist"
        dist.mkdir()
        (dist / "index.html").write_text(index, encoding="utf-8")
        for relative_path, content in assets.items():
            asset = dist / relative_path
            asset.parent.mkdir(parents=True, exist_ok=True)
            asset.write_text(content, encoding="utf-8")
        return dist

    def test_relative_assets_and_hash_route_pass_under_subpath(self) -> None:
        with tempfile.TemporaryDirectory(prefix="apache-smoke-test-") as directory:
            root = Path(directory)
            dist = self.write_fixture(
                root,
                """<!doctype html>
<html><head>
<script type=\"module\" src=\"./assets/app.js\"></script>
<link rel=\"stylesheet\" href=\"assets/app.css\">
</head><body></body></html>
""",
                {
                    "assets/app.js": "console.log('ok');",
                    "assets/app.css": "body { color: red; }",
                },
            )

            report = SMOKE.run_smoke(dist, "/game", "#/play")

            self.assertEqual(report.status, "PASS")
            self.assertEqual(report.exit_code, 0)
            self.assertEqual(report.check("INDEX").status, "PASS")
            self.assertEqual(report.check("HASH_ROUTE").status, "PASS")
            self.assertEqual(report.check("asset:assets/app.js").status, "PASS")
            self.assertEqual(report.check("asset:assets/app.css").status, "PASS")

    def test_absolute_root_asset_is_rejected_under_subpath(self) -> None:
        with tempfile.TemporaryDirectory(prefix="apache-smoke-test-") as directory:
            root = Path(directory)
            dist = self.write_fixture(
                root,
                "<script type=\"module\" src=\"/assets/app.js\"></script>",
                {"assets/app.js": "console.log('ok');"},
            )

            report = SMOKE.run_smoke(dist, "/game", "#/play")

            self.assertEqual(report.status, "FAIL")
            self.assertEqual(report.exit_code, 1)
            absolute = [check for check in report.checks if check.code == "ABSOLUTE_ASSET"]
            self.assertEqual(len(absolute), 1)
            self.assertIn("/assets/app.js", absolute[0].detail)

    def test_missing_dist_is_open_and_not_success(self) -> None:
        with tempfile.TemporaryDirectory(prefix="apache-smoke-test-") as directory:
            missing = Path(directory) / "missing-dist"

            report = SMOKE.run_smoke(missing, "/game", "#/play")

            self.assertEqual(report.status, "OPEN")
            self.assertEqual(report.exit_code, 2)
            self.assertEqual(report.checks[0].code, "DIST_MISSING")
            self.assertNotEqual(report.status, "PASS")

    def test_missing_relative_asset_fails_the_http_probe(self) -> None:
        with tempfile.TemporaryDirectory(prefix="apache-smoke-test-") as directory:
            root = Path(directory)
            dist = self.write_fixture(
                root,
                "<script type=\"module\" src=\"assets/missing.js\"></script>",
                {},
            )

            report = SMOKE.run_smoke(dist, "/game", "#/play")

            self.assertEqual(report.status, "FAIL")
            self.assertEqual(report.exit_code, 1)
            missing = [check for check in report.checks if check.code == "ASSET_HTTP"]
            self.assertEqual(len(missing), 1)
            self.assertIn("HTTP 404", missing[0].detail)


if __name__ == "__main__":
    unittest.main()
