// FU-753 PR 2: a showcase fact may name a count instead of a value, and the
// deploy fills it from the commit it deploys, so the Home page's numbers
// never go stale and nobody types them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readOvertureSite, repoCounts, SHOWCASE_COUNTS } from "../../../environments/lib/overture.mjs";

const SITE = { description: "A fixture site.", examples: ["What does Robin build?"], jurisdiction: "Fixture County", contact: "https://contact.example.net/robin" };
const COUNTS = () => ({ ok: true, counts: { "pull-requests": 1234, "rust-tests": 56, decisions: 7 } });
const showcaseOf = (r) => JSON.parse(r.vars.SHOWCASE);
const site = (facts) => JSON.stringify({ ...SITE, showcase: { heading: "Built here", text: "Robin built this.", facts } });

test("given counted facts, the deploy fills each value from the repository's counts, formatted, keeping the order and the typed facts", () => {
  const r = readOvertureSite(site([{ value: "11", label: "days" }, { count: "pull-requests", label: "pull requests" }, { count: "rust-tests", label: "tests" }, { count: "decisions", label: "decisions" }]), COUNTS);
  assert.ok(r.ok, r.reason);
  assert.deepEqual(showcaseOf(r).facts, [
    { value: "11", label: "days" },
    { value: "1,234", label: "pull requests" },
    { value: "56", label: "tests" },
    { value: "7", label: "decisions" },
  ]);
});

test("given no counted facts, the repository is never read", () => {
  const never = () => assert.fail("counts read");
  assert.ok(readOvertureSite(site([{ value: "11", label: "days" }]), never).ok);
  assert.ok(readOvertureSite(JSON.stringify(SITE), never).ok);
});

test("security: given a count the deploy doesn't know, a counted fact with other members, or counts it can't read, the deploy refuses naming the member, never the value", () => {
  const cases = [
    [[{ count: "secret-value", label: "x" }], COUNTS, /names a count the deploy doesn't know/],
    [[{ count: "decisions", label: "x", value: "secret-value" }], COUNTS, /exactly a count and a label/],
    [[{ count: "decisions", label: "x" }], () => ({ ok: false, reason: "this clone is shallow" }), /shallow/],
  ];
  for (const [facts, counts, reason] of cases) {
    const r = readOvertureSite(site(facts), counts);
    assert.equal(r.ok, false);
    assert.match(r.reason, /POLYPHONY_OVERTURE_SITE\.showcase\.facts/);
    assert.match(r.reason, reason);
    assert.doesNotMatch(r.reason, /secret-value/);
  }
});

test("given a repository, it counts squash-merged pull requests, Rust #[test] functions and decision files", () => {
  const root = mkdtempSync(join(tmpdir(), "counts-"));
  try {
    const git = (...a) => execFileSync("git", ["-C", root, ...a], { stdio: "pipe" });
    git("init", "-q");
    mkdirSync(join(root, "crates/a/src"), { recursive: true });
    mkdirSync(join(root, "crates/a/target"), { recursive: true });
    mkdirSync(join(root, "requirements/decisions"), { recursive: true });
    writeFileSync(join(root, "crates/a/src/lib.rs"), "#[test]\nfn a() {}\n#[test]\nfn b() {}\n");
    writeFileSync(join(root, "crates/a/target/gen.rs"), "#[test]\nfn built() {}\n");
    writeFileSync(join(root, "requirements/decisions/D-0001-one.md"), "x");
    writeFileSync(join(root, "requirements/decisions/D-0002-two.md"), "x");
    writeFileSync(join(root, "requirements/decisions/README.md"), "x");
    const commit = (m) => git("-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", m);
    git("add", "-A");
    commit("docs: first");
    commit("feat(X-1): one (#1)");
    commit("fix(FU-2): two (#12)");
    commit("chore: mentions (#3) mid-subject");
    assert.deepEqual(repoCounts(root), { ok: true, counts: { "pull-requests": 2, "rust-tests": 2, decisions: 2 } });
    const shallow = mkdtempSync(join(tmpdir(), "shallow-"));
    execFileSync("git", ["clone", "-q", "--depth", "1", `file://${root}`, shallow], { stdio: "pipe" });
    const r = repoCounts(shallow);
    assert.equal(r.ok, false);
    assert.match(r.reason, /shallow/);
    rmSync(shallow, { recursive: true, force: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("security: given a deploy job's secrets in the environment, then git is started without them", () => {
  const bin = mkdtempSync(join(tmpdir(), "git-"));
  const before = { ...process.env };
  try {
    writeFileSync(join(bin, "git"), `#!/bin/sh\nenv >> "${bin}/env"\necho false\n`, { mode: 0o755 });
    Object.assign(process.env, { PATH: `${bin}:${before.PATH}`, POLYPHONY_RECOVERY_KEY: "sentinel-recovery-key", CLOUDFLARE_API_TOKEN: "sentinel-token", GIT_CONFIG_COUNT: "0" });
    assert.ok(repoCounts().ok);
    const seen = readFileSync(join(bin, "env"), "utf8");
    assert.equal(seen.match(/^GIT_CONFIG_COUNT=0$/gm).length, 2, "both git commands ran, with git's own settings");
    assert.doesNotMatch(seen, /sentinel/);
  } finally {
    for (const n of ["PATH", "POLYPHONY_RECOVERY_KEY", "CLOUDFLARE_API_TOKEN", "GIT_CONFIG_COUNT"]) {
      if (before[n] === undefined) delete process.env[n];
      else process.env[n] = before[n];
    }
    rmSync(bin, { recursive: true, force: true });
  }
});

test("given the counts a fact can name, each says what it counts", () => {
  assert.deepEqual(Object.keys(SHOWCASE_COUNTS), ["pull-requests", "rust-tests", "decisions"]);
});
