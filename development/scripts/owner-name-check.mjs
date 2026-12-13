#!/usr/bin/env node
// The owner-name check (PLAT-0006, D-104, FU-207): no file under crates/ or
// edge/ names the upstream Owner. The name's parts come from the repository
// variable POLYPHONY_UPSTREAM_OWNER_NAMES (one per line, or comma-separated;
// never in the repo), matched case-insensitively after NFKC, so a host built
// from a surname is caught too. Findings print "<path>:<line>: names the
// upstream Owner (term N)": never a term or the line's text, so a public
// log can't echo the variable. A file may be skipped only through the dated
// allowlist (ALLOWLIST_PATH: "<path>  <YYYY-MM-DD>  <FU-nnn>" a line) while
// its follow-up is open in the follow-ups table; an entry whose file no
// longer names the Owner is itself a finding, so the list only shrinks.
// A hygiene check, not a control: a name spelt to dodge it gets past it.
//
// Usage: owner-name-check.mjs [repo]
// Exit: 0 clean; 1 a finding, a bad term, or the variable unset when
// OWNER_NAME_CHECK_REQUIRED=true; 3 skipped (the variable is unset, as on
// a fork's or Dependabot's pull request, or locally).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const VARIABLE = "POLYPHONY_UPSTREAM_OWNER_NAMES";
export const REQUIRED = "OWNER_NAME_CHECK_REQUIRED";
export const ALLOWLIST_PATH = "development/scripts/owner-name-allowlist.txt";
export const FOLLOWUPS_PATH = "development/backlog/followups.md";
export const FOLLOWUPS_DIR = "development/backlog/followups";
export const SCOPE = Object.freeze(["crates", "edge"]);
export const MIN_TERM = 3;
export const SKIPPED = 3;

/** Case- and width-folded text: NFKC, then lower case. */
export function fold(s) {
  return s.normalize("NFKC").toLowerCase().normalize("NFKC");
}

/** The terms from the variable's value; a term under MIN_TERM is refused by position. */
export function parseTerms(value) {
  const terms = [];
  const raw = String(value ?? "").split(/[\n,]/).map((t) => fold(t.trim())).filter((t) => t !== "");
  for (let i = 0; i < raw.length; i++) {
    if ([...raw[i]].length < MIN_TERM) return { ok: false, reason: `term ${i + 1} is shorter than ${MIN_TERM} characters (it would match too much)` };
    terms.push(raw[i]);
  }
  return { ok: true, terms };
}

/** Whether a repo path is in the check's scope (D-104: crates/ and edge/). */
export function inScope(path) {
  return SCOPE.some((d) => path.startsWith(`${d}/`));
}

const ENTRY_RE = /^(\S+)\s+(\d{4}-\d{2}-\d{2})\s+(FU-\d{3,})$/;

function realDate(s) {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** The allowlist's entries and its problems, each with its 1-based line. */
export function parseAllowlist(text) {
  const entries = [];
  const problems = [];
  const seen = new Set();
  String(text).split("\n").forEach((rawLine, i) => {
    const line = i + 1;
    const t = rawLine.trim();
    if (t === "" || t.startsWith("#")) return;
    const m = ENTRY_RE.exec(t);
    if (!m) return problems.push({ line, reason: "not '<path>  <YYYY-MM-DD>  <FU-nnn>'" });
    const [, path, date, fu] = m;
    if (!realDate(date)) return problems.push({ line, reason: `${date} is not a date` });
    if (!inScope(path)) return problems.push({ line, reason: `${path} is outside crates/ and edge/` });
    if (seen.has(path)) return problems.push({ line, reason: `${path} is listed twice` });
    seen.add(path);
    entries.push({ path, date, fu, line });
  });
  return { entries, problems };
}

/** The follow-up ids whose status cell starts with "open". */
export function openFollowups(markdown) {
  const out = new Set();
  for (const row of String(markdown).split("\n")) {
    const cells = row.split("|").map((c) => c.trim());
    if (cells.length < 4 || !/^FU-\d{3,}$/.test(cells[1])) continue;
    const status = cells[cells.length - 2];
    if (/^open\b/i.test(status)) out.add(cells[1]);
  }
  return out;
}

/** Open follow-ups among one-file-per-entry texts (PLAT-0011): `id:` and `status:` front matter. */
export function openFollowupFiles(texts) {
  const out = new Set();
  for (const text of texts) {
    const id = /^id: (FU-\d{3,})$/m.exec(String(text));
    const status = /^status: "?(.*?)"?$/m.exec(String(text));
    if (id && status && /^open\b/i.test(status[1])) out.add(id[1]);
  }
  return out;
}

/**
 * Findings for files ([{path, text}]): each line of an in-scope file holding
 * a term, unless the file is allowlisted under an open follow-up; and each
 * allowlist problem, closed follow-up or stale entry.
 */
export function findOwnerName(files, terms, allowlist, open) {
  const findings = [];
  const allowed = new Map();
  for (const p of allowlist.problems) findings.push({ kind: "allowlist", path: ALLOWLIST_PATH, line: p.line, reason: p.reason });
  for (const e of allowlist.entries) {
    if (open.has(e.fu)) allowed.set(e.path, e);
    else findings.push({ kind: "allowlist", path: ALLOWLIST_PATH, line: e.line, reason: `${e.path}: ${e.fu} is not open in ${FOLLOWUPS_PATH}; rename the file's text, then remove the entry` });
  }
  const named = new Set();
  let allowlisted = 0;
  for (const f of files) {
    if (!inScope(f.path) || terms.length === 0) continue;
    const hits = [];
    f.text.split("\n").forEach((text, i) => {
      const folded = fold(text);
      terms.forEach((t, k) => {
        if (folded.includes(t)) hits.push({ kind: "name", path: f.path, line: i + 1, term: k + 1 });
      });
    });
    if (hits.length === 0) continue;
    named.add(f.path);
    if (allowed.has(f.path)) allowlisted++;
    else findings.push(...hits);
  }
  for (const e of allowed.values()) {
    if (!named.has(e.path)) findings.push({ kind: "allowlist", path: ALLOWLIST_PATH, line: e.line, reason: `${e.path} no longer names the upstream Owner; remove the entry` });
  }
  return { findings, allowlisted };
}

/** One finding as printed: a path, a line and a reason, never a term. */
export function formatFinding(f) {
  if (f.kind === "name") return `${f.path}:${f.line}: names the upstream Owner (term ${f.term})`;
  return `${f.path}:${f.line}: ${f.reason}`;
}

/** Files in scope as git sees them: tracked, plus untracked ones not ignored. */
function scopeFiles(repo) {
  const out = execFileSync("git", ["-C", repo, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...SCOPE], { maxBuffer: 1 << 28 });
  const paths = [...new Set(out.toString("utf8").split("\0").filter(Boolean))].sort();
  const files = [];
  for (const path of paths) {
    const abs = join(repo, path);
    if (!existsSync(abs)) continue; // deleted in the work tree
    files.push({ path, text: readFileSync(abs).toString("utf8") });
  }
  return files;
}

function readOr(path, fallback) {
  return existsSync(path) ? readFileSync(path, "utf8") : fallback;
}

function main(argv) {
  const repo = resolve(argv[0] ?? ".");
  const value = process.env[VARIABLE];
  const parsed = parseTerms(value);
  if (!parsed.ok) {
    console.log(`owner-name: ${VARIABLE}: ${parsed.reason}`);
    return 1;
  }
  if (parsed.terms.length === 0) {
    if (process.env[REQUIRED] === "true") {
      console.log(`owner-name: ${VARIABLE} is required on this run and not set`);
      return 1;
    }
    console.log(`owner-name: skipped: ${VARIABLE} is not set (fork, Dependabot or local run)`);
    return SKIPPED;
  }
  const files = scopeFiles(repo);
  const allowlist = parseAllowlist(readOr(join(repo, ALLOWLIST_PATH), ""));
  const dir = join(repo, FOLLOWUPS_DIR);
  const entryTexts = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".md")).map((n) => readFileSync(join(dir, n), "utf8")) : [];
  const open = new Set([...openFollowups(readOr(join(repo, FOLLOWUPS_PATH), "")), ...openFollowupFiles(entryTexts)]);
  const { findings, allowlisted } = findOwnerName(files, parsed.terms, allowlist, open);
  for (const f of findings) console.log(formatFinding(f));
  if (findings.length > 0) {
    console.log(`owner-name: ${findings.length} finding(s); the upstream Owner's name stays out of crates/ and edge/ (D-104)`);
    return 1;
  }
  console.log(`owner-name: ok: ${files.length} files under crates/ and edge/, ${parsed.terms.length} terms, ${allowlisted} allowlisted`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exit(main(process.argv.slice(2)));
