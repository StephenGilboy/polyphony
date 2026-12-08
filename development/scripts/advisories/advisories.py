#!/usr/bin/env python3
"""The gate's dependency-advisory check (PLAT-0007, D-185).

Usage:
  advisories.py pre --root DIR --tracked FILE --today YYYY-MM-DD
                    --deny-config OUT --cargo-ready FLAG
      Everything the advisories step decides before cargo-deny runs: the
      tracked lockfile set, refused config files (checker config and
      registry overrides), dependency sources, the ignore file, the RustSec
      database's origin, fetch stamp and age, and the npm audit
      records against each npm lockfile. Writes the gate's own cargo-deny
      config to OUT, and creates FLAG when cargo-deny may run. --tracked is
      `git ls-files -z` output.
  advisories.py cargo --rc N < cargo-deny-json
      Judges cargo-deny's JSON output (stderr of `--format json check`).
  advisories.py stamp --root DIR
      Writes the RustSec database's fetch stamp (the time, and the clone's
      HEAD) after the tools step fetched it.
  advisories.py deny-config --root DIR --db-path DIR --out FILE
      Writes the gate's cargo-deny config (used by the tools step to fetch
      the database).
  advisories.py record --root DIR --lockfile PATH --tool pnpm|npm --rc N
                       --report FILE --config FILE --baseline FILE --out-dir DIR
      Checks one npm registry audit answer and records it for PATH, keyed
      by the lockfile's sha256, with the tool's effective config in PATH's
      directory (`config list --json`), its defaults, and the sha256 of
      every config file that can set it (the tools step).

Prints one finding per line, `path: rule: detail`. Exit 0 clean, 1 findings,
2 usage. Python stdlib only; run with -I. Functional core (pure functions
over values, `today` included), imperative shell (`main`). Text that comes
from an advisory database or the registry is printed as data, with control
characters replaced.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import posixpath
import re
import subprocess
import sys
import tomllib
from dataclasses import dataclass

IGNORES = "development/scripts/advisories/ignores.toml"
RUSTSEC_URL = "https://github.com/rustsec/advisory-db"
NPM_REGISTRY = "https://registry.npmjs.org/"
CRATES_IO_SOURCES = (
    "registry+https://github.com/rust-lang/crates.io-index",
    "sparse+https://index.crates.io/",
)
MAX_IGNORE_DAYS = 90
MAX_DATA_AGE_DAYS = 7
# The newest RustSec commit may be older than the fetch: upstream can be quiet
# for weeks. This looser bound only catches a frozen mirror.
MAX_DB_COMMIT_AGE_DAYS = 45
DB_DIR = "target/advisories/db"
DB_STAMP = "target/advisories/db.fetched"
NPM_RECORDS = "target/advisories/npm"

RUSTSEC_ID = re.compile(r"^RUSTSEC-[0-9]{4}-[0-9]{4}$")
GHSA_ID = re.compile(r"^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$")
GHSA_IN_URL = re.compile(r"(GHSA(?:-[23456789cfghjmpqrvwx]{4}){3})")
INTEGRITY = re.compile(r"^sha(512|384|256|1)-[A-Za-z0-9+/]+={0,2}$")
PNPM_RESOLUTION = re.compile(r"^\{integrity: (sha(?:512|384|256|1)-[A-Za-z0-9+/]+={0,2})\}$")
CONTROL = re.compile("[\x00-\x1f\x7f-\x9f  ‎‏‪-‮⁦-⁩]")

REFUSED_LOCKFILES = {"yarn.lock", "bun.lock", "bun.lockb", "npm-shrinkwrap.json"}
REFUSED_CONFIGS = {"deny.toml", "audit.toml"}
# pnpm hooks can resolve or fetch packages from anywhere (FU-303 records the
# rest of pnpm's plugin surface).
REFUSED_HOOKS = {".pnpmfile.cjs", ".pnpmfile.mjs", ".pnpmfile.js"}
GIT_SHA = re.compile(r"^[0-9a-f]{40}([0-9a-f]{24})?$")


@dataclass(frozen=True, order=True)
class Finding:
    path: str
    rule: str
    detail: str

    def __str__(self) -> str:
        return f"{self.path}: {self.rule}: {self.detail}"


@dataclass(frozen=True)
class Ignore:
    id: str
    ecosystem: str
    reason: str
    added: dt.date
    expires: dt.date


def clean(text: object, limit: int = 200) -> str:
    """Fetched text, safe to print: control and bidi characters replaced, cut."""
    s = CONTROL.sub("?", str(text))
    return s if len(s) <= limit else s[: limit - 1] + "…"


# ------------------------------------------------------------------ ignores

IGNORE_KEYS = {"id", "ecosystem", "reason", "added", "expires"}


def parse_ignores(text: str) -> tuple[list[Ignore], list[Finding]]:
    """The reviewed ignore file: `[[ignore]]` entries, each with every key in
    IGNORE_KEYS and no other, dates as TOML dates, an expiry at most 90 days
    after it was added, and no id twice."""
    p = IGNORES
    try:
        doc = tomllib.loads(text)
    except tomllib.TOMLDecodeError as e:
        return [], [Finding(p, "unreadable", clean(e))]
    findings: list[Finding] = []
    for key in sorted(set(doc) - {"ignore"}):
        findings.append(Finding(p, "unknown-key", f"top-level `{clean(key)}` (only [[ignore]] entries)"))
    raw = doc.get("ignore", [])
    if not isinstance(raw, list):
        return [], findings + [Finding(p, "unknown-key", "`ignore` must be an array of tables ([[ignore]])")]
    entries: list[Ignore] = []
    seen: set[str] = set()
    for n, e in enumerate(raw, 1):
        where = f"entry {n}"
        if not isinstance(e, dict):
            findings.append(Finding(p, "bad-entry", f"{where} is not a table"))
            continue
        bad = False
        for key in sorted(set(e) - IGNORE_KEYS):
            findings.append(Finding(p, "unknown-key", f"{where}: `{clean(key)}`"))
            bad = True
        for key in sorted(IGNORE_KEYS - set(e)):
            findings.append(Finding(p, "missing-key", f"{where}: `{key}`"))
            bad = True
        if bad:
            continue
        iid, eco, reason, added, expires = (e[k] for k in ("id", "ecosystem", "reason", "added", "expires"))
        where = f"entry {n} ({clean(iid)})"
        if eco not in ("cargo", "npm"):
            findings.append(Finding(p, "bad-ecosystem", f"{where}: `{clean(eco)}` (cargo or npm)"))
            continue
        pattern = RUSTSEC_ID if eco == "cargo" else GHSA_ID
        if not isinstance(iid, str) or not pattern.match(iid):
            want = "RUSTSEC-YYYY-NNNN" if eco == "cargo" else "GHSA-xxxx-xxxx-xxxx"
            findings.append(Finding(p, "bad-id", f"{where}: a {eco} ignore names a {want} id"))
            continue
        if not isinstance(reason, str) or not reason.strip():
            findings.append(Finding(p, "no-reason", f"{where}: the reason is empty"))
            continue
        if type(added) is not dt.date or type(expires) is not dt.date:
            findings.append(Finding(p, "bad-date", f"{where}: `added` and `expires` are TOML dates (YYYY-MM-DD)"))
            continue
        if expires < added:
            findings.append(Finding(p, "bad-date", f"{where}: expires before it was added"))
            continue
        if (expires - added).days > MAX_IGNORE_DAYS:
            findings.append(
                Finding(p, "expiry-too-far", f"{where}: expires {(expires - added).days} days after it was added (at most {MAX_IGNORE_DAYS})")
            )
            continue
        if iid in seen:
            findings.append(Finding(p, "duplicate", f"{where}: listed twice"))
            continue
        seen.add(iid)
        entries.append(Ignore(iid, eco, reason, added, expires))
    return entries, findings


def expired_ignores(entries: list[Ignore], today: dt.date) -> list[Finding]:
    """An ignore past its expiry fails, whether or not the advisory still applies."""
    return [
        Finding(IGNORES, "expired", f"{e.id} expired on {e.expires.isoformat()}; fix the dependency or renew the ignore in review")
        for e in entries
        if today > e.expires
    ]


# ------------------------------------------------------------- cargo-deny


def toml_str(s: str) -> str:
    # A TOML basic string: JSON's escapes are a subset TOML accepts.
    return json.dumps(clean(s, 500), ensure_ascii=True)


def deny_config(entries: list[Ignore], db_path: str) -> str:
    """The gate's own cargo-deny config. Nothing committed feeds it except the
    cargo entries of the reviewed ignore file."""
    ignores = ",\n".join(
        f"    {{ id = {toml_str(e.id)}, reason = {toml_str(e.reason)} }}" for e in entries if e.ecosystem == "cargo"
    )
    return "\n".join(
        [
            "# Generated by the gate (development/scripts/advisories/advisories.py). Never committed.",
            "[graph]",
            "all-features = true",
            "",
            "[advisories]",
            f"db-path = {toml_str(db_path)}",
            f"db-urls = [{toml_str(RUSTSEC_URL)}]",
            # The gate checks the fetch stamp (7 days) and the newest commit
            # (45 days) itself; cargo-deny's bound, the newer of the clone's
            # mtimes and its newest commit, is set to the looser one so it
            # never fails a database the gate accepts.
            f'maximum-db-staleness = "P{MAX_DB_COMMIT_AGE_DAYS}D"',
            'unmaintained = "all"',
            'unsound = "all"',
            'yanked = "deny"',
            'unused-ignored-advisory = "deny"',
            "ignore = [" + ("\n" + ignores + ",\n" if ignores else "") + "]",
            "",
            "[sources]",
            'unknown-registry = "deny"',
            'unknown-git = "deny"',
            'allow-registry = ["https://github.com/rust-lang/crates.io-index"]',
            "allow-git = []",
            "",
        ]
    )


def cargo_findings(output: str, rc: int) -> list[Finding]:
    """cargo-deny's JSON lines. Any error or warning diagnostic and any error
    log is a finding; output that can't be read, a missing summary, or a
    failing exit with nothing to show for it are findings too (fail closed)."""
    p = "Cargo.lock"
    findings: list[Finding] = []
    summary = False
    for line in output.splitlines():
        if not line.strip():
            continue
        try:
            d = json.loads(line)
        except json.JSONDecodeError:
            findings.append(Finding(p, "cargo-deny", f"unreadable output: {clean(line, 120)}"))
            continue
        if not isinstance(d, dict):
            findings.append(Finding(p, "cargo-deny", f"unreadable output: {clean(line, 120)}"))
            continue
        kind = d.get("type")
        f = d.get("fields") if isinstance(d.get("fields"), dict) else {}
        if kind == "summary":
            summary = True
        elif kind == "log":
            if str(f.get("level", "")).upper() == "ERROR":
                findings.append(Finding(p, "cargo-deny", clean(f.get("message", ""))))
        elif kind == "diagnostic":
            if f.get("severity") not in ("error", "warning"):
                continue
            code = clean(f.get("code") or "diagnostic", 60)
            adv = f.get("advisory") if isinstance(f.get("advisory"), dict) else None
            if adv:
                crates = []
                for g in f.get("graphs") or []:
                    k = g.get("Krate") if isinstance(g, dict) else None
                    if isinstance(k, dict):
                        crates.append(f"{clean(k.get('name'), 60)} {clean(k.get('version'), 40)}")
                findings.append(
                    Finding(p, "advisory", f"{clean(adv.get('id'), 40)} {', '.join(crates) or '?'}: {clean(adv.get('title', ''))} ({code})")
                )
            elif code == "advisory-not-detected":
                spans = [clean(lb.get("span"), 60) for lb in f.get("labels") or [] if isinstance(lb, dict)]
                findings.append(Finding(IGNORES, "unused-ignore", f"{spans[0] if spans else '?'} matches no advisory; remove it"))
            else:
                spans = [clean(lb.get("span"), 120) for lb in f.get("labels") or [] if isinstance(lb, dict)]
                findings.append(Finding(p, code, clean(f.get("message", "")) + (f" ({'; '.join(spans)})" if spans else "")))
        else:
            findings.append(Finding(p, "cargo-deny", f"unexpected output: {clean(line, 120)}"))
    if not summary and not findings:
        findings.append(Finding(p, "cargo-deny", f"no summary in its output (exit {rc}); the check did not finish"))
    if rc != 0 and not findings:
        findings.append(Finding(p, "cargo-deny", f"exited {rc} with no diagnostic"))
    return sorted(set(findings))


# --------------------------------------------------------------- lockfiles


def lockfile_set(tracked: list[str]) -> tuple[dict[str, list[str]], list[Finding]]:
    """Every tracked lockfile, by kind. A kind the gate can't audit, or a
    Cargo.lock anywhere but the root, is a finding."""
    kinds: dict[str, list[str]] = {"cargo": [], "pnpm": [], "npm": []}
    findings: list[Finding] = []
    for path in sorted(tracked):
        base = posixpath.basename(path)
        if base == "Cargo.lock":
            if path == "Cargo.lock":
                kinds["cargo"].append(path)
            else:
                findings.append(Finding(path, "unaudited-lockfile", "a nested Cargo.lock is not audited; the workspace has one lockfile, at the root"))
        elif base == "pnpm-lock.yaml":
            kinds["pnpm"].append(path)
        elif base == "package-lock.json":
            kinds["npm"].append(path)
        elif base in REFUSED_LOCKFILES:
            findings.append(Finding(path, "unaudited-lockfile", f"the gate can't audit {base}; use pnpm"))
    return kinds, findings


def refused_configs(tracked: list[str]) -> list[Finding]:
    """Checker config a PR could weaken: the gate builds its own. And pnpm
    hook files, which can resolve packages from anywhere."""
    out = []
    for path in sorted(tracked):
        base = posixpath.basename(path)
        if base in REFUSED_CONFIGS:
            out.append(Finding(path, "refused-config", "advisory-checker config is not allowed (the gate builds its own; ignores go in " + IGNORES + ")"))
        elif base in REFUSED_HOOKS:
            out.append(Finding(path, "refused-config", f"pnpm hooks can change where packages come from (dependencies come only from {NPM_REGISTRY})"))
    return out


# A top-level key of a plain block-style YAML mapping, at column 0.
YAML_TOP_KEY = re.compile(r"""^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*|'[^']*'|"[^"\\]*")[ ]*:(?:[ ]|$)""")
YAML_EXPLICIT_KEY = re.compile(r"(?:^|\s)\?(?:\s|$)")
YAML_MERGE_KEY = re.compile(r"""(?:^|[\s{,])["']?<<["']?\s*:""")
YAML_ANCHOR_OR_ALIAS = re.compile(r"(?:^|[\s\[{,])[&*][^\s\[\]{},]")
YAML_TAG = re.compile(r"(?:^|[\s\[{,])!")


def workspace_yaml_style(text: str, path: str) -> list[Finding]:
    """The line checks below only hold for plain block-style YAML, so a
    pnpm-workspace.yaml in any other style is refused (fail closed): a flow
    collection or anything but a plain or quoted key at the top level (a
    `{...}` document, a `? key`, a `<<` merge, a tag), an anchor or alias,
    a tab, more than one document, or a top level that isn't at column 0."""
    out = []
    seen_content = seen_marker = False
    for n, line in enumerate(text.splitlines(), 1):
        if "\t" in line:
            out.append(Finding(path, "refused-config", f"line {n}: a tab (only plain block-style YAML is read)"))
            continue
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        content = re.sub(r"\s#.*$", "", line)
        if line == "---" or line.startswith("--- "):
            if seen_content or seen_marker or line != "---":
                out.append(Finding(path, "refused-config", f"line {n}: a second document or content after `---` (only one plain block-style document is read)"))
            seen_marker = True
            continue
        if line[0] != " ":
            if not YAML_TOP_KEY.match(line):
                out.append(Finding(path, "refused-config", f"line {n}: not a plain top-level key (flow collections, `?` keys, `<<`, tags, directives and document markers are refused)"))
        elif not seen_content:
            out.append(Finding(path, "refused-config", f"line {n}: the top level must start at column 0"))
        seen_content = True
        for pattern, what in (
            (YAML_EXPLICIT_KEY, "a `?` key"),
            (YAML_MERGE_KEY, "a `<<` merge key"),
            (YAML_ANCHOR_OR_ALIAS, "an anchor or alias"),
            (YAML_TAG, "a tag"),
        ):
            if pattern.search(content):
                out.append(Finding(path, "refused-config", f"line {n}: {what} (only plain block-style YAML is read)"))
    return out


def workspace_audit_config(text: str, path: str) -> list[Finding]:
    """pnpm drops ignored advisories from its report, so audit settings in a
    pnpm-workspace.yaml are refused: ignores live only in the reviewed file."""
    out = []
    for n, line in enumerate(text.splitlines(), 1):
        m = re.match(r"""^\s*["']?(audit|auditConfig)["']?\s*:""", line)
        if m:
            out.append(Finding(path, "refused-config", f"line {n}: `{m.group(1)}` (ignores go in {IGNORES})"))
    return out


def workspace_registry_config(text: str, path: str) -> list[Finding]:
    """A registry override in a pnpm-workspace.yaml makes installs resolve
    from elsewhere while the lockfile (integrity only) and the audit (asked of
    npmjs) both look clean, so it is refused."""
    out = []
    for n, line in enumerate(text.splitlines(), 1):
        m = re.match(r"""^\s*["']?((?:@[^\s:'"]+:)?registry|registries)["']?\s*:""", line)
        if m:
            out.append(Finding(path, "refused-config", f"line {n}: `{m.group(1)}` (dependencies come only from {NPM_REGISTRY})"))
    return out


def npmrc_settings(text: str, path: str) -> list[Finding]:
    """A tracked .npmrc may hold comments and blank lines only. pnpm honours
    settings from it that `pnpm config list` doesn't report (`https-proxy`
    and `strict-ssl` route the audit through another host; checked with
    pnpm 12.26.0), so the effective-config check can't be trusted with one,
    and pnpm's own settings go in pnpm-workspace.yaml. Every other line is
    refused, whatever its key (`registry`, `omit`, a bare key, a section)."""
    out = []
    for n, line in enumerate(text.splitlines(), 1):
        t = line.strip()
        if not t or t[0] in "#;":
            continue
        key = t.split("=", 1)[0].strip().strip("'\"")
        if re.fullmatch(r"(@[^\s:]+:)?registry", key, re.IGNORECASE):
            why = f"dependencies come only from {NPM_REGISTRY}"
        else:
            why = "a tracked .npmrc may hold no settings: pnpm honours proxy and TLS settings from it that its config list doesn't show; pnpm settings go in pnpm-workspace.yaml"
        out.append(Finding(path, "refused-config", f"line {n}: `{clean(key, 80)}` ({why})"))
    return out


def is_cargo_config(path: str) -> bool:
    return posixpath.basename(posixpath.dirname(path)) == ".cargo" and posixpath.basename(path) in ("config", "config.toml")


def cargo_config_registry(text: str, path: str) -> list[Finding]:
    """A tracked .cargo/config(.toml) with [source] (source replacement: the
    lockfile still says crates.io), [registry] or [registries] is refused.
    One that can't be read is refused too (fail closed)."""
    try:
        doc = tomllib.loads(text)
    except tomllib.TOMLDecodeError as e:
        return [Finding(path, "refused-config", f"unreadable, so its registry settings can't be checked: {clean(e)}")]
    return [
        Finding(path, "refused-config", f"`[{k}]` (crates come only from crates.io)")
        for k in ("registries", "registry", "source")
        if k in doc
    ]


def package_json_audit_config(text: str, path: str) -> list[Finding]:
    """The same for a package.json's `pnpm` field."""
    try:
        doc = json.loads(text)
    except json.JSONDecodeError:
        return []
    pn = doc.get("pnpm") if isinstance(doc, dict) else None
    if isinstance(pn, dict):
        return [Finding(path, "refused-config", f"`pnpm.{k}` (ignores go in {IGNORES})") for k in sorted(pn) if k in ("audit", "auditConfig")]
    return []


def cargo_sources(lock_text: str, path: str = "Cargo.lock") -> list[Finding]:
    """Every crate comes from crates.io, or is a path (workspace) crate."""
    try:
        doc = tomllib.loads(lock_text)
    except tomllib.TOMLDecodeError as e:
        return [Finding(path, "unreadable", clean(e))]
    out = []
    for pkg in doc.get("package", []):
        if not isinstance(pkg, dict):
            out.append(Finding(path, "unreadable", "a [[package]] that is not a table"))
            continue
        src = pkg.get("source")
        if src is None or src in CRATES_IO_SOURCES:
            continue
        out.append(
            Finding(path, "source", f"{clean(pkg.get('name'), 60)} {clean(pkg.get('version'), 40)} comes from {clean(src)}; only crates.io is allowed, as no advisory database matches anything else")
        )
    return out


def _inside(base_dir: str, rel: str) -> bool:
    joined = posixpath.normpath(posixpath.join(base_dir, rel))
    return not (joined == ".." or joined.startswith("../") or posixpath.isabs(rel))


def pnpm_sources(lock_text: str, path: str) -> list[Finding]:
    """A pnpm lockfile (v9, one or more YAML documents), read line by line:
    every package resolves from the default registry by integrity hash alone
    (a tarball, git or directory resolution is a finding), and every `link:`
    stays inside the lockfile's directory."""
    out: list[Finding] = []
    section = None
    importer = None
    pkg = None
    resolved: dict[str, bool] = {}
    for n, line in enumerate(lock_text.splitlines(), 1):
        if line.strip() == "---":
            section = None
            continue
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if not line.startswith(" "):
            section = line.split(":", 1)[0].strip()
            pkg = importer = None
            continue
        if section == "packages":
            m = re.match(r"^  (\S.*):$", line)
            if m:
                pkg = m.group(1).strip("'\"")
                resolved.setdefault(pkg, False)
                continue
            m = re.match(r"^    resolution:(.*)$", line)
            if m and pkg is not None:
                resolved[pkg] = True
                if not PNPM_RESOLUTION.match(m.group(1).strip()):
                    out.append(
                        Finding(path, "source", f"line {n}: {clean(pkg, 80)} resolves to {clean(m.group(1).strip(), 120)}; only the npm registry, by integrity hash, is allowed")
                    )
        elif section == "importers":
            m = re.match(r"^  (\S.*):$", line)
            if m:
                importer = m.group(1).strip("'\"")
                continue
            m = re.match(r"^\s+version: (.*)$", line)
            if m and importer is not None:
                v = m.group(1).strip().strip("'\"")
                if v.startswith("link:") and not _inside(importer, v[5:]):
                    out.append(Finding(path, "source", f"line {n}: {clean(importer, 80)} links outside the workspace: {clean(v, 120)}"))
                elif v.startswith("file:"):
                    out.append(Finding(path, "source", f"line {n}: {clean(importer, 80)} depends on {clean(v, 120)}; only the npm registry is allowed"))
    for name, ok in sorted(resolved.items()):
        if not ok:
            out.append(Finding(path, "source", f"{clean(name, 80)} has no resolution"))
    return out


def npm_sources(lock_text: str, path: str) -> list[Finding]:
    """An npm lockfile (v2 or v3): every package is `resolved` from the npm
    registry with an integrity hash, or is a link inside its directory."""
    try:
        doc = json.loads(lock_text)
    except json.JSONDecodeError as e:
        return [Finding(path, "unreadable", clean(e))]
    if not isinstance(doc, dict) or doc.get("lockfileVersion") not in (2, 3) or not isinstance(doc.get("packages"), dict):
        return [Finding(path, "unreadable", "only npm lockfileVersion 2 or 3 (with `packages`) can be audited")]
    out = []
    for key, pkg in sorted(doc["packages"].items()):
        if key == "":
            continue
        if not isinstance(pkg, dict):
            out.append(Finding(path, "unreadable", f"{clean(key, 80)} is not an object"))
            continue
        if pkg.get("link") is True:
            if not isinstance(pkg.get("resolved"), str) or not _inside("", pkg["resolved"]):
                out.append(Finding(path, "source", f"{clean(key, 80)} links outside the workspace: {clean(pkg.get('resolved'), 120)}"))
            continue
        if pkg.get("inBundle") is True:
            continue
        res, integ = pkg.get("resolved"), pkg.get("integrity")
        if not isinstance(res, str) or not res.startswith(NPM_REGISTRY):
            out.append(Finding(path, "source", f"{clean(key, 80)} resolves to {clean(res, 120)}; only {NPM_REGISTRY} is allowed"))
        elif not isinstance(integ, str) or not INTEGRITY.match(integ):
            out.append(Finding(path, "source", f"{clean(key, 80)} has no integrity hash"))
    return out


# ------------------------------------------------------------- npm records


def record_slug(lockfile: str) -> str:
    return lockfile.replace("/", "__") + ".json"


def report_problem(report: object, tool: str) -> str | None:
    """Why a registry audit answer can't be judged, or None."""
    if not isinstance(report, dict):
        return "the report is not a JSON object"
    if "error" in report:
        err = report.get("error")
        msg = report.get("message") or (err.get("summary") if isinstance(err, dict) else err)
        return f"the registry answered with an error: {clean(msg)}"
    if tool == "pnpm":
        if not isinstance(report.get("advisories"), dict):
            return "a pnpm report has an `advisories` object"
    elif tool == "npm":
        if report.get("auditReportVersion") != 2 or not isinstance(report.get("vulnerabilities"), dict):
            return "an npm report has auditReportVersion 2 and a `vulnerabilities` object"
    else:
        return f"unknown tool {clean(tool, 20)}"
    return None


def report_advisories(report: dict, tool: str) -> list[tuple[str, str, str, str]]:
    """(GHSA id, package@version, severity, title) for each advisory a report names."""
    out = []
    if tool == "pnpm":
        for adv in report["advisories"].values():
            if not isinstance(adv, dict):
                out.append(("?", "?", "?", "unreadable advisory"))
                continue
            gid = adv.get("github_advisory_id") or (GHSA_IN_URL.search(str(adv.get("url", ""))) or [None, "?"])[1]
            versions = sorted({str(f.get("version")) for f in adv.get("findings") or [] if isinstance(f, dict)}) or ["?"]
            for v in versions:
                out.append((str(gid), f"{adv.get('module_name')}@{v}", str(adv.get("severity")), str(adv.get("title", ""))))
    else:
        for name, vuln in report["vulnerabilities"].items():
            if not isinstance(vuln, dict):
                out.append(("?", str(name), "?", "unreadable advisory"))
                continue
            for via in vuln.get("via") or []:
                if not isinstance(via, dict):
                    continue  # another package's advisory, reported under that package
                m = GHSA_IN_URL.search(str(via.get("url", "")))
                out.append((m.group(1) if m else "?", f"{via.get('name', name)}@{vuln.get('range', '?')}", str(via.get("severity")), str(via.get("title", ""))))
    return out


def npm_findings(
    record: object, lockfile: str, lockfile_sha256: str, today: dt.date, ignores: list[Ignore]
) -> tuple[list[Finding], set[str]]:
    """Judges the recorded registry answer for one npm lockfile. Returns the
    findings and the ignore ids it used."""
    used: set[str] = set()
    hint = "run check.sh --only tools"
    if record is None:
        return [Finding(lockfile, "no-advisory-data", f"no audit record for this lockfile; {hint}")], used
    if not isinstance(record, dict):
        return [Finding(lockfile, "no-advisory-data", f"the audit record is malformed; {hint}")], used
    if record.get("lockfile") != lockfile or record.get("sha256") != lockfile_sha256:
        return [Finding(lockfile, "no-advisory-data", f"the audit record is for another version of this lockfile; {hint}")], used
    try:
        fetched = dt.datetime.fromisoformat(str(record.get("fetched_at"))).astimezone(dt.timezone.utc).date()
    except ValueError:
        return [Finding(lockfile, "no-advisory-data", f"the audit record has no readable fetched_at; {hint}")], used
    if fetched > today:
        return [Finding(lockfile, "no-advisory-data", f"the audit record is dated in the future ({fetched.isoformat()}); {hint}")], used
    if (today - fetched).days > MAX_DATA_AGE_DAYS:
        return [Finding(lockfile, "stale-advisory-data", f"the audit record is from {fetched.isoformat()}, over {MAX_DATA_AGE_DAYS} days old; {hint}")], used
    tool = str(record.get("tool"))
    problem = report_problem(record.get("report"), tool)
    if problem:
        return [Finding(lockfile, "no-advisory-data", f"{problem}; {hint}")], used
    npm_ignores = {e.id for e in ignores if e.ecosystem == "npm"}
    out = []
    for gid, pkg, sev, title in report_advisories(record["report"], tool):
        if gid in npm_ignores:
            used.add(gid)
            continue
        out.append(Finding(lockfile, "advisory", f"{clean(gid, 40)} {clean(pkg, 100)} ({clean(sev, 20)}): {clean(title)}"))
    return sorted(set(out)), used


def config_inputs(lockfile: str) -> list[str]:
    """The tracked files that can set an npm or pnpm lockfile's effective
    config: `.npmrc` and `pnpm-workspace.yaml` in its directory and every
    directory above it, and its own `package.json`."""
    d = posixpath.dirname(lockfile)
    out = [posixpath.join(d, "package.json")]
    while True:
        out += [posixpath.join(d, ".npmrc"), posixpath.join(d, "pnpm-workspace.yaml")]
        if not d:
            return out
        d = posixpath.dirname(d)


# The only effective settings that may differ from the tool's own defaults
# (`config list --json` in an empty directory, same environment). Every
# other setting must match them, whatever it is: an unknown setting fails
# closed, so a setting that narrows the audit (`omit`, `include`,
# `production`, `workspace`), reroutes it (`registry`, proxies, `strictSsl`,
# `ca`/`cafile`/`cert`/`key`, `local-address`) or runs code (`pnpmfile`,
# hooks) never needs a name here to be refused. Each entry is a pnpm setting
# that the repo uses and that changes neither where packages come from nor
# what the audit reports (the audit reads the lockfile); a new one needs a
# reason here, in a reviewed change to this file.
ALLOWED_SETTINGS = {
    "packages": "the workspace's member directories (pnpm-workspace.yaml); the lockfile lists the same importers",
    "savePrefix": "the range `pnpm add` writes into package.json (D-16: exact versions)",
    "pmOnFail": "what pnpm does when its version isn't the project's pin; only `error` (ALLOWED_VALUES)",
    "strictDepBuilds": "a dependency's install script fails the install unless allowBuilds names it",
    "allowBuilds": "which dependencies' install scripts may run; the audit runs none (whether a script may run is for review)",
    "permissions": "per-package capability switches; the audit reads only the lockfile (what they allow is for review)",
}

# Allow-listed settings that may differ from the defaults only with one of
# these values. Any other pmOnFail (download, ignore, warn) lets a project's
# packageManager or devEngines pin pick the pnpm that audits: with download,
# `pnpm audit` fetches and runs another pnpm while `config list` runs this
# one, so the recorded config isn't the audit's (D-185). The tools step also
# passes --pm-on-fail=error to every pnpm call; this catches a record made
# without it.
ALLOWED_VALUES = {"pmOnFail": ("error",)}


def config_findings(config: object, lockfile: str, files: dict[str, str | None]) -> list[Finding]:
    """Judges the effective config the tools step recorded for one lockfile
    (`<tool> config list --json` in its directory, with an empty HOME and no
    npm_config_* variables), tied to the sha256 of each config file it read
    (`files`, None where absent). The registry must be npmjs, and every
    setting outside ALLOWED_SETTINGS must match the tool's defaults
    (`baseline`, the same command in an empty directory, same environment):
    the second layer behind the line checks, whatever spelling or setting a
    config file uses."""
    hint = "run check.sh --only tools"
    if not isinstance(config, dict) or not isinstance(config.get("effective"), dict) or not isinstance(config.get("baseline"), dict):
        return [Finding(lockfile, "no-advisory-data", f"the audit record has no effective config; {hint}")]
    if config.get("files") != files:
        return [Finding(lockfile, "no-advisory-data", f"the recorded config is for other versions of the config files; {hint}")]
    eff, base = config["effective"], config["baseline"]
    out = []
    if str(eff.get("registry", "")).rstrip("/") != NPM_REGISTRY.rstrip("/"):
        out.append(Finding(lockfile, "refused-config", f"the effective `registry` is {clean(eff.get('registry'), 120)} (dependencies come only from {NPM_REGISTRY})"))
    for key in sorted(set(eff) | set(base)):
        if key == "registry":
            continue
        if key in ALLOWED_SETTINGS and (key not in ALLOWED_VALUES or eff.get(key) in ALLOWED_VALUES[key]):
            continue
        if eff.get(key) != base.get(key):
            if key in ALLOWED_VALUES:
                why = f"{key} may differ from the defaults only as " + " or ".join(f"`{v}`" for v in ALLOWED_VALUES[key])
            elif key.lower().startswith("audit"):
                why = f"ignores go in {IGNORES}"
            elif re.search(r"registr", key, re.IGNORECASE):
                why = f"dependencies come only from {NPM_REGISTRY}"
            else:
                why = "only the settings in advisories.py's ALLOWED_SETTINGS may differ from the defaults"
            out.append(
                Finding(
                    lockfile,
                    "refused-config",
                    f"the effective `{clean(key, 60)}` is {clean(json.dumps(eff.get(key)), 120)}, not the default {clean(json.dumps(base.get(key)), 120)} ({why})",
                )
            )
    return out


def config_hashes(root: str, lockfile: str) -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    for rel in config_inputs(lockfile):
        p = os.path.join(root, rel)
        out[rel] = sha256_file(p) if os.path.isfile(p) else None
    return out


def unused_npm_ignores(ignores: list[Ignore], used: set[str]) -> list[Finding]:
    return [
        Finding(IGNORES, "unused-ignore", f"{e.id} matches no advisory in any npm lockfile; remove it")
        for e in ignores
        if e.ecosystem == "npm" and e.id not in used
    ]


# ----------------------------------------------------------- advisory DB


def stamp_date(stamp: object) -> tuple[dt.date | None, str | None]:
    """(fetch date, HEAD sha) from a fetch stamp, or (None, None)."""
    if not isinstance(stamp, dict) or not isinstance(stamp.get("head"), str) or not GIT_SHA.match(stamp["head"]):
        return None, None
    try:
        when = dt.datetime.fromisoformat(str(stamp.get("fetched_at")))
    except ValueError:
        return None, None
    if when.tzinfo is None:
        return None, None
    return when.astimezone(dt.timezone.utc).date(), stamp["head"]


def db_findings(
    dirs: list[str], origin: str | None, head: str | None, head_date: dt.date | None, stamp: object, today: dt.date
) -> list[Finding]:
    """The RustSec database the tools step cloned: exactly one, from the
    RustSec URL, stamped by the tools step at the HEAD it still has, fetched
    at most 7 days ago, and whose newest commit is at most 45 days old (a
    frozen mirror; upstream can be quiet for weeks)."""
    p = DB_DIR
    hint = "run check.sh --only tools"
    if not dirs:
        return [Finding(p, "no-advisory-data", f"no RustSec database; {hint}")]
    if len(dirs) != 1:
        return [Finding(p, "no-advisory-data", f"{len(dirs)} databases where one is expected: {', '.join(sorted(dirs))}; delete {p} and {hint}")]
    if origin != RUSTSEC_URL:
        return [Finding(p, "no-advisory-data", f"the database was cloned from {clean(origin)}, not {RUSTSEC_URL}; delete {p} and {hint}")]
    if head is None or head_date is None:
        return [Finding(p, "no-advisory-data", f"the database has no readable commit; delete {p} and {hint}")]
    if stamp is None:
        return [Finding(p, "no-advisory-data", f"the database has no fetch stamp ({DB_STAMP}); {hint}")]
    fetched, stamped_head = stamp_date(stamp)
    if fetched is None:
        return [Finding(p, "no-advisory-data", f"the fetch stamp is malformed; {hint}")]
    if stamped_head != head:
        return [Finding(p, "no-advisory-data", f"the database changed since it was fetched (stamped {clean(stamped_head, 12)}, now {clean(head, 12)}); {hint}")]
    if fetched > today:
        return [Finding(p, "no-advisory-data", f"the fetch stamp is dated in the future ({fetched.isoformat()}); {hint}")]
    if (today - fetched).days > MAX_DATA_AGE_DAYS:
        return [Finding(p, "stale-advisory-data", f"the database was fetched on {fetched.isoformat()}, over {MAX_DATA_AGE_DAYS} days ago; {hint}")]
    if (today - head_date).days > MAX_DB_COMMIT_AGE_DAYS:
        return [
            Finding(
                p,
                "stale-advisory-data",
                f"the newest advisory commit is from {head_date.isoformat()}, over {MAX_DB_COMMIT_AGE_DAYS} days old; is {RUSTSEC_URL} a frozen mirror? delete {p} and {hint}",
            )
        ]
    return []


# ------------------------------------------------------------------ shell


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_text(path: str) -> str:
    """utf-8, without a leading BOM (which would hide a config file's first
    key from the line checks, while npm and pnpm skip it)."""
    with open(path, encoding="utf-8-sig") as f:
        return f.read()


def git_out(args: list[str]) -> str | None:
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    try:
        r = subprocess.run(["git", *args], capture_output=True, text=True, env=env, check=False)
    except OSError:
        return None
    return r.stdout.strip() if r.returncode == 0 else None


def load_ignores(root: str) -> tuple[list[Ignore], list[Finding]]:
    path = os.path.join(root, IGNORES)
    if not os.path.isfile(path):
        return [], [Finding(IGNORES, "missing", "the ignore file is missing (it may hold no entries, but it must exist)")]
    return parse_ignores(read_text(path))


def cmd_pre(a: argparse.Namespace) -> int:
    root = a.root
    today = dt.date.fromisoformat(a.today)
    with open(a.tracked, "rb") as f:
        tracked = [p for p in f.read().decode("utf-8", "surrogateescape").split("\0") if p]
    findings: list[Finding] = []
    kinds, fs = lockfile_set(tracked)
    findings += fs
    findings += refused_configs(tracked)
    for path in tracked:
        base = posixpath.basename(path)
        if base == "pnpm-workspace.yaml":
            text = read_text(os.path.join(root, path))
            findings += workspace_yaml_style(text, path)
            findings += workspace_audit_config(text, path)
            findings += workspace_registry_config(text, path)
        elif base == ".npmrc":
            findings += npmrc_settings(read_text(os.path.join(root, path)), path)
        elif is_cargo_config(path):
            findings += cargo_config_registry(read_text(os.path.join(root, path)), path)
        elif base == "package.json" and "/node_modules/" not in f"/{path}":
            findings += package_json_audit_config(read_text(os.path.join(root, path)), path)
    entries, fs = load_ignores(root)
    findings += fs
    findings += expired_ignores(entries, today)

    cargo_ready = False
    if kinds["cargo"]:
        fs = cargo_sources(read_text(os.path.join(root, "Cargo.lock")))
        findings += fs
        db_root = os.path.join(root, DB_DIR)
        dirs = sorted(d for d in os.listdir(db_root) if d.startswith("advisory-db-")) if os.path.isdir(db_root) else []
        origin = head = head_date = stamp = None
        if len(dirs) == 1:
            db = os.path.join(db_root, dirs[0])
            origin = git_out(["-C", db, "config", "--get", "remote.origin.url"])
            line = git_out(["-C", db, "log", "-1", "--format=%H %cI"])
            if line and " " in line:
                head, when = line.split(" ", 1)
                try:
                    head_date = dt.datetime.fromisoformat(when).astimezone(dt.timezone.utc).date()
                except ValueError:
                    head_date = None
            stamp_path = os.path.join(root, DB_STAMP)
            if os.path.isfile(stamp_path):
                try:
                    stamp = json.loads(read_text(stamp_path))
                except (json.JSONDecodeError, UnicodeDecodeError):
                    stamp = "malformed"
        dbf = db_findings(dirs, origin, head, head_date, stamp, today)
        findings += dbf
        cargo_ready = not fs and not dbf
        with open(a.deny_config, "w", encoding="utf-8") as f:
            f.write(deny_config(entries, db_root))

    used: set[str] = set()
    for kind in ("pnpm", "npm"):
        for lock in kinds[kind]:
            text = read_text(os.path.join(root, lock))
            findings += pnpm_sources(text, lock) if kind == "pnpm" else npm_sources(text, lock)
            rec_path = os.path.join(root, NPM_RECORDS, record_slug(lock))
            record = None
            if os.path.isfile(rec_path):
                try:
                    record = json.loads(read_text(rec_path))
                except (json.JSONDecodeError, UnicodeDecodeError):
                    record = "malformed"
            fs, u = npm_findings(record, lock, sha256_file(os.path.join(root, lock)), today, entries)
            findings += fs
            used |= u
            if not fs or all(f.rule == "advisory" for f in fs):
                findings += config_findings(record.get("config"), lock, config_hashes(root, lock))
    findings += unused_npm_ignores(entries, used)

    if cargo_ready:
        open(a.cargo_ready, "w").close()
    for f in sorted(set(findings)):
        print(f)
    return 1 if findings else 0


def cmd_cargo(a: argparse.Namespace) -> int:
    findings = cargo_findings(sys.stdin.read(), a.rc)
    for f in findings:
        print(f)
    return 1 if findings else 0


def cmd_stamp(a: argparse.Namespace) -> int:
    """After the tools step fetched the database: when, and at which HEAD."""
    db_root = os.path.join(a.root, DB_DIR)
    dirs = sorted(d for d in os.listdir(db_root) if d.startswith("advisory-db-")) if os.path.isdir(db_root) else []
    if len(dirs) != 1:
        print(Finding(DB_DIR, "no-advisory-data", f"{len(dirs)} databases where one is expected; nothing stamped"))
        return 1
    head = git_out(["-C", os.path.join(db_root, dirs[0]), "rev-parse", "HEAD"])
    if not head or not GIT_SHA.match(head):
        print(Finding(DB_DIR, "no-advisory-data", "the database has no readable commit; nothing stamped"))
        return 1
    out = os.path.join(a.root, DB_STAMP)
    stamp = {"fetched_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(), "head": head}
    with open(out + ".part", "w", encoding="utf-8") as f:
        json.dump(stamp, f)
        f.write("\n")
    os.replace(out + ".part", out)
    return 0


def cmd_deny_config(a: argparse.Namespace) -> int:
    entries, findings = load_ignores(a.root)
    with open(a.out, "w", encoding="utf-8") as f:
        f.write(deny_config(entries, a.db_path))
    for f in findings:
        print(f)
    return 0


def cmd_record(a: argparse.Namespace) -> int:
    lock = a.lockfile
    if a.rc not in (0, 1):
        print(Finding(lock, "audit-failed", f"{a.tool} audit exited {a.rc}"))
        return 1
    try:
        report = json.loads(read_text(a.report))
    except (json.JSONDecodeError, UnicodeDecodeError, OSError) as e:
        print(Finding(lock, "audit-failed", f"{a.tool} audit's output is not JSON: {clean(e)}"))
        return 1
    problem = report_problem(report, a.tool)
    if problem:
        print(Finding(lock, "audit-failed", problem))
        return 1
    try:
        effective = json.loads(read_text(a.config))
        baseline = json.loads(read_text(a.baseline))
    except (json.JSONDecodeError, UnicodeDecodeError, OSError) as e:
        print(Finding(lock, "audit-failed", f"{a.tool} config list's output is not JSON: {clean(e)}"))
        return 1
    if not isinstance(effective, dict) or not isinstance(baseline, dict):
        print(Finding(lock, "audit-failed", f"{a.tool} config list's output is not a JSON object"))
        return 1
    record = {
        "lockfile": lock,
        "sha256": sha256_file(os.path.join(a.root, lock)),
        "fetched_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
        "tool": a.tool,
        "registry": NPM_REGISTRY,
        "report": report,
        "config": {"files": config_hashes(a.root, lock), "effective": effective, "baseline": baseline},
    }
    os.makedirs(a.out_dir, exist_ok=True)
    out = os.path.join(a.out_dir, record_slug(lock))
    with open(out + ".part", "w", encoding="utf-8") as f:
        json.dump(record, f, indent=1, sort_keys=True)
    os.replace(out + ".part", out)
    n = len(report_advisories(report, a.tool))
    print(f"  {lock}: recorded the registry's answer ({n} advisories)")
    return 0


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(prog="advisories.py")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("pre")
    p.add_argument("--root", required=True)
    p.add_argument("--tracked", required=True)
    p.add_argument("--today", required=True)
    p.add_argument("--deny-config", required=True)
    p.add_argument("--cargo-ready", required=True)
    p = sub.add_parser("cargo")
    p.add_argument("--rc", type=int, required=True)
    p = sub.add_parser("stamp")
    p.add_argument("--root", required=True)
    p = sub.add_parser("deny-config")
    p.add_argument("--root", required=True)
    p.add_argument("--db-path", required=True)
    p.add_argument("--out", required=True)
    p = sub.add_parser("record")
    p.add_argument("--root", required=True)
    p.add_argument("--lockfile", required=True)
    p.add_argument("--tool", choices=("pnpm", "npm"), required=True)
    p.add_argument("--rc", type=int, required=True)
    p.add_argument("--report", required=True)
    p.add_argument("--config", required=True)
    p.add_argument("--baseline", required=True)
    p.add_argument("--out-dir", required=True)
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 2 if e.code else 0
    return {"pre": cmd_pre, "cargo": cmd_cargo, "stamp": cmd_stamp, "deny-config": cmd_deny_config, "record": cmd_record}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
