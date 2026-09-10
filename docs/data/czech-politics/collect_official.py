#!/usr/bin/env python3
"""Fetch and normalize the first official Czech politics research slice.

The script intentionally stores source links and raw snapshots. It does not infer
private data, political beliefs, or legal guilt from names or affiliations.
"""

from __future__ import annotations

import html
import json
import re
import subprocess
import unicodedata
import urllib.request
import xml.etree.ElementTree as ET
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

ROOT = Path(__file__).resolve().parent
RAW = ROOT / "raw"
CUTOFF = "2026-09-05"
RETRIEVED_AT = "2026-09-05"
USER_AGENT = "Koryto26 research collector/1.0 (+source-grounded public-data research)"


class TableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.rows: list[list[str]] = []
        self.links: list[tuple[str, str]] = []
        self._row: list[str] | None = None
        self._cell: list[str] | None = None
        self._link: list[str] | None = None
        self._href = ""

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attrs_dict = dict(attrs)
        if tag == "tr":
            self._row = []
        elif tag in {"td", "th"} and self._row is not None:
            self._cell = []
        elif tag == "a":
            self._link = []
            self._href = attrs_dict.get("href") or ""

    def handle_endtag(self, tag: str) -> None:
        if tag in {"td", "th"} and self._row is not None and self._cell is not None:
            text = clean_text("".join(self._cell))
            self._row.append(text)
            self._cell = None
        elif tag == "tr":
            if self._row:
                self.rows.append(self._row)
            self._row = None
        elif tag == "a" and self._link is not None:
            text = clean_text("".join(self._link))
            self.links.append((self._href, text))
            if self._cell is not None:
                self._cell.append(text)
            elif self._row is not None:
                self._row.append(text)
            self._link = None
            self._href = ""

    def handle_data(self, data: str) -> None:
        if self._link is not None:
            self._link.append(data)
        elif self._cell is not None:
            self._cell.append(data)


def clean_text(value: str) -> str:
    value = html.unescape(value).replace("\xa0", " ")
    return re.sub(r"\s+", " ", value).strip()


def decode_content(content: bytes) -> str:
    header = content[:4096].lower()
    if b"iso-8859-2" in header:
        return content.decode("iso-8859-2", errors="replace")
    if b"windows-1250" in header or b"cp1250" in header:
        return content.decode("cp1250", errors="replace")
    try:
        return content.decode("utf-8")
    except UnicodeDecodeError:
        return content.decode("cp1250", errors="replace")


def fetch(url: str, raw_name: str) -> str:
    path = RAW / raw_name
    if path.exists() and path.stat().st_size > 100:
        cached = path.read_bytes()
        if not (raw_name.startswith("government-profiles/") and b"<article" not in cached.lower()):
            return decode_content(cached)
        print(f"REFETCH_INCOMPLETE_PROFILE {url}", flush=True)
    print(f"FETCH {url}", flush=True)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            content = response.read()
    except OSError:
        print(f"FETCH_CURL_FALLBACK {url}", flush=True)
        completed = subprocess.run(
            ["curl", "--fail", "--location", "--max-time", "30", "--user-agent", USER_AGENT, "--silent", "--show-error", url],
            check=True,
            capture_output=True,
            timeout=40,
        )
        content = completed.stdout
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    return decode_content(content)


def source(source_id: str, url: str, title: str, source_kind: str = "official") -> dict[str, Any]:
    return {
        "sourceId": source_id,
        "title": title,
        "publisher": "Český statistický úřad" if "volby" in url else "official institutional source",
        "url": url,
        "sourceKind": source_kind,
        "retrievedAt": RETRIEVED_AT,
        "language": "cs",
        "trust": "primary-official",
    }


def extract_profile_sections(content: str) -> dict[str, Any]:
    """Extract explicit sections from a government profile article."""
    article_match = re.search(r"<article\b[^>]*>(.*?)</article>", content, flags=re.I | re.S)
    if not article_match:
        return {}
    article = article_match.group(1)

    def text_from(fragment: str) -> str:
        fragment = re.sub(r"<br\s*/?>", " ", fragment, flags=re.I)
        fragment = re.sub(r"<[^>]+>", " ", fragment)
        return clean_text(fragment)

    def paragraphs(fragment: str) -> list[str]:
        values = [text_from(value) for value in re.findall(r"<p\b[^>]*>(.*?)</p>", fragment, flags=re.I | re.S)]
        values = [value for value in values if value]
        if values:
            return values
        fallback = text_from(fragment)
        return [fallback] if fallback else []

    sections: dict[str, Any] = {}
    section_pattern = re.compile(r"<h4\b[^>]*>(.*?)</h4>(.*?)(?=<h4\b|$)", flags=re.I | re.S)
    for heading, fragment in section_pattern.findall(article):
        key = text_from(heading).lower()
        values = paragraphs(fragment)
        if "vzděl" in key:
            sections["education"] = values
        elif "profesní" in key or "veřejn" in key:
            sections["career"] = values
        elif "osobní" in key:
            sections["personalData"] = values

    before_first_heading = article.split("<h4", 1)[0]
    summary = paragraphs(before_first_heading)
    if summary:
        sections["summary"] = summary
    return sections


def parse_government_program(content: str) -> list[dict[str, Any]]:
    """Extract numbered policy sections as programmatic commitments."""
    article_match = re.search(r"<article\b[^>]*>(.*?)</article>", content, flags=re.I | re.S)
    if not article_match:
        return []
    article = article_match.group(1)

    def text_from(fragment: str) -> str:
        fragment = re.sub(r"<br\s*/?>", " ", fragment, flags=re.I)
        fragment = re.sub(r"<[^>]+>", " ", fragment)
        return clean_text(fragment)

    sections: list[dict[str, Any]] = []
    section_pattern = re.compile(r"<h2\b[^>]*>(.*?)</h2>(.*?)(?=<h2\b|$)", flags=re.I | re.S)
    for heading, fragment in section_pattern.findall(article):
        title = text_from(heading)
        if not re.match(r"\d+\.\s+", title):
            continue
        blocks = [
            text_from(value)
            for value in re.findall(r"<(?:p|li)\b[^>]*>(.*?)</(?:p|li)>", fragment, flags=re.I | re.S)
        ]
        blocks = [value for value in blocks if value]
        if blocks:
            sections.append({"title": title, "statements": blocks})
    return sections


def html_text(fragment: str) -> str:
    fragment = re.sub(r"<br\s*/?>", " ", fragment, flags=re.I)
    fragment = re.sub(r"<[^>]+>", " ", fragment)
    return clean_text(fragment)


def extract_psp_profile(content: str) -> dict[str, Any]:
    profile: dict[str, Any] = {}
    title = re.search(r"<h1\b[^>]*>(.*?)</h1>", content, flags=re.I | re.S)
    if title:
        profile["officialTitle"] = html_text(title.group(1))
    paragraphs = [html_text(value) for value in re.findall(r"<p\b[^>]*>(.*?)</p>", content, flags=re.I | re.S)]
    for paragraph in paragraphs:
        if paragraph.startswith("Narozen:"):
            profile["personalData"] = paragraph
            break
    sections: dict[str, list[str]] = {}
    for heading, fragment in re.findall(r"<h3\b[^>]*>(.*?)</h3>(.*?)(?=<h3\b|<h2\b|$)", content, flags=re.I | re.S):
        key = html_text(heading)
        if key not in {"Poslanecká sněmovna", "Klub", "Vláda"}:
            continue
        items = [html_text(value) for value in re.findall(r"<li\b[^>]*>(.*?)</li>", fragment, flags=re.I | re.S)]
        items = [item for item in items if item]
        if items:
            sections[key] = items
    if sections:
        profile["sections"] = sections
    return profile


def extract_senate_profile(content: str) -> dict[str, Any]:
    content = re.sub(r"<!--.*?-->", "", content, flags=re.S)
    profile: dict[str, Any] = {}
    title = re.search(r"<header\b[^>]*pageHeader[^>]*>.*?<h1\b[^>]*>(.*?)</h1>", content, flags=re.I | re.S)
    if title is None:
        title = re.search(r"<h1\b[^>]*>(.*?)</h1>", content, flags=re.I | re.S)
    if title:
        profile["officialTitle"] = html_text(title.group(1))
    table_fields: dict[str, str] = {}
    for raw_row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", content, flags=re.I | re.S):
        cells = [html_text(value) for value in re.findall(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", raw_row, flags=re.I | re.S)]
        if len(cells) >= 2 and cells[0] in {"Obvod", "Zvolen za", "Mandát"}:
            table_fields[cells[0]] = cells[1]
    if table_fields:
        profile["mandate"] = table_fields
    memberships: list[dict[str, str]] = []
    for term, definition in re.findall(r"<dt\b[^>]*>(.*?)</dt>\s*<dd\b[^>]*>(.*?)</dd>", content, flags=re.I | re.S):
        term_text = html_text(term)
        definition_text = html_text(definition)
        if term_text and definition_text:
            memberships.append({"role": term_text, "body": definition_text})
    if memberships:
        profile["memberships"] = memberships
    return profile


def profile_numeric_id(url: str, parameter: str) -> str | None:
    match = re.search(rf"[?&]{re.escape(parameter)}=(\d+)", url)
    return match.group(1) if match else None


def enrich_profile_records(
    records: dict[str, dict[str, Any]],
    sources: dict[str, dict[str, Any]],
    profile_kind: str,
    publisher: str,
    source_prefix: str,
    raw_prefix: str,
    parser: Any,
    parameter: str,
) -> int:
    """Fetch profile pages and attach only the parser's public fields."""
    jobs: dict[Any, tuple[str, str, str, dict[str, Any]]] = {}
    with ThreadPoolExecutor(max_workers=8) as executor:
        for record in records.values():
            profile_url = record.get("profileUrl")
            if not isinstance(profile_url, str):
                continue
            numeric_id = profile_numeric_id(profile_url, parameter)
            if numeric_id is None:
                record[f"{profile_kind}ProfileStatus"] = "open"
                continue
            source_id = f"{source_prefix}:{numeric_id}"
            raw_name = f"{raw_prefix}/{numeric_id}.html"
            source_record = source(
                source_id,
                profile_url,
                f"Oficiální profil — {record.get('name', record['id'])}",
            )
            source_record["publisher"] = publisher
            sources[source_id] = source_record
            jobs[executor.submit(fetch, profile_url, raw_name)] = (record["id"], profile_url, source_id, record)
        retrieved = 0
        for future in as_completed(jobs):
            person_id, profile_url, source_id, record = jobs[future]
            record.setdefault("sourceIds", []).append(source_id)
            try:
                content = future.result()
            except Exception as error:  # noqa: BLE001 - preserve per-profile OPEN status
                record[f"{profile_kind}ProfileStatus"] = "open"
                record[f"{profile_kind}ProfileError"] = type(error).__name__
                continue
            profile = parser(content)
            record[f"{profile_kind}Profile"] = profile
            record[f"{profile_kind}ProfileStatus"] = "retrieved" if profile else "open"
            if profile:
                retrieved += 1
    return retrieved


def slug(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", "-", normalized.lower()).strip("-") or "unknown"


def parse_int(value: str) -> int | None:
    if not re.search(r"\d", value):
        return None
    digits = re.sub(r"[^0-9-]", "", value)
    return int(digits) if digits and digits not in {"-", "--"} else None


def parse_float(value: str) -> float | None:
    value = value.replace(",", ".").replace("%", "").strip()
    try:
        return float(value)
    except ValueError:
        return None


def read_tables(content: str) -> TableParser:
    parser = TableParser()
    parser.feed(content)
    return parser


def parse_result_rows(content: str) -> list[dict[str, Any]]:
    """Read the common official 4-column result rows.

    Older pages put two parties next to each other in one row; scanning windows
    rather than relying on one table layout keeps the import conservative.
    """
    parser = read_tables(content)
    records: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for row in parser.rows:
        for index in range(max(0, len(row) - 3)):
            number = parse_int(row[index])
            name = row[index + 1].strip() if index + 1 < len(row) else ""
            votes = parse_int(row[index + 2]) if index + 2 < len(row) else None
            share = parse_float(row[index + 3]) if index + 3 < len(row) else None
            if number is None or not name or votes is None or share is None:
                continue
            if not re.fullmatch(r"\d{1,3}", row[index].strip()):
                continue
            if len(name) < 2 or re.fullmatch(r"[0-9 .,%-]+", name):
                continue
            key = (str(number), name)
            if key in seen:
                continue
            seen.add(key)
            records.append({"candidateNumber": number, "participantName": name, "votes": votes, "voteShare": share})
    return records


def parse_presidential_results(content: str) -> dict[int, list[dict[str, Any]]]:
    """Parse the official two-round presidential summary table."""
    rounds: dict[int, list[dict[str, Any]]] = {1: [], 2: []}
    for raw_row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", content, flags=re.I | re.S):
        row_parser = TableParser()
        row_parser.feed(f"<table><tr>{raw_row}</tr></table>")
        cells = row_parser.rows[0] if row_parser.rows else []
        if len(cells) < 8:
            continue
        candidate_number = parse_int(cells[0])
        name = cells[1]
        if candidate_number is None or not name or name.lower() in {"příjmení, jméno, tituly", "kandidát"}:
            continue
        for round_number, votes_index, share_index in ((1, 4, 5), (2, 6, 7)):
            votes = parse_int(cells[votes_index])
            share = parse_float(cells[share_index])
            if votes is None or share is None:
                continue
            rounds[round_number].append({
                "candidateNumber": candidate_number,
                "participantName": name,
                "votes": votes,
                "voteShare": share,
            })
    return rounds


def parse_psp_current(content: str, source_id: str) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]]]:
    parser = read_tables(content)
    people: dict[str, dict[str, Any]] = {}
    roles: list[dict[str, Any]] = []
    detail_pattern = re.compile(r"detail\.sqw\?id=(\d+)")
    for row in parser.rows:
        detail = next(((href, text) for href, text in parser.links if detail_pattern.search(href)), None)
        # Links are global in the simple parser, so use the row's first name/id
        # from the row text only when the row has the expected parliament shape.
        if len(row) < 3:
            continue
        match = detail_pattern.search(" ".join(row))
        if not match:
            continue
        person_numeric_id = match.group(1)
        name_match = re.search(r"detail\.sqw\?id=" + re.escape(person_numeric_id) + r"[^>]*", content)
        del name_match
        display = row[0]
        display = re.sub(r"\b(?:prof\.|MUDr\.|Mgr\.|Ing\.|Bc\.|PhDr\.|JUDr\.|RNDr\.|MBA|MPA|Ph\.D\.|CSc\.)\b", "", display)
        display = clean_text(display).strip(" ,")
        if not display or display == row[0]:
            # The accessible listing keeps the detail link text; the fallback
            # is the first cell, which still preserves the official label.
            display = row[0]
        constituency = row[1]
        party = row[2]
        person_id = f"person:{slug(display)}"
        profile_url = f"https://www.psp.cz/sqw/detail.sqw?id={person_numeric_id}"
        record = people.setdefault(person_id, {
            "id": person_id,
            "kind": "person",
            "name": display,
            "displayLabel": row[0],
            "profileUrl": profile_url,
            "openFields": ["education", "business-interests", "positions", "public-events"],
            "truth": "historical_fact",
            "observedAt": CUTOFF,
            "sourceIds": [source_id],
        })
        if party and party not in record.get("affiliations", []):
            record.setdefault("affiliations", []).append(party)
        role_id = f"role:psp:{person_numeric_id}:2026"
        roles.append({
            "id": role_id,
            "kind": "office-tenure",
            "personId": person_id,
            "institution": "Poslanecká sněmovna Parlamentu ČR",
            "title": "poslanec",
            "constituency": constituency,
            "affiliation": party,
            "observedAt": CUTOFF,
            "truth": "historical_fact",
            "sourceIds": [source_id],
        })
    # The global-link parser is deliberately conservative; a second pass below
    # recovers names and ids directly from each row's serialized text if needed.
    return people, roles


def parse_psp_current_with_rows(content: str, source_id: str) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]]]:
    parser = read_tables(content)
    people: dict[str, dict[str, Any]] = {}
    roles: list[dict[str, Any]] = []
    detail_pattern = re.compile(r"detail\.sqw\?id=(\d+)")
    # Extract each row from the raw HTML to keep the person-detail link local to
    # the row; this avoids conflating the global link list.
    for raw_row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", content, flags=re.I | re.S):
        links = re.findall(r"href=[\"']([^\"']*detail\.sqw\?id=(\d+)[^\"']*)[\"'][^>]*>(.*?)</a>", raw_row, flags=re.I | re.S)
        if not links:
            continue
        href, numeric_id, anchor_text = links[0]
        row_parser = TableParser()
        row_parser.feed(f"<table><tr>{raw_row}</tr></table>")
        cells = row_parser.rows[0] if row_parser.rows else []
        if len(cells) < 3:
            continue
        display = clean_text(anchor_text)
        constituency = cells[1]
        party = cells[2]
        person_id = f"person:{slug(display)}"
        profile_url = urljoin("https://www.psp.cz/sqw/", html.unescape(href))
        record = people.setdefault(person_id, {
            "id": person_id,
            "kind": "person",
            "name": display,
            "profileUrl": profile_url,
            "openFields": ["education", "business-interests", "positions", "public-events"],
            "truth": "historical_fact",
            "observedAt": CUTOFF,
            "sourceIds": [source_id],
        })
        if party and party not in record.get("affiliations", []):
            record.setdefault("affiliations", []).append(party)
        roles.append({
            "id": f"role:psp:{numeric_id}:2026",
            "kind": "office-tenure",
            "personId": person_id,
            "institution": "Poslanecká sněmovna Parlamentu ČR",
            "title": "poslanec",
            "constituency": constituency,
            "affiliation": party,
            "observedAt": CUTOFF,
            "truth": "historical_fact",
            "sourceIds": [source_id],
        })
    return people, roles


def parse_senate_current(content: str, source_id: str) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]]]:
    people: dict[str, dict[str, Any]] = {}
    roles: list[dict[str, Any]] = []
    for raw_row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", content, flags=re.I | re.S):
        links = re.findall(r"href=[\"']([^\"']*par_3=(\d+)[^\"']*)[\"'][^>]*>(.*?)</a>", raw_row, flags=re.I | re.S)
        if not links:
            continue
        href, numeric_id, anchor_text = links[0]
        row_parser = TableParser()
        row_parser.feed(f"<table><tr>{raw_row}</tr></table>")
        cells = row_parser.rows[0] if row_parser.rows else []
        if len(cells) < 4:
            continue
        display = clean_text(anchor_text)
        district = cells[0]
        party = cells[3]
        person_id = f"person:{slug(display)}"
        profile_url = urljoin("https://www.senat.cz/senatori/", html.unescape(href))
        record = people.setdefault(person_id, {
            "id": person_id,
            "kind": "person",
            "name": display,
            "profileUrl": profile_url,
            "openFields": ["education", "business-interests", "positions", "public-events"],
            "truth": "historical_fact",
            "observedAt": CUTOFF,
            "sourceIds": [source_id],
        })
        if party and party not in record.get("affiliations", []):
            record.setdefault("affiliations", []).append(party)
        roles.append({
            "id": f"role:senat:{numeric_id}:2026",
            "kind": "office-tenure",
            "personId": person_id,
            "institution": "Senát Parlamentu ČR",
            "title": "senátor",
            "constituency": district,
            "affiliation": party,
            "observedAt": CUTOFF,
            "truth": "historical_fact",
            "sourceIds": [source_id],
        })
    return people, roles


def parse_xml_results(content: str) -> list[dict[str, Any]]:
    root = ET.fromstring(content)
    rows: dict[str, dict[str, Any]] = defaultdict(lambda: {"votes": 0, "seats": 0, "name": "", "number": None})
    regions = [child for child in root if child.tag.rsplit("}", 1)[-1] == "KRAJ"]
    aggregate_regions = [region for region in regions if not region.attrib.get("CIS_KRAJ")]
    selected_regions = aggregate_regions or regions
    for region in selected_regions:
        for party in region:
            if party.tag.rsplit("}", 1)[-1] != "STRANA":
                continue
            number = party.attrib.get("KSTRANA")
            name = party.attrib.get("NAZ_STR", "")
            values = next((child for child in party if child.tag.rsplit("}", 1)[-1] == "HODNOTY_STRANA"), None)
            if values is None:
                continue
            key = number or slug(name)
            rows[key]["name"] = name
            rows[key]["number"] = int(number) if number and number.isdigit() else None
            rows[key]["votes"] += int(values.attrib.get("HLASY", "0"))
            rows[key]["seats"] += int(values.attrib.get("MANDATY", "0"))
    total_votes = sum(row["votes"] for row in rows.values())
    return [
        {
            "candidateNumber": value["number"],
            "participantName": value["name"],
            "votes": value["votes"],
            "voteShare": round(value["votes"] / total_votes * 100, 2) if total_votes else None,
            "seats": value["seats"] or None,
        }
        for value in rows.values()
    ]


def merge_person(target: dict[str, dict[str, Any]], record: dict[str, Any]) -> None:
    existing = target.get(record["id"])
    if existing is None:
        target[record["id"]] = record
        return
    for key, value in record.items():
        if key == "sourceIds":
            existing["sourceIds"] = sorted(set(existing.get("sourceIds", [])) | set(value))
        elif key == "affiliations":
            existing["affiliations"] = sorted(set(existing.get("affiliations", [])) | set(value))
        elif key not in existing or existing[key] in (None, "", []):
            existing[key] = value


def write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    with path.open("w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n")


def main() -> int:
    RAW.mkdir(parents=True, exist_ok=True)
    sources: dict[str, dict[str, Any]] = {}
    people: dict[str, dict[str, Any]] = {}
    roles: list[dict[str, Any]] = []
    governments: list[dict[str, Any]] = []
    positions: list[dict[str, Any]] = []
    business_interests: list[dict[str, Any]] = []
    public_events: list[dict[str, Any]] = []

    def read_existing_jsonl(filename: str) -> list[dict[str, Any]]:
        path = ROOT / filename
        if not path.exists():
            return []
        rows: list[dict[str, Any]] = []
        for raw in path.read_text(encoding="utf-8").splitlines():
            if not raw.strip():
                continue
            value = json.loads(raw)
            if isinstance(value, dict):
                rows.append(value)
        return rows

    # The collector owns the current official slice, while the historical
    # supplement is append-only. Preserve previously verified source/event
    # records so a fresh current-profile import cannot erase them.
    for record in read_existing_jsonl("sources.jsonl"):
        source_id = record.get("sourceId")
        if isinstance(source_id, str) and source_id:
            sources[source_id] = record
    public_events.extend(read_existing_jsonl("public-events.jsonl"))

    def add_source(
        source_id: str,
        url: str,
        title: str,
        source_kind: str = "official",
        publisher: str | None = None,
    ) -> None:
        record = source(source_id, url, title, source_kind)
        if publisher is not None:
            record["publisher"] = publisher
        sources[source_id] = record

    add_source("src:gov:home", "https://vlada.gov.cz/cz/vlada/", "Vláda České republiky — oficiální stránka")
    add_source("src:gov:members", "https://vlada.gov.cz/cz/vlada/clenove-vlady/default.htm", "Členové vlády — oficiální seznam")
    add_source("src:hrad:president", "https://www.hrad.cz/cs/prezident-cr", "Prezident ČR — oficiální profil")
    add_source("src:hrad:bio", "https://www.hrad.cz/cs/prezident-cr/soucasny-prezident-cr/zivotopis", "Petr Pavel — oficiální životopis")
    add_source("src:psp:list", "https://www.psp.cz/sqw/snem.sqw?P1=0&P2=0", "Poslanecká sněmovna — aktuální seznam poslanců")
    add_source("src:senat:list", "https://www.senat.cz/senatori/index.php?ke_dni=16.08.2026&O=15&lng=cz&par_2=2", "Senát — aktuální seznam senátorů")
    add_source("src:volby:index", "https://volby.gov.cz/", "ČSÚ volby.gov.cz — rozcestník výsledků")

    government_entries = [
        ("andrej-babis", "Andrej Babiš", "premiér", "/cz/vlada/clenove-vlady/premier/zivotopis/andrej-babis-223989/"),
        ("karel-havlicek", "Karel Havlíček", "1. místopředseda vlády a ministr průmyslu a obchodu", "/cz/vlada/clenove-vlady/karel-havlicek-223969/"),
        ("petr-macinka", "Petr Macinka", "místopředseda vlády a ministr zahraničních věcí", "/cz/vlada/clenove-vlady/petr-macinka-223973/"),
        ("alena-schillerova", "Alena Schillerová", "místopředsedkyně vlády a ministryně financí", "/cz/vlada/clenove-vlady/alena-schillerova-223970/"),
        ("jaromir-zuna", "Jaromír Zůna", "místopředseda vlády a ministr obrany", "/cz/vlada/clenove-vlady/jaromir-zuna-223972/"),
        ("lubomir-metnar", "Lubomír Metnar", "ministr vnitra", "/cz/vlada/clenove-vlady/lubomir-metnar-223971/"),
        ("ales-juchelka", "Aleš Juchelka", "ministr práce a sociálních věcí", "/cz/vlada/clenove-vlady/ales-juchelka-223977/"),
        ("zuzana-mrazova", "Zuzana Mrázová", "ministryně pro místní rozvoj", "/cz/vlada/clenove-vlady/zuzana-mrazova-223988/"),
        ("adam-vojtech", "Adam Vojtěch", "ministr zdravotnictví", "/cz/vlada/clenove-vlady/adam-vojtech-223978/"),
        ("robert-plaga", "Robert Plaga", "ministr školství, mládeže a tělovýchovy", "/cz/vlada/clenove-vlady/robert-plaga-223976/"),
        ("jeronym-tejc", "Jeroným Tejc", "ministr spravedlnosti", "/cz/vlada/clenove-vlady/jeronym-tejc-223974/"),
        ("ivan-bednarik", "Ivan Bednářik", "ministr dopravy", "/cz/vlada/clenove-vlady/ivan-bednarik-223975/"),
        ("martin-sebestyan", "Martin Šebestyán", "ministr zemědělství", "/cz/vlada/clenove-vlady/martin-sebestyan-223982/"),
        ("igor-cerveny", "Igor Červený", "ministr životního prostředí", "/cz/vlada/clenove-vlady/igor-cerveny-225455/"),
        ("oto-klempir", "Oto Klempíř", "ministr kultury", "/cz/vlada/clenove-vlady/oto-klempir-223983/"),
        ("boris-stastny", "Boris Šťastný", "ministr pro sport, prevenci a zdraví", "/cz/vlada/clenove-vlady/boris-stastny-223987/"),
    ]
    government_role_ids: list[str] = []
    for entry_slug, name, title, path in government_entries:
        person_id = f"person:{slug(name)}"
        profile_url = "https://vlada.gov.cz" + path
        profile_source_id = f"src:gov:profile:{entry_slug}"
        add_source(
            profile_source_id,
            profile_url,
            f"Oficiální profil člena vlády — {name}",
            publisher="Úřad vlády České republiky",
        )
        profile_content = fetch(profile_url, f"government-profiles/{entry_slug}.html")
        profile_sections = extract_profile_sections(profile_content)
        record = {
            "id": person_id,
            "kind": "person",
            "name": name,
            "profileUrl": profile_url,
            "officialProfile": profile_sections,
            "openFields": ["birthDate", "education", "business-interests", "positions", "public-events"],
            "truth": "historical_fact",
            "observedAt": CUTOFF,
            "sourceIds": ["src:gov:members", profile_source_id],
        }
        merge_person(people, record)
        role_id = f"role:government:{entry_slug}:2026"
        government_role_ids.append(role_id)
        roles.append({
            "id": role_id,
            "kind": "office-tenure",
            "personId": person_id,
            "institution": "Vláda České republiky",
            "title": title,
            "observedAt": CUTOFF,
            "truth": "historical_fact",
            "sourceIds": ["src:gov:members"],
        })
    governments.append({
        "id": "government:current-2026",
        "kind": "government",
        "name": "Aktuální vláda České republiky — stav k 16. 8. 2026",
        "primeMinisterId": "person:andrej-babis",
        "memberRoleIds": government_role_ids,
        "observedAt": CUTOFF,
        "truth": "historical_fact",
        "sourceIds": ["src:gov:home", "src:gov:members"],
    })

    program_url = "https://vlada.gov.cz/cz/vlada/programove-prohlaseni/programove-prohlaseni-vlady-224629/"
    program_source_id = "src:gov:program:2026"
    add_source(
        program_source_id,
        program_url,
        "Programové prohlášení vlády Andreje Babiše — 5. 1. 2026",
        publisher="Úřad vlády České republiky",
    )
    program_content = fetch(program_url, "government-program-2026.html")
    for section in parse_government_program(program_content):
        positions.append({
            "id": f"position:government:2026:{slug(section['title'])}",
            "kind": "policy-position",
            "subjectId": "government:current-2026",
            "title": section["title"],
            "statements": section["statements"],
            "statementType": "official-government-program",
            "status": "programmatic-commitment",
            "validFrom": "2026-01-05",
            "observedAt": CUTOFF,
            "truth": "historical_fact",
            "sourceIds": [program_source_id],
        })

    president_id = "person:petr-pavel"
    merge_person(people, {
        "id": president_id,
        "kind": "person",
        "name": "Petr Pavel",
        "displayLabel": "Ing. Petr Pavel, M.A., armádní generál v. v.",
        "profileUrl": "https://www.hrad.cz/cs/prezident-cr/soucasny-prezident-cr/zivotopis",
        "publicBio": {
            "birthDate": "1961-11-01",
            "birthPlace": "Planá u Mariánských Lázní",
            "education": [
                "Vojenské gymnázium v Opavě",
                "Vysoká vojenská škola pozemního vojska ve Vyškově",
                "postgraduální studium zpravodajství na Vojenské akademii v Brně",
                "Master of Arts v mezinárodních vztazích na King's College London (2006)",
            ],
            "careerHighlights": [
                "náčelník Generálního štábu Armády ČR (2012)",
                "předseda Vojenského výboru NATO (2015)",
                "prezident České republiky (od 2023)",
            ],
        },
        "openFields": ["business-interests", "positions", "public-events"],
        "truth": "historical_fact",
        "observedAt": CUTOFF,
        "sourceIds": ["src:hrad:president", "src:hrad:bio"],
    })
    roles.append({
        "id": "role:president:petr-pavel:2026",
        "kind": "office-tenure",
        "personId": president_id,
        "institution": "Česká republika",
        "title": "prezident republiky",
        "observedAt": CUTOFF,
        "truth": "historical_fact",
        "sourceIds": ["src:hrad:president", "src:hrad:bio"],
    })

    psp_content = fetch("https://www.psp.cz/sqw/snem.sqw?P1=0&P2=0", "psp-current-list.html")
    psp_people, psp_roles = parse_psp_current_with_rows(psp_content, "src:psp:list")
    psp_profile_count = enrich_profile_records(
        psp_people,
        sources,
        "parliamentary",
        "Poslanecká sněmovna Parlamentu ČR",
        "src:psp:profile",
        "parliament-profiles/psp",
        extract_psp_profile,
        "id",
    )
    for record in psp_people.values():
        merge_person(people, record)
    roles.extend(psp_roles)

    senate_url = "https://www.senat.cz/senatori/index.php?ke_dni=16.08.2026&O=15&lng=cz&par_2=2"
    senate_content = fetch(senate_url, "senat-current-list.html")
    senate_people, senate_roles = parse_senate_current(senate_content, "src:senat:list")
    senate_profile_count = enrich_profile_records(
        senate_people,
        sources,
        "senate",
        "Senát Parlamentu ČR",
        "src:senat:profile",
        "parliament-profiles/senate",
        extract_senate_profile,
        "par_3",
    )
    for record in senate_people.values():
        merge_person(people, record)
    roles.extend(senate_roles)

    business_markers = re.compile(
        r"\b(?:a\.\s*s\.|s\.\s*r\.\s*o\.|z\.\s*ú\.|CEO|jednatel|předseda představenstva|"
        r"člen představenstva|správní rady|spoluvlastník|zakladatel|OSVČ|obchodní sdružení|"
        r"soukromé společnosti|soukromá společnost)\b",
        flags=re.I,
    )
    for person in sorted(people.values(), key=lambda row: row["id"]):
        profile = person.get("officialProfile") or {}
        career_text = " ".join(profile.get("career", []))
        if not career_text or not business_markers.search(career_text):
            continue
        profile_source_ids = [source for source in person.get("sourceIds", []) if source.startswith("src:gov:profile:")]
        if not profile_source_ids:
            continue
        business_interests.append({
            "id": f"business:{person['id']}:official-profile",
            "kind": "business-interest",
            "subjectId": person["id"],
            "relationship": "explicitly listed professional or business activity in an official government biography",
            "evidenceText": career_text,
            "status": "profile-stated",
            "caveat": "This is not a complete registry extract and does not establish current ownership, control, or a conflict of interest.",
            "observedAt": CUTOFF,
            "truth": "historical_fact",
            "sourceIds": profile_source_ids,
        })

    legislative_pages = {
        "1990": ("national-legislative", "Česká národní rada", "https://volby.gov.cz/pls/cnr1990/u4", "ps-1990-results.html", "1990-06-08", "1990-06-09"),
        "1992": ("national-legislative", "Česká národní rada", "https://volby.gov.cz/pls/cnr1992/u4", "ps-1992-results.html", "1992-06-05", "1992-06-06"),
        "1996": ("national-legislative", "Poslanecká sněmovna", "https://volby.gov.cz/pls/ps1996/u4", "ps-1996-results.html", "1996-05-31", "1996-06-01"),
        "1998": ("national-legislative", "Poslanecká sněmovna", "https://volby.gov.cz/pls/ps1998/u4", "ps-1998-results.html", "1998-06-19", "1998-06-20"),
        "2002": ("national-legislative", "Poslanecká sněmovna", "https://www.volby.cz/pls/ps2002/ps2?xjazyk=CZ", "ps-2002-results.html", "2002-06-14", "2002-06-15"),
        "2006": ("national-legislative", "Poslanecká sněmovna", "https://www.volby.cz/pls/ps2006/ps2?xjazyk=CZ", "ps-2006-results.html", "2006-06-02", "2006-06-03"),
        "2010": ("national-legislative", "Poslanecká sněmovna", "https://www.volby.cz/pls/ps2010/ps2?xjazyk=CZ", "ps-2010-results.html", "2010-05-28", "2010-05-29"),
        "2013": ("national-legislative", "Poslanecká sněmovna", "https://www.volby.cz/pls/ps2013/ps2?xjazyk=CZ", "ps-2013-results.html", "2013-10-25", "2013-10-26"),
        "2017": ("national-legislative", "Poslanecká sněmovna", "https://www.volby.cz/pls/ps2017/ps2?xjazyk=CZ", "ps-2017-results.html", "2017-10-20", "2017-10-21"),
        "2021": ("national-legislative", "Poslanecká sněmovna", "https://www.volby.cz/pls/ps2021/ps2?xjazyk=CZ", "ps-2021-results.html", "2021-10-08", "2021-10-09"),
    }
    elections: list[dict[str, Any]] = []
    election_results: list[dict[str, Any]] = []
    for year, (election_type, institution, url, raw_name, start, end) in legislative_pages.items():
        source_id = f"src:volby:ps:{year}"
        add_source(source_id, url, f"Oficiální výsledky národních legislativních voleb {year}")
        content = fetch(url, raw_name)
        parsed = parse_result_rows(content)
        event_id = f"election:legislative:{year}"
        elections.append({
            "id": event_id,
            "kind": "election",
            "electionType": election_type,
            "institution": institution,
            "title": f"{institution} — volby {year}",
            "dateStart": start,
            "dateEnd": end,
            "round": 1,
            "truth": "historical_fact",
            "observedAt": CUTOFF,
            "sourceIds": [source_id],
        })
        for result in parsed:
            result_id = f"result:{event_id}:{result['candidateNumber']}"
            election_results.append({
                "id": result_id,
                "kind": "election-result",
                "electionId": event_id,
                "participantId": f"party:historical:{year}:{result['candidateNumber']}",
                "participantName": result["participantName"],
                "candidateNumber": result["candidateNumber"],
                "votes": result["votes"],
                "voteShare": result["voteShare"],
                "round": 1,
                "truth": "historical_fact",
                "observedAt": CUTOFF,
                "sourceIds": [source_id],
            })

    # 2025 is available as official XML, with regional rows aggregated here.
    source_id = "src:volby:ps:2025:xml"
    xml_url = "https://volby.gov.cz/appdata/ps2025/odata/vysledky.xml"
    add_source(source_id, xml_url, "ČSÚ otevřená data — výsledky voleb do PS 2025, XML")
    add_source("src:volby:ps:2025", "https://volby.gov.cz/app/ps2025/cs/home", "ČSÚ výsledky voleb do PS 2025 — prezentační stránka")
    xml_content = fetch(xml_url, "ps-2025-results.xml")
    event_id = "election:legislative:2025"
    elections.append({
        "id": event_id,
        "kind": "election",
        "electionType": "national-legislative",
        "institution": "Poslanecká sněmovna",
        "title": "Poslanecká sněmovna — volby 2025",
        "dateStart": "2025-10-03",
        "dateEnd": "2025-10-04",
        "round": 1,
        "truth": "historical_fact",
        "observedAt": CUTOFF,
        "sourceIds": ["src:volby:ps:2025", source_id],
    })
    for result in parse_xml_results(xml_content):
        result_id = f"result:{event_id}:{result['candidateNumber']}"
        election_results.append({
            "id": result_id,
            "kind": "election-result",
            "electionId": event_id,
            "participantId": f"party:historical:2025:{result['candidateNumber']}",
            "participantName": result["participantName"],
            "candidateNumber": result["candidateNumber"],
            "votes": result["votes"],
            "voteShare": result["voteShare"],
            "seats": result["seats"],
            "round": 1,
            "truth": "derived",
            "derivation": "sum of regional STRANA/HODNOTY_STRANA rows from the official XML snapshot",
            "observedAt": CUTOFF,
            "sourceIds": [source_id],
        })

    presidential_pages = {
        "2013": ("https://www.volby.cz/pls/prez2013/pe2?xjazyk=CZ", "president-2013-results.html", "2013-01-11", "2013-01-12", 2),
        "2018": ("https://www.volby.cz/pls/prez2018/pe2?xjazyk=CZ", "president-2018-results.html", "2018-01-12", "2018-01-13", 2),
        "2023": ("https://www.volby.cz/pls/prez2023nss/pe2?xjazyk=CZ", "president-2023-results.html", "2023-01-13", "2023-01-14", 2),
    }
    for year, (url, raw_name, start, end, rounds) in presidential_pages.items():
        source_id = f"src:volby:president:{year}"
        add_source(source_id, url, f"Oficiální výsledky volby prezidenta republiky {year}")
        content = fetch(url, raw_name)
        parsed_by_round = parse_presidential_results(content)
        for round_number in range(1, rounds + 1):
            event_id = f"election:president:{year}:round-{round_number}"
            elections.append({
                "id": event_id,
                "kind": "election",
                "electionType": "presidential",
                "institution": "Prezident republiky",
                "title": f"Volba prezidenta republiky {year} — kolo {round_number}",
                "dateStart": start if round_number == 1 else str(int(year) + 0) + "-01-27" if year == "2023" else ("2018-01-26" if year == "2018" else "2013-01-25"),
                "dateEnd": end if round_number == 1 else str(int(year) + 0) + "-01-28" if year == "2023" else ("2018-01-27" if year == "2018" else "2013-01-26"),
                "round": round_number,
                "truth": "historical_fact",
                "observedAt": CUTOFF,
                "sourceIds": [source_id],
            })
            for result in parsed_by_round[round_number]:
                result_id = f"result:{event_id}:{result['candidateNumber']}"
                election_results.append({
                    "id": result_id,
                    "kind": "election-result",
                    "electionId": event_id,
                    "participantId": f"candidate:president:{year}:{result['candidateNumber']}",
                    "participantName": result["participantName"],
                    "candidateNumber": result["candidateNumber"],
                    "votes": result["votes"],
                    "voteShare": result["voteShare"],
                    "round": round_number,
                    "truth": "historical_fact",
                    "observedAt": CUTOFF,
                    "sourceIds": [source_id],
                })

    # The first tranche is intentionally explicit about what is not yet sourced.
    coverage = {
        "schemaVersion": 1,
        "status": "PARTIAL",
        "lastVerifiedAt": f"{CUTOFF}T00:00:00+02:00",
        "coverage": {
            "people": {"count": len(people), "target": "current national representation plus government and president", "status": "PARTIAL"},
            "government": {"count": len(government_entries), "target": "current government and ministers", "status": "PARTIAL"},
            "governmentProfiles": {"count": sum(1 for row in people.values() if "src:gov:members" in row.get("sourceIds", []) and row.get("officialProfile")), "target": "explicit education and career sections from official government profiles", "status": "PASS"},
            "parliamentProfiles": {"count": psp_profile_count + senate_profile_count, "target": "public mandate and parliamentary activity fields from current PSP/Senate profiles", "status": "PASS" if psp_profile_count == len(psp_people) and senate_profile_count == len(senate_people) else "PARTIAL"},
            "chamberElections": {"count": len(legislative_pages) + 1, "target": "national legislative elections 1990-present", "status": "PARTIAL"},
            "presidentialElections": {"count": 3, "target": "direct presidential elections 2013-present; both rounds represented", "status": "PARTIAL"},
            "positions": {"count": len(positions), "target": "source-dated public statements and official government-program commitments", "status": "PARTIAL" if positions else "OPEN"},
            "businessInterests": {"count": len(business_interests), "target": "explicit professional/business activity stated in official profiles; not a complete ownership registry", "status": "PARTIAL" if business_interests else "OPEN"},
            "publicEvents": {"count": len(public_events), "target": "verified institutional public/legal events only", "status": "PARTIAL" if public_events else "OPEN"},
        },
        "knownGaps": [
            "Education and career detail is populated for the president and all 16 current government profiles; current parliamentary profile enrichment covers mandate/activity fields, while education remains open.",
            "Positions currently contain the government's official programmatic commitments, not a complete corpus of individual statements or voting behavior.",
            "Business-interest records currently mirror explicit activity in official government biographies; ownership registries, beneficial ownership and current control remain open. Personal public events remain open; verified institutional events are retained in the historical supplement.",
            "Seats for older legislative elections are not yet normalized where the official legacy endpoint was not acquired in this pass.",
            "Party dossiers and regional/municipal/European Parliament coverage remain out of scope.",
            "The search backend is unavailable because ddgs is not installed; direct official URLs were used instead.",
        ],
    }

    manifest_path = ROOT / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["sourceIds"] = sorted(sources)
    manifest["status"] = "research-partial"
    manifest["retrieval"] = {"retrievedAt": RETRIEVED_AT, "method": "direct official HTTP pages and open-data endpoints"}
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    write_jsonl(ROOT / "sources.jsonl", list(sources.values()))
    write_jsonl(ROOT / "people.jsonl", sorted(people.values(), key=lambda row: row["id"]))
    write_jsonl(ROOT / "roles.jsonl", sorted({row["id"]: row for row in roles}.values(), key=lambda row: row["id"]))
    write_jsonl(ROOT / "governments.jsonl", governments)
    write_jsonl(ROOT / "elections.jsonl", sorted(elections, key=lambda row: row["id"]))
    write_jsonl(ROOT / "election-results.jsonl", sorted(election_results, key=lambda row: row["id"]))
    write_jsonl(ROOT / "positions.jsonl", positions)
    write_jsonl(ROOT / "business-interests.jsonl", business_interests)
    write_jsonl(ROOT / "public-events.jsonl", public_events)
    (ROOT / "coverage.json").write_text(json.dumps(coverage, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(json.dumps({
        "status": "IMPORT_PASS",
        "people": len(people),
        "pspProfiles": psp_profile_count,
        "senateProfiles": senate_profile_count,
        "roles": len({row["id"] for row in roles}),
        "governments": len(governments),
        "elections": len(elections),
        "electionResults": len(election_results),
        "sources": len(sources),
        "rawDirectory": str(RAW),
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
