// PLAT-0006 unit tests for the owner-name check's pure parts: reading the
// terms, the allowlist and the open follow-ups, and finding the name. The
// Owner here is synthetic ("Ada Fixture"); the real names never enter the repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWLIST_PATH,
  findOwnerName,
  formatFinding,
  inScope,
  openFollowups,
  parseAllowlist,
  parseTerms,
} from "../../../owner-name-check.mjs";

const TERMS = ["ada", "fixture"];
const OPEN = new Set(["FU-901"]);
const NO_ALLOWLIST = { entries: [], problems: [] };
const file = (path, text) => ({ path, text });

test("given newline- or comma-separated terms, they are trimmed, folded and empty entries dropped", () => {
  assert.deepEqual(parseTerms("Ada\nFixture\n"), { ok: true, terms: TERMS });
  assert.deepEqual(parseTerms(" Ada , FIXTURE ,, "), { ok: true, terms: TERMS });
  assert.deepEqual(parseTerms("Ada\r\nFixture"), { ok: true, terms: TERMS });
  assert.deepEqual(parseTerms("ＡＤＡ"), { ok: true, terms: ["ada"] });
  assert.deepEqual(parseTerms(" \n , "), { ok: true, terms: [] });
});

test("given a term under three characters, it is refused by position, never by value", () => {
  const r = parseTerms("Ada\nFx");
  assert.equal(r.ok, false);
  assert.match(r.reason, /term 2/);
  assert.doesNotMatch(r.reason, /fx/i);
});

test("given a file under edge/ naming the Owner, the finding names the path, line and term number only", () => {
  const { findings } = findOwnerName([file("edge/workers/x/src/a.ts", "one\nconst who = 'Ada Fixture';\n")], TERMS, NO_ALLOWLIST, OPEN);
  assert.deepEqual(
    findings.map((f) => formatFinding(f)),
    ["edge/workers/x/src/a.ts:2: names the upstream Owner (term 1)", "edge/workers/x/src/a.ts:2: names the upstream Owner (term 2)"],
  );
  for (const f of findings) assert.doesNotMatch(formatFinding(f), /ada|fixture|const who/i);
});

test("given case, width and ligature variants, they still match after NFKC and case folding", () => {
  for (const text of ["ADA FIXTURE", "ａｄａ", "ﬁxture", "Ｆｉｘｔｕｒｅ"]) {
    const { findings } = findOwnerName([file("crates/x/src/lib.rs", text)], TERMS, NO_ALLOWLIST, OPEN);
    assert.ok(findings.length > 0, JSON.stringify(text));
  }
});

test("given a surname term, a host built from it is caught", () => {
  const { findings } = findOwnerName([file("edge/workers/x/wrangler.jsonc", `"pattern": "staging.adafixture.com/*"`)], ["fixture"], NO_ALLOWLIST, OPEN);
  assert.equal(findings.length, 1);
});

test("given files outside crates/ and edge/, they are out of scope", () => {
  assert.equal(inScope("crates/x/src/lib.rs"), true);
  assert.equal(inScope("edge/packages/p/src/a.ts"), true);
  assert.equal(inScope("README.md"), false);
  assert.equal(inScope("development/self-hosting.md"), false);
  assert.equal(inScope("cratesx/a.rs"), false);
  assert.equal(inScope("edge"), false);
  const { findings } = findOwnerName([file("README.md", "Ada Fixture's site")], TERMS, NO_ALLOWLIST, OPEN);
  assert.deepEqual(findings, []);
});

test("given an allowlisted file whose follow-up is open, its lines are not findings", () => {
  const allow = parseAllowlist("# comment\n\ncrates/x/tests/t.rs  2026-12-08  FU-901\n");
  assert.deepEqual(allow.problems, []);
  const r = findOwnerName([file("crates/x/tests/t.rs", "Ask about Ada's work.")], TERMS, allow, OPEN);
  assert.deepEqual(r.findings, []);
  assert.equal(r.allowlisted, 1);
});

test("given an allowlisted file whose follow-up is closed or unknown, the entry is a finding and so are its lines", () => {
  const allow = parseAllowlist("crates/x/tests/t.rs  2026-12-08  FU-902\n");
  const r = findOwnerName([file("crates/x/tests/t.rs", "Ask about Ada's work.")], TERMS, allow, OPEN);
  const text = r.findings.map((f) => formatFinding(f));
  assert.ok(text.some((t) => t.startsWith(`${ALLOWLIST_PATH}:1: `) && /FU-902 is not open/.test(t)), text.join("\n"));
  assert.ok(text.includes("crates/x/tests/t.rs:1: names the upstream Owner (term 1)"), text.join("\n"));
});

test("given a stale allowlist entry, for a file that no longer names the Owner or is gone, it is a finding", () => {
  const allow = parseAllowlist("crates/x/tests/t.rs  2026-12-08  FU-901\nedge/gone.ts  2026-12-08  FU-901\n");
  const r = findOwnerName([file("crates/x/tests/t.rs", "Ask about Grace's work.")], TERMS, allow, OPEN);
  const text = r.findings.map((f) => formatFinding(f));
  assert.equal(text.length, 2, text.join("\n"));
  assert.ok(text.every((t) => /no longer names the upstream Owner; remove the entry/.test(t)), text.join("\n"));
  assert.ok(text[0].startsWith(`${ALLOWLIST_PATH}:1: `) && text[1].startsWith(`${ALLOWLIST_PATH}:2: `), text.join("\n"));
});

test("given a malformed allowlist line, a bad date, an entry outside the scope or a duplicate, it is a problem", () => {
  const allow = parseAllowlist(
    ["crates/a.rs 2026-12-08", "crates/b.rs  2026-13-40  FU-901", "README.md  2026-12-08  FU-901", "crates/c.rs  2026-12-08  FU-1", "crates/d.rs  2026-12-08  FU-901", "crates/d.rs  2026-12-08  FU-901"].join("\n"),
  );
  assert.deepEqual(allow.problems.map((p) => p.line), [1, 2, 3, 4, 6]);
  const r = findOwnerName([file("crates/d.rs", "Ada")], TERMS, allow, OPEN);
  assert.equal(r.findings.filter((f) => f.path === ALLOWLIST_PATH).length, 5);
});

test("given the follow-ups table, only rows whose status starts with open are open", () => {
  const md = [
    "| Id | Follow-up | Picked up by | Status |",
    "| --- | --- | --- | --- |",
    "| FU-901 | a | b | open |",
    "| FU-902 | a | b | closed: PR #1 |",
    "| FU-903 | a | b | open (blocked on X) |",
    "| FU-904 | a | b | Open |",
  ].join("\n");
  assert.deepEqual([...openFollowups(md)].sort(), ["FU-901", "FU-903", "FU-904"]);
});

test("given no terms, nothing is found", () => {
  assert.deepEqual(findOwnerName([file("edge/a.ts", "Ada Fixture")], [], NO_ALLOWLIST, OPEN).findings, []);
});
