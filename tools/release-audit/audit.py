#!/usr/bin/env python3
"""Read-only release readiness audit for the current Koryto26 tree.

The audit intentionally inspects repository files only. It never installs
packages, runs a build, invokes Gradle/Capacitor, contacts Apache, or mutates
artifacts. A local dist is evidence of file presence, not production readiness;
release provenance and external/runtime controls stay separate gates.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from typing import Any, Iterable


class AuditStatus(str, Enum):
    PASS = "PASS"
    PARTIAL = "PARTIAL"
    OPEN = "OPEN"
    BLOCKED = "BLOCKED"


_STATUS_PRIORITY = {
    AuditStatus.PASS: 0,
    AuditStatus.PARTIAL: 1,
    AuditStatus.OPEN: 2,
    AuditStatus.BLOCKED: 3,
}


@dataclass(frozen=True)
class Check:
    code: str
    status: AuditStatus
    detail: str
    paths: tuple[str, ...] = ()


@dataclass
class Gate:
    status: AuditStatus
    summary: str
    checks: list[Check] = field(default_factory=list)

    def add(self, code: str, status: AuditStatus, detail: str, *paths: str) -> None:
        self.checks.append(Check(code, status, detail, tuple(paths)))
        if _STATUS_PRIORITY[status] > _STATUS_PRIORITY[self.status]:
            self.status = status


@dataclass
class AuditReport:
    root: str
    schema_version: int
    status: AuditStatus
    gates: dict[str, Gate]
    claims: dict[str, bool]
    notes: list[str]

    def to_dict(self) -> dict[str, Any]:
        def encode(value: Any) -> Any:
            if isinstance(value, Enum):
                return value.value
            if isinstance(value, tuple):
                return list(value)
            if isinstance(value, list):
                return [encode(item) for item in value]
            if isinstance(value, dict):
                return {key: encode(item) for key, item in value.items()}
            if hasattr(value, "__dataclass_fields__"):
                return {key: encode(item) for key, item in asdict(value).items()}
            return value

        return encode(
            {
                "schemaVersion": self.schema_version,
                "root": self.root,
                "status": self.status,
                "gates": self.gates,
                "claims": self.claims,
                "notes": self.notes,
            }
        )

    def render(self) -> str:
        lines = [f"RELEASE_READINESS status={self.status.value}", f"root={self.root}"]
        for name, gate in self.gates.items():
            lines.append(f"{gate.status.value:8} {name}: {gate.summary}")
            for check in gate.checks:
                suffix = f" [{', '.join(check.paths)}]" if check.paths else ""
                lines.append(f"  {check.status.value:8} {check.code}: {check.detail}{suffix}")
        for note in self.notes:
            lines.append(f"NOTE     {note}")
        return "\n".join(lines)


def _read_json(path: Path) -> dict[str, Any] | None:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        return None
    return value if isinstance(value, dict) else None


def _relative(root: Path, path: Path) -> str:
    try:
        return path.relative_to(root).as_posix()
    except ValueError:
        return path.as_posix()


def _iter_files(root: Path, paths: Iterable[Path]) -> Iterable[Path]:
    excluded = {"node_modules", ".git", ".vite", "build", "dist", "coverage", ".cache"}
    generated_android_roots = (
        root / "packages/capacitor-shell/android/app/src/main/assets",
        root / "packages/capacitor-shell/android/capacitor-cordova-android-plugins",
    )
    for base in paths:
        if base.is_file():
            yield base
        elif base.is_dir():
            for candidate in base.rglob("*"):
                if (
                    candidate.is_file()
                    and not any(part in excluded for part in candidate.parts)
                    and not any(candidate.is_relative_to(generated) for generated in generated_android_roots)
                ):
                    yield candidate


def _text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return ""


def _has_any_file(root: Path, names: Iterable[str]) -> list[Path]:
    wanted = set(names)
    return [path for path in _iter_files(root, [root]) if path.name in wanted]


def _parse_time(value: Any) -> float | None:
    if isinstance(value, (int, float)):
        return float(value)
    if not isinstance(value, str):
        return None
    candidate = value.strip()
    if not candidate:
        return None
    try:
        return float(candidate)
    except ValueError:
        pass
    try:
        normalized = candidate.replace("Z", "+00:00")
        parsed = datetime.fromisoformat(normalized)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.timestamp()
    except ValueError:
        return None


def _newest_mtime(paths: Iterable[Path]) -> tuple[float | None, Path | None]:
    newest: tuple[float | None, Path | None] = (None, None)
    for path in paths:
        try:
            mtime = path.stat().st_mtime
        except OSError:
            continue
        if newest[0] is None or mtime > newest[0]:
            newest = (mtime, path)
    return newest


def _gate_manifests(root: Path) -> Gate:
    gate = Gate(AuditStatus.PASS, "release manifests and canonical scripts inspected")
    root_manifest = root / "package.json"
    app_manifest = root / "apps/game/package.json"
    manifests: list[tuple[Path, dict[str, Any] | None]] = [
        (root_manifest, _read_json(root_manifest)),
        (app_manifest, _read_json(app_manifest)),
    ]
    for path, manifest in manifests:
        rel = _relative(root, path)
        if manifest is None:
            gate.add("MANIFEST_MISSING_OR_INVALID", AuditStatus.BLOCKED, "manifest is missing or invalid JSON", rel)
            continue
        gate.add("MANIFEST_PRESENT", AuditStatus.PASS, "manifest parsed", rel)
        scripts = manifest.get("scripts")
        if not isinstance(scripts, dict):
            gate.add("SCRIPTS_MISSING", AuditStatus.BLOCKED, "scripts object is missing", rel)
        else:
            required = {"build", "test", "typecheck"}
            missing = sorted(required - set(scripts))
            if missing and path == root_manifest:
                gate.add("ROOT_SCRIPTS_INCOMPLETE", AuditStatus.PARTIAL, f"missing root scripts: {', '.join(missing)}", rel)
            elif missing:
                gate.add("APP_SCRIPTS_INCOMPLETE", AuditStatus.PARTIAL, f"missing app scripts: {', '.join(missing)}", rel)
            else:
                gate.add("CANONICAL_SCRIPTS", AuditStatus.PASS, "build, test, and typecheck scripts are declared", rel)
        if path == root_manifest:
            manager = manifest.get("packageManager")
            if isinstance(manager, str) and manager:
                gate.add("PACKAGE_MANAGER_PIN", AuditStatus.PASS, manager, rel)
            else:
                gate.add("PACKAGE_MANAGER_PIN", AuditStatus.PARTIAL, "package manager is not pinned", rel)
            scripts_text = json.dumps(manifest.get("scripts", {}))
            if "npx" in scripts_text and "--yes" in scripts_text:
                gate.add("NETWORKED_WRAPPER", AuditStatus.PARTIAL, "root scripts invoke npx --yes; this is not a frozen, offline release command", rel)
    lockfile = root / "pnpm-lock.yaml"
    if lockfile.is_file():
        gate.add("LOCKFILE", AuditStatus.PASS, "pnpm lockfile is present", _relative(root, lockfile))
    else:
        gate.add("LOCKFILE", AuditStatus.PARTIAL, "pnpm lockfile is absent; frozen dependency provenance cannot be proven", "pnpm-lock.yaml")
    return gate


def _gate_ci(root: Path) -> Gate:
    gate = Gate(AuditStatus.PASS, "current-tree quality and release-candidate workflows inspected")
    workflow_dir = root / ".github/workflows"
    workflows = sorted(workflow_dir.glob("*")) if workflow_dir.is_dir() else []
    workflow_files = [path for path in workflows if path.is_file() and path.suffix in {".yml", ".yaml"}]
    if not workflow_files:
        gate.add("CI_WORKFLOW_MISSING", AuditStatus.BLOCKED, "no CI workflow file is present", ".github/workflows")
        return gate
    gate.add("CI_WORKFLOW_PRESENT", AuditStatus.PASS, f"{len(workflow_files)} workflow file(s) present", *[_relative(root, p) for p in workflow_files])
    quality = [p for p in workflow_files if "quality" in p.name.lower() or "check" in p.name.lower()]
    if quality:
        text = "\n".join(_text(path) for path in quality)
        if "pnpm install --frozen-lockfile" in text or "pnpm install" in text and "frozen" in text:
            gate.add("CI_LOCKED_INSTALL", AuditStatus.PASS, "quality workflow contains a frozen install", *[_relative(root, p) for p in quality])
        else:
            gate.add("CI_LOCKED_INSTALL", AuditStatus.PARTIAL, "quality workflow does not visibly use a frozen lockfile install", *[_relative(root, p) for p in quality])
    else:
        gate.add("CI_QUALITY_WORKFLOW", AuditStatus.PARTIAL, "no quality/check workflow name was found", ".github/workflows")
    release = [p for p in workflow_files if any(token in p.name.lower() for token in ("release", "deploy", "android", "package"))]
    if not release:
        gate.add("CI_RELEASE_WORKFLOW", AuditStatus.PARTIAL, "no release/package/deploy workflow is present", ".github/workflows")
        gate.add("CI_RELEASE_COVERAGE", AuditStatus.PARTIAL, "no workflow builds and retains a release candidate artifact", ".github/workflows")
    else:
        release_text = "\n".join(_text(path) for path in release)
        release_paths = [_relative(root, path) for path in release]
        gate.add("CI_RELEASE_WORKFLOW", AuditStatus.PASS, "release/package workflow is present", *release_paths)
        required_markers = ("workflow_dispatch", "release:web:verify", "upload-artifact@", "apps/game/dist")
        missing = [marker for marker in required_markers if marker not in release_text]
        if missing:
            gate.add("CI_RELEASE_COVERAGE", AuditStatus.PARTIAL, "release workflow is missing: " + ", ".join(missing), *release_paths)
        else:
            gate.add("CI_RELEASE_COVERAGE", AuditStatus.PASS, "manual workflow verifies provenance and retains the web candidate without deploying it", *release_paths)
    return gate


def _gate_versions(root: Path) -> Gate:
    gate = Gate(AuditStatus.PASS, "application version values are coherent where release metadata exists")
    values: dict[str, str] = {}
    for path in [root / "package.json", root / "apps/game/package.json"]:
        manifest = _read_json(path)
        if isinstance(manifest, dict) and isinstance(manifest.get("version"), str):
            values[_relative(root, path)] = manifest["version"]
    versions = set(values.values())
    if len(versions) == 1 and values:
        gate.add("APP_VERSION_COHERENT", AuditStatus.PASS, f"root and game versions agree at {next(iter(versions))}", *values.keys())
    elif not values:
        gate.add("APP_VERSION_MISSING", AuditStatus.BLOCKED, "no application version could be read", "package.json", "apps/game/package.json")
    else:
        gate.add("APP_VERSION_DRIFT", AuditStatus.BLOCKED, "root and game versions differ: " + ", ".join(f"{path}={value}" for path, value in values.items()), *values.keys())
    package_versions: dict[str, tuple[str, bool]] = {}
    packages = root / "packages"
    if packages.is_dir():
        for path in sorted(packages.glob("*/package.json")):
            manifest = _read_json(path)
            if isinstance(manifest, dict) and isinstance(manifest.get("version"), str):
                package_versions[_relative(root, path)] = (manifest["version"], manifest.get("private") is True)
    zero_public_packages = [path for path, (version, private) in package_versions.items() if version == "0.0.0" and not private]
    zero_private_packages = [path for path, (version, private) in package_versions.items() if version == "0.0.0" and private]
    if zero_public_packages:
        gate.add("PACKAGE_VERSION_SCOPE", AuditStatus.PARTIAL, f"{len(zero_public_packages)} publishable package(s) retain 0.0.0", *zero_public_packages[:8])
    elif zero_private_packages:
        gate.add("PRIVATE_PACKAGE_VERSION_SCOPE", AuditStatus.PASS, f"{len(zero_private_packages)} internal package(s) use 0.0.0 and are explicitly private/non-publishable", *zero_private_packages[:8])
    return gate


def _dist_paths(root: Path) -> tuple[Path, Path, list[Path]]:
    dist = root / "apps/game/dist"
    index = dist / "index.html"
    assets = [path for path in dist.glob("**/*") if path.is_file() and path != index and path.name != "provenance.json"] if dist.is_dir() else []
    return dist, index, assets


_PROVENANCE_ROOT_INPUTS = (
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "apps/game/index.html",
    "apps/game/package.json",
    "apps/game/tsconfig.json",
    "apps/game/vite.config.ts",
    "tools/release/web-artifact.mjs",
    "docs/data/czech-politics/manifest.json",
    "docs/data/czech-politics/sources.jsonl",
    "docs/data/czech-politics/people.jsonl",
    "docs/data/czech-politics/roles.jsonl",
    "docs/data/czech-politics/governments.jsonl",
    "docs/data/czech-politics/government-programs.jsonl",
    "docs/data/czech-politics/elections.jsonl",
    "docs/data/czech-politics/election-results.jsonl",
    "docs/data/czech-politics/parties.jsonl",
    "docs/data/czech-politics/party-leadership.jsonl",
    "docs/data/czech-politics/party-programs.jsonl",
    "docs/data/czech-politics/positions.jsonl",
    "docs/data/czech-politics/business-interests.jsonl",
    "docs/data/czech-politics/public-events.jsonl",
)
_PROVENANCE_SKIP_DIRS = {"build", "coverage", "dist", "node_modules", ".git", ".vite", ".cache", "test", "tests"}
_PROVENANCE_TEST_FILE = re.compile(r"(?:^|\.)test\.[^.]+$|\.tsbuildinfo$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")


def _walk_provenance_files(root: Path, directory: Path) -> list[str]:
    if not directory.is_dir():
        return []
    result: list[str] = []
    for candidate in sorted(directory.rglob("*")):
        relative_parts = candidate.relative_to(directory).parts
        if any(part in _PROVENANCE_SKIP_DIRS for part in relative_parts[:-1]):
            continue
        if candidate.is_symlink():
            continue
        if candidate.is_file() and not _PROVENANCE_TEST_FILE.search(candidate.name):
            result.append(_relative(root, candidate))
    return result


def _provenance_source_paths(root: Path) -> list[str] | None:
    paths = list(_PROVENANCE_ROOT_INPUTS)
    if any(not (root / relative).is_file() for relative in paths):
        return None
    paths.extend(_walk_provenance_files(root, root / "apps/game/public"))
    paths.extend(_walk_provenance_files(root, root / "apps/game/src"))
    packages_root = root / "packages"
    if packages_root.is_dir():
        for package_root in sorted(path for path in packages_root.iterdir() if path.is_dir()):
            for filename in ("package.json", "tsconfig.json", "tsconfig.build.json"):
                candidate = package_root / filename
                if candidate.is_file():
                    paths.append(_relative(root, candidate))
            paths.extend(_walk_provenance_files(root, package_root / "src"))
    return sorted(set(paths))


def _digest_records(records: list[dict[str, Any]]) -> str:
    digest = hashlib.sha256()
    for record in records:
        digest.update(f"{record['path']}\0{record['bytes']}\0{record['sha256']}\n".encode("utf-8"))
    return digest.hexdigest()


def _verify_provenance_records(root: Path, records: Any, expected_paths: list[str], label: str) -> tuple[str | None, str | None]:
    if not isinstance(records, list) or not records:
        return None, f"{label}.files must be a non-empty array"
    declared_paths: list[str] = []
    actual_records: list[dict[str, Any]] = []
    for record in records:
        if not isinstance(record, dict):
            return None, f"{label}.files contains a non-object record"
        relative = record.get("path")
        byte_count = record.get("bytes")
        declared_hash = record.get("sha256")
        if not isinstance(relative, str) or not relative or Path(relative).is_absolute() or ".." in Path(relative).parts:
            return None, f"{label}.files contains an unsafe path"
        if not isinstance(byte_count, int) or isinstance(byte_count, bool) or byte_count < 0:
            return None, f"{label}.files has an invalid byte count for {relative}"
        if not isinstance(declared_hash, str) or not _SHA256.fullmatch(declared_hash):
            return None, f"{label}.files has an invalid SHA-256 for {relative}"
        declared_candidate = root / relative
        candidate = declared_candidate.resolve()
        if declared_candidate.is_symlink() or not candidate.is_relative_to(root) or not candidate.is_file():
            return None, f"{label}.files cannot read a regular in-tree file: {relative}"
        try:
            contents = candidate.read_bytes()
        except OSError:
            return None, f"{label}.files cannot read: {relative}"
        actual_hash = hashlib.sha256(contents).hexdigest()
        if len(contents) != byte_count or actual_hash != declared_hash:
            return None, f"{label} file differs from provenance: {relative}"
        declared_paths.append(relative)
        actual_records.append({"path": relative, "bytes": len(contents), "sha256": actual_hash})
    if declared_paths != sorted(set(declared_paths)):
        return None, f"{label}.files paths must be unique and sorted"
    if declared_paths != expected_paths:
        return None, f"{label} inventory does not match the current tree"
    return _digest_records(actual_records), None


def _verify_strong_provenance(root: Path, provenance: dict[str, Any], assets: list[Path]) -> str | None:
    if provenance.get("schemaVersion") != 1 or provenance.get("artifactType") != "koryto26-web-dist":
        return "unsupported provenance schema or artifact type"
    source = provenance.get("source")
    artifact = provenance.get("artifact")
    if not isinstance(source, dict) or not isinstance(artifact, dict):
        return "source/artifact provenance sections are missing"
    source_paths = _provenance_source_paths(root)
    if source_paths is None:
        return "required build inputs are missing"
    artifact_paths = sorted(["apps/game/dist/index.html", *[_relative(root, path) for path in assets]])
    source_digest, source_error = _verify_provenance_records(root, source.get("files"), source_paths, "source")
    if source_error:
        return source_error
    artifact_digest, artifact_error = _verify_provenance_records(root, artifact.get("files"), artifact_paths, "artifact")
    if artifact_error:
        return artifact_error
    if source.get("digestAlgorithm") != "sha256" or artifact.get("digestAlgorithm") != "sha256":
        return "provenance digest algorithm must be sha256"
    if source.get("digest") != source_digest or provenance.get("sourceDigest") != source_digest:
        return "source aggregate digest mismatch"
    if artifact.get("digest") != artifact_digest:
        return "artifact aggregate digest mismatch"
    return None


def _gate_dist(root: Path) -> Gate:
    gate = Gate(AuditStatus.PASS, "web dist artifact and provenance inspected without rebuilding")
    dist, index, assets = _dist_paths(root)
    if not dist.is_dir():
        gate.add("DIST_MISSING", AuditStatus.BLOCKED, "expected apps/game/dist directory is missing", "apps/game/dist")
        return gate
    gate.add("DIST_PRESENT", AuditStatus.PASS, "dist directory exists; presence is not build provenance", "apps/game/dist")
    if not index.is_file():
        gate.add("INDEX_MISSING", AuditStatus.BLOCKED, "dist/index.html is missing", "apps/game/dist/index.html")
    else:
        gate.add("INDEX_PRESENT", AuditStatus.PASS, "dist/index.html exists", "apps/game/dist/index.html")
    if assets:
        gate.add("ASSETS_PRESENT", AuditStatus.PASS, f"{len(assets)} dist asset file(s) exist", *[_relative(root, path) for path in assets[:8]])
    else:
        gate.add("ASSETS_MISSING", AuditStatus.BLOCKED, "no dist asset files were found", "apps/game/dist")
    provenance_candidates = [dist / "provenance.json", dist / "release-provenance.json", dist / "build-manifest.json"]
    provenance_path = next((path for path in provenance_candidates if path.is_file()), None)
    source_paths = [root / "package.json", root / "apps/game/package.json", root / "apps/game/index.html", root / "apps/game/vite.config.ts"]
    source_paths.extend(_iter_files(root, [root / "apps/game/src"]))
    source_mtime, source_path = _newest_mtime(source_paths)
    dist_mtime, _ = _newest_mtime([dist, index, *assets])
    if provenance_path is None:
        detail = "dist exists but has no provenance record linking it to a source revision/build input"
        if source_mtime is not None and dist_mtime is not None and dist_mtime < source_mtime:
            detail += f"; dist is older than {_relative(root, source_path or root)}"
        gate.add("PROVENANCE_MISSING", AuditStatus.OPEN, detail, "apps/game/dist")
    else:
        provenance = _read_json(provenance_path)
        if provenance is None:
            gate.add("PROVENANCE_INVALID", AuditStatus.OPEN, "provenance file is not valid JSON", _relative(root, provenance_path))
        elif provenance.get("artifactType") == "koryto26-web-dist":
            provenance_error = _verify_strong_provenance(root, provenance, assets)
            if provenance_error:
                gate.add("PROVENANCE_MISMATCH", AuditStatus.OPEN, provenance_error, _relative(root, provenance_path))
            else:
                source = provenance.get("source", {})
                artifact = provenance.get("artifact", {})
                gate.add(
                    "PROVENANCE_VERIFIED",
                    AuditStatus.PASS,
                    f"exact source and artifact inventories verify ({len(source.get('files', []))} inputs, {len(artifact.get('files', []))} outputs)",
                    _relative(root, provenance_path),
                )
        else:
            generation_time = next((_parse_time(provenance.get(key)) for key in ("generatedAt", "builtAt", "createdAt") if _parse_time(provenance.get(key)) is not None), None)
            declared_source_time = next((_parse_time(provenance.get(key)) for key in ("sourceMtime", "sourceTimestamp") if _parse_time(provenance.get(key)) is not None), None)
            stale = False
            if source_mtime is not None and generation_time is not None and generation_time < source_mtime:
                stale = True
            if source_mtime is not None and declared_source_time is not None and declared_source_time < source_mtime:
                stale = True
            if stale:
                gate.add("PROVENANCE_STALE", AuditStatus.OPEN, "stale provenance predates current source/config files; artifact is not current-tree evidence", _relative(root, provenance_path))
            elif not any(provenance.get(key) for key in ("sourceRevision", "commit", "sourceHash", "sourceDigest")):
                gate.add("PROVENANCE_WEAK", AuditStatus.OPEN, "provenance has timestamps but no source revision/hash linkage", _relative(root, provenance_path))
            else:
                gate.add("PROVENANCE_LINKED", AuditStatus.PASS, "provenance carries a source revision/hash linkage", _relative(root, provenance_path))
    return gate


def _gate_apache(root: Path) -> Gate:
    gate = Gate(AuditStatus.PASS, "Apache/subpath evidence is separated from external Apache deployment")
    smoke = root / "tools/apache-smoke/smoke.py"
    docs = root / "docs/deploy/apache-smoke.md"
    if smoke.is_file():
        gate.add("LOCAL_SMOKE_PRESENT", AuditStatus.PASS, "local stdlib smoke harness exists; it does not configure Apache", _relative(root, smoke))
    else:
        gate.add("LOCAL_SMOKE_MISSING", AuditStatus.PARTIAL, "no repository-local Apache/subpath smoke harness", _relative(root, smoke))
    if docs.is_file():
        gate.add("APACHE_DOC_PRESENT", AuditStatus.PASS, "Apache evidence boundary is documented", _relative(root, docs))
    config = root / "apps/game/vite.config.ts"
    config_text = _text(config)
    if re.search(r"\bbase\s*:\s*['\"]\./['\"]", config_text):
        gate.add("VITE_SUBPATH_BASE", AuditStatus.PASS, "Vite config declares a relative base", _relative(root, config))
    else:
        gate.add("VITE_SUBPATH_BASE", AuditStatus.BLOCKED, "Vite config has no relative base; generated URLs default to root-relative hosting", _relative(root, config))
    _, index, _ = _dist_paths(root)
    index_text = _text(index) if index.is_file() else ""
    absolute_refs = re.findall(r"(?:src|href)=[\"'](/[^\"']+)", index_text)
    if absolute_refs:
        gate.add("DIST_ABSOLUTE_ASSETS", AuditStatus.BLOCKED, "dist/index.html contains root-relative browser assets: " + ", ".join(sorted(set(absolute_refs))), _relative(root, index))
    elif index.is_file():
        gate.add("DIST_SUBPATH_ASSETS", AuditStatus.PASS, "dist/index.html has no root-relative local asset references", _relative(root, index))
    else:
        gate.add("DIST_SUBPATH_ASSETS", AuditStatus.OPEN, "dist/index.html is unavailable for subpath inspection", "apps/game/dist/index.html")
    return gate


def _gate_pwa(root: Path) -> Gate:
    gate = Gate(AuditStatus.PASS, "PWA policy contract inspected separately from browser installability")
    policy_paths = [root / "packages/pwa/src/manifest.ts", root / "packages/pwa/src/cache-policy.ts", root / "packages/pwa/src/update-machine.ts"]
    present = [path for path in policy_paths if path.is_file()]
    if len(present) == len(policy_paths):
        gate.add("PWA_POLICY", AuditStatus.PASS, "framework-free manifest/cache/update policy files exist", *[_relative(root, p) for p in present])
    else:
        gate.add("PWA_POLICY", AuditStatus.PARTIAL, "PWA policy package is incomplete", *[_relative(root, p) for p in policy_paths])
    app = root / "apps/game"
    manifest = [path for path in app.rglob("*") if path.is_file() and path.name in {"manifest.webmanifest", "manifest.json"}]
    workers = [path for path in app.rglob("*") if path.is_file() and ("service-worker" in path.name or path.name in {"sw.ts", "sw.js", "service-worker.ts", "service-worker.js"})]
    if manifest:
        gate.add("BROWSER_MANIFEST", AuditStatus.PASS, "browser PWA manifest exists", *[_relative(root, p) for p in manifest])
    else:
        gate.add("BROWSER_MANIFEST", AuditStatus.PARTIAL, "no browser manifest.webmanifest/manifest.json is present; package model is not installability evidence", "apps/game")
    if workers:
        gate.add("SERVICE_WORKER", AuditStatus.PASS, "service-worker entrypoint exists", *[_relative(root, p) for p in workers])
    else:
        gate.add("SERVICE_WORKER", AuditStatus.PARTIAL, "no production service-worker entrypoint or registration was found", "apps/game")
    index = root / "apps/game/index.html"
    if "theme-color" in _text(index):
        gate.add("PWA_HTML_HINTS", AuditStatus.PASS, "app HTML includes a theme-color hint", _relative(root, index))
    return gate


def _gate_android(root: Path) -> Gate:
    gate = Gate(AuditStatus.PASS, "Android packaging contract and current native/artifact presence inspected")
    contract = root / "packages/capacitor-shell/src/contract.ts"
    doc = root / "docs/mobile/capacitor-contract.md"
    if contract.is_file():
        text = _text(contract)
        required = {
            "packageId": "com.koryto26.game",
            "webDistPath": "../../apps/game/dist",
            "productionSigning": "false",
            "minSdk": "26",
            "targetSdk": "35",
            "compileSdk": "35",
        }
        missing = [key for key, value in required.items() if value not in text]
        if missing:
            gate.add("ANDROID_CONTRACT_FIELDS", AuditStatus.PARTIAL, "contract is missing fields: " + ", ".join(missing), _relative(root, contract))
        else:
            gate.add("ANDROID_CONTRACT_FIELDS", AuditStatus.PASS, "package ID, shared dist path, SDK levels, and signing boundary are declared", _relative(root, contract))
    else:
        gate.add("ANDROID_CONTRACT_MISSING", AuditStatus.BLOCKED, "Capacitor Android contract source is missing", _relative(root, contract))
    if doc.is_file():
        gate.add("ANDROID_CONTRACT_DOC", AuditStatus.PASS, "Android contract documents debug-only and release boundaries", _relative(root, doc))
    native = root / "packages/capacitor-shell/android"
    if not native.is_dir():
        gate.add("ANDROID_NATIVE_PROJECT", AuditStatus.BLOCKED, "native android/ project is missing; no Gradle packaging contract can execute", _relative(root, native))
    else:
        gate.add("ANDROID_NATIVE_PROJECT", AuditStatus.PASS, "native Android project directory exists", _relative(root, native))
    apk_candidates = list((native / "app/build/outputs/apk").glob("**/*.apk")) if native.is_dir() else []
    aab_candidates = list((native / "app/build/outputs/bundle").glob("**/*.aab")) if native.is_dir() else []
    gate.add("APK_ARTIFACT", AuditStatus.PASS if apk_candidates else AuditStatus.BLOCKED, "APK artifact exists" if apk_candidates else "no APK artifact is present; a local build is not inferred", *[_relative(root, p) for p in apk_candidates[:4]] or ("packages/capacitor-shell/android/app/build/outputs/apk",))
    gate.add("AAB_ARTIFACT", AuditStatus.PASS if aab_candidates else AuditStatus.BLOCKED, "AAB artifact exists" if aab_candidates else "no AAB artifact is present; a local build is not inferred", *[_relative(root, p) for p in aab_candidates[:4]] or ("packages/capacitor-shell/android/app/build/outputs/bundle",))
    return gate


def _search_release_fields(root: Path, patterns: Iterable[str], bases: Iterable[Path] | None = None) -> list[Path]:
    compiled = [re.compile(pattern, re.IGNORECASE) for pattern in patterns]
    search_roots = list(bases) if bases is not None else [root / "apps", root / "packages", root / ".github", root / "release", root / "config"]
    candidates = _iter_files(root, search_roots)
    matches: list[Path] = []
    for path in candidates:
        if path.suffix not in {".json", ".jsonc", ".ts", ".js", ".yml", ".yaml", ".toml", ".xml", ".properties"}:
            continue
        text = _text(path)
        if any(pattern.search(text) for pattern in compiled):
            matches.append(path)
    return matches


def _gate_controls(root: Path) -> dict[str, Gate]:
    signing = Gate(AuditStatus.OPEN, "production signing is not configured or evidenced")
    release_surfaces = [
        root / "apps/game/src",
        root / "apps/game/package.json",
        root / "apps/game/vite.config.ts",
        root / "apps/game/index.html",
        root / "packages/capacitor-shell",
        root / "packages/android-release",
        root / ".github",
        root / "release",
        root / "config",
    ]
    signing_paths = _search_release_fields(root, [r"productionSigning\s*[:=]\s*true", r"release[-_ ]sign", r"signingConfig", r"keystore", r"upload key"], release_surfaces)
    contract = root / "packages/capacitor-shell/src/contract.ts"
    contract_text = _text(contract)
    if "productionSigning: false" in contract_text or "debug-keystore-only" in contract_text:
        signing.add("DEBUG_ONLY_BOUNDARY", AuditStatus.OPEN, "Android contract explicitly limits itself to debug signing; this is not production signing evidence", _relative(root, contract))
    if signing_paths:
        signing.add("SIGNING_CONFIG_REFERENCES", AuditStatus.PARTIAL, "signing-related fields exist but no signed release artifact was verified", *[_relative(root, p) for p in signing_paths[:8]])
    else:
        signing.add("SIGNING_CONFIG_MISSING", AuditStatus.OPEN, "no production signing configuration/key material contract was found", "packages/capacitor-shell/android")
    updater = Gate(AuditStatus.PASS, "repository updater/feed controls are present; publication evidence is separate")
    updater_paths = _search_release_fields(root, [r"updateFeed", r"updater", r"latest\.json", r"update[-_ ]manifest", r"signature.*update"], release_surfaces)
    if updater_paths:
        updater.add("UPDATER_REFERENCES", AuditStatus.PARTIAL, "update-related code/docs exist, but no published feed/signature evidence was found", *[_relative(root, p) for p in updater_paths[:8]])
    else:
        updater.add("UPDATER_MISSING", AuditStatus.OPEN, "no release updater/feed configuration was found", "release")
    rollback = Gate(AuditStatus.PASS, "repository rollback controls are present; install/recovery evidence is separate")
    rollback_paths = _search_release_fields(root, [r"rollback", r"roll[-_ ]back", r"previousVersion", r"recoveryVersion"], release_surfaces)
    if rollback_paths:
        rollback.add("ROLLBACK_REFERENCES", AuditStatus.PARTIAL, "rollback-related references exist, but no tested recovery path was found", *[_relative(root, p) for p in rollback_paths[:8]])
    else:
        rollback.add("ROLLBACK_MISSING", AuditStatus.OPEN, "no rollback policy, artifact retention, or recovery test was found", "release")
    return {"signing": signing, "updater": updater, "rollback": rollback}


def audit_tree(root: Path) -> AuditReport:
    root = Path(root).expanduser().resolve()
    gates: dict[str, Gate] = {
        "manifests": _gate_manifests(root),
        "ci": _gate_ci(root),
        "versions": _gate_versions(root),
        "dist_artifact": _gate_dist(root),
        "apache": _gate_apache(root),
        "pwa": _gate_pwa(root),
        "android": _gate_android(root),
    }
    gates.update(_gate_controls(root))
    status = max((gate.status for gate in gates.values()), key=lambda value: _STATUS_PRIORITY[value], default=AuditStatus.BLOCKED)
    android_artifact_present = any(
        check.code in {"APK_ARTIFACT", "AAB_ARTIFACT"} and check.status == AuditStatus.PASS
        for check in gates["android"].checks
    )
    android_release_path_present = any(
        check.code in {"APK_ARTIFACT", "AAB_ARTIFACT"}
        and any("/release/" in f"/{path.replace(chr(92), '/')}" for path in check.paths)
        for check in gates["android"].checks
    )
    claims = {
        "dist_present": gates["dist_artifact"].status != AuditStatus.BLOCKED or any(check.code == "DIST_PRESENT" and check.status == AuditStatus.PASS for check in gates["dist_artifact"].checks),
        "local_build_is_production_ready": False,
        "production_ready": status == AuditStatus.PASS,
        "android_artifact_present": android_artifact_present,
        "android_release_artifact": android_release_path_present and gates["signing"].status == AuditStatus.PASS,
        "web_artifact_provenance": any(
            check.code == "PROVENANCE_VERIFIED" and check.status == AuditStatus.PASS
            for check in gates["dist_artifact"].checks
        ),
    }
    notes = [
        "This is a static current-tree audit. No install, build, package, Gradle, Capacitor, browser, Apache, signing, publication, or device command was run.",
        "A present or locally buildable dist does not prove production readiness; provenance, target hosting, signing, updater, rollback, and runtime acceptance remain independent gates.",
    ]
    if not (root / ".git").exists():
        notes.append("Git metadata is unavailable at the audited root; commit/revision provenance cannot be claimed.")
    return AuditReport(str(root), 1, status, gates, claims, notes)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd(), help="tree to inspect (default: current directory)")
    parser.add_argument("--json", action="store_true", help="emit JSON instead of the human-readable report")
    parser.add_argument("--strict", action="store_true", help="return non-zero unless the overall audit is PASS")
    args = parser.parse_args(argv)
    report = audit_tree(args.root)
    if args.json:
        print(json.dumps(report.to_dict(), indent=2, sort_keys=True))
    else:
        print(report.render())
    return 0 if not args.strict or report.status == AuditStatus.PASS else 1


if __name__ == "__main__":
    raise SystemExit(main())
