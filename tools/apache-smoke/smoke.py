#!/usr/bin/env python3
"""Local static-site smoke harness for Apache-style subpath deployments.

The harness deliberately stays local: it starts a temporary stdlib HTTP server,
serves one dist directory below a configurable subpath, and probes the URLs a
browser would request. It does not configure or contact Apache.
"""

from __future__ import annotations

import argparse
import html.parser
import http.server
import re
import sys
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable
from urllib.error import HTTPError
from urllib.parse import unquote, urljoin, urlsplit
from urllib.request import urlopen


EXIT_PASS = 0
EXIT_FAIL = 1
EXIT_OPEN = 2


@dataclass(frozen=True)
class Check:
    code: str
    status: str
    detail: str


class Report:
    def __init__(self, checks: Iterable[Check] = ()) -> None:
        self.checks = list(checks)

    @property
    def status(self) -> str:
        if any(check.status == "OPEN" for check in self.checks):
            return "OPEN"
        if any(check.status == "FAIL" for check in self.checks):
            return "FAIL"
        return "PASS"

    @property
    def exit_code(self) -> int:
        return {"PASS": EXIT_PASS, "FAIL": EXIT_FAIL, "OPEN": EXIT_OPEN}[self.status]

    def add(self, code: str, status: str, detail: str) -> None:
        self.checks.append(Check(code, status, detail))

    def check(self, code: str) -> Check:
        for check in self.checks:
            if check.code == code:
                return check
        raise KeyError(code)

    def render(self) -> str:
        lines = [f"APACHE_SMOKE status={self.status} exit={self.exit_code}"]
        for check in self.checks:
            lines.append(f"{check.status:4} {check.code}: {check.detail}")
        return "\n".join(lines)


class AssetParser(html.parser.HTMLParser):
    """Collect browser-loaded asset references from index.html."""

    ASSET_TAGS = {"script": "src", "link": "href", "img": "src", "source": "src"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.references: list[tuple[str, str, str]] = []
        self.base_href: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        if tag == "base" and attributes.get("href"):
            self.base_href = attributes["href"]
        attribute = self.ASSET_TAGS.get(tag)
        if attribute and attributes.get(attribute):
            self.references.append((tag, attribute, attributes[attribute] or ""))


class SubpathHandler(http.server.SimpleHTTPRequestHandler):
    """Serve dist under /subpath/ without a history-router fallback."""

    server_version = "ApacheSmoke/1.0"

    def translate_path(self, path: str) -> str:
        server = self.server
        assert isinstance(server, SmokeServer)
        parsed_path = urlsplit(path).path
        prefix = server.subpath
        if parsed_path == prefix or parsed_path == f"{prefix}/":
            relative = "index.html"
        elif parsed_path.startswith(f"{prefix}/"):
            relative = unquote(parsed_path[len(prefix) + 1 :])
        else:
            relative = "__outside_subpath__"

        candidate = (server.dist / relative).resolve()
        try:
            candidate.relative_to(server.dist)
        except ValueError:
            return str(server.dist / "__outside_subpath__")
        return str(candidate)

    def log_message(self, format: str, *args: object) -> None:
        # Keep command output as a deterministic evidence report.
        return


class SmokeServer(http.server.ThreadingHTTPServer):
    def __init__(self, server_address: tuple[str, int], dist: Path, subpath: str) -> None:
        self.dist = dist
        self.subpath = subpath
        super().__init__(server_address, SubpathHandler)


def normalize_subpath(subpath: str) -> str:
    value = subpath.strip()
    if not value:
        return ""
    if not value.startswith("/"):
        value = f"/{value}"
    value = re.sub(r"/+", "/", value).rstrip("/")
    if value in {"", "/"}:
        return ""
    if ".." in value.split("/"):
        raise ValueError("subpath must not contain '..'")
    return value


def normalize_hash_route(hash_route: str) -> str:
    value = hash_route.strip()
    if not value:
        return "#"
    if not value.startswith("#"):
        value = f"#{value}"
    return value


def is_external_reference(reference: str) -> bool:
    parsed = urlsplit(reference)
    return bool(parsed.scheme or parsed.netloc) or reference.startswith(("data:", "blob:", "mailto:", "javascript:"))


def asset_path(reference: str, base_href: str | None) -> tuple[str | None, str | None]:
    """Return a dist-relative path and a reason when it cannot be local."""
    if is_external_reference(reference) or reference.startswith("#"):
        return None, None
    if reference.startswith("/"):
        return None, "root-relative asset path is not subpath-safe"

    resolved = urljoin(base_href or "./", reference)
    parsed = urlsplit(resolved)
    path = unquote(parsed.path)
    if path.startswith("/"):
        path = path[1:]
    if not path or any(part == ".." for part in path.split("/")):
        return None, "asset path escapes the dist root"
    return path, None


def read_asset_references(index_path: Path, report: Report) -> list[str]:
    try:
        source = index_path.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        report.add("INDEX_ENCODING", "FAIL", f"index.html is not UTF-8: {exc}")
        return []

    parser = AssetParser()
    try:
        parser.feed(source)
        parser.close()
    except html.parser.HTMLParseError as exc:  # pragma: no cover - retained for older Python
        report.add("INDEX_HTML", "FAIL", f"index.html is not parseable: {exc}")
        return []

    references: list[str] = []
    for tag, attribute, reference in parser.references:
        path, reason = asset_path(reference, parser.base_href)
        if reason:
            report.add("ABSOLUTE_ASSET", "FAIL", f"<{tag} {attribute}=\"{reference}\": {reason}")
        elif path is not None:
            references.append(path)
    if parser.base_href and parser.base_href.startswith("/"):
        report.add("ABSOLUTE_BASE", "FAIL", f"<base href=\"{parser.base_href}\"> is root-relative")
    return references


def probe(url: str) -> tuple[int, bytes]:
    try:
        with urlopen(url, timeout=5) as response:
            return response.status, response.read()
    except HTTPError as exc:
        # HTTP errors are ordinary probe results, not harness crashes.
        try:
            exc.read()
        finally:
            exc.close()
        return exc.code, b""


def run_smoke(dist: Path, subpath: str = "/game", hash_route: str = "#/play", host: str = "127.0.0.1", port: int = 0) -> Report:
    """Run local static checks and HTTP probes; no external deployment is attempted."""
    report = Report()
    dist = Path(dist).expanduser().resolve()
    try:
        normalized_subpath = normalize_subpath(subpath)
    except ValueError as exc:
        report.add("SUBPATH", "FAIL", str(exc))
        return report
    normalized_hash_route = normalize_hash_route(hash_route)

    if not dist.is_dir():
        report.add("DIST_MISSING", "OPEN", f"dist directory does not exist: {dist}")
        return report

    index_path = dist / "index.html"
    if not index_path.is_file():
        report.add("INDEX_MISSING", "OPEN", f"index.html does not exist: {index_path}")
        return report

    report.add("DIST", "PASS", str(dist))
    references = read_asset_references(index_path, report)
    if not any(check.code == "ABSOLUTE_ASSET" for check in report.checks):
        report.add("ASSET_PATHS", "PASS", f"{len(references)} local browser asset reference(s); no root-relative assumptions")

    server: SmokeServer | None = None
    thread: threading.Thread | None = None
    try:
        server = SmokeServer((host, port), dist, normalized_subpath)
        thread = threading.Thread(target=server.serve_forever, name="apache-smoke-server", daemon=True)
        thread.start()
        base_url = f"http://{host}:{server.server_port}{normalized_subpath}/"

        status, body = probe(base_url)
        expected = index_path.read_bytes()
        if status == 200 and body == expected:
            report.add("INDEX", "PASS", f"GET {base_url} -> HTTP 200 (index bytes match dist/index.html)")
        else:
            report.add("INDEX", "FAIL", f"GET {base_url} -> HTTP {status}; response does not match dist/index.html")

        hash_url = f"{base_url}{normalized_hash_route}"
        hash_status, hash_body = probe(hash_url)
        if hash_status == 200 and hash_body == expected:
            report.add("HASH_ROUTE", "PASS", f"GET {hash_url} -> HTTP 200 (hash route served by index without rewrite)")
        else:
            report.add("HASH_ROUTE", "FAIL", f"GET {hash_url} -> HTTP {hash_status}; hash route did not resolve to index")

        for reference in references:
            asset_url = urljoin(base_url, reference)
            try:
                asset_status, _ = probe(asset_url)
            except Exception as exc:  # urllib errors carry platform-specific text
                report.add("ASSET_HTTP", "FAIL", f"GET {asset_url} -> {exc}")
                continue
            if asset_status == 200:
                report.add(f"asset:{reference}", "PASS", f"GET {asset_url} -> HTTP 200")
            else:
                report.add("ASSET_HTTP", "FAIL", f"GET {asset_url} -> HTTP {asset_status}")
    except OSError as exc:
        report.add("SERVER", "FAIL", f"local server could not start: {exc}")
    finally:
        if server is not None:
            server.shutdown()
            server.server_close()
        if thread is not None:
            thread.join(timeout=5)

    return report


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, default=Path("apps/game/dist"), help="production dist directory")
    parser.add_argument("--subpath", default="/game", help="Apache mount subpath, e.g. /game")
    parser.add_argument("--hash-route", default="#/play", help="hash route to request, e.g. #/play")
    parser.add_argument("--host", default="127.0.0.1", help="local bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=0, help="local port; 0 chooses an ephemeral port")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv or sys.argv[1:])
    report = run_smoke(args.dist, args.subpath, args.hash_route, args.host, args.port)
    print(report.render())
    return report.exit_code


if __name__ == "__main__":
    raise SystemExit(main())
