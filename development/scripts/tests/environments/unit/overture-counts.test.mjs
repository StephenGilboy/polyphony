// FU-753 PR 2, OVT-0011: the site's numbers are counted from the commit a
// deploy ships, so they never go stale and nobody types them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repoCounts, siteNumbers } from "../../../environments/lib/overture.mjs";

test("given the repository's counts, Overture's var holds the three it knows; given none it can read, the deploy refuses with the reason", () => {
  const counts = { "pull-requests": 1234, "rust-tests": 56, decisions: 7 };
  assert.deepEqual(siteNumbers(() => ({ ok: true, counts })), { ok: true, value: JSON.stringify(counts) });
  assert.deepEqual(siteNumbers(() => ({ ok: false, reason: "this clone is shallow" })), { ok: false, reason: "this clone is shallow" });
  assert.equal(siteNumbers(() => ({ ok: true, counts: { ...counts, decisions: 0 } })).ok, false);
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
