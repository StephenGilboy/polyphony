// REP-0007 PR 1: repertoire-config-set.sh, the Owner's one step. A GitHub
// secret can't be read back, so the script judges the Owner's local file
// exactly as the deploy will, prints every gap at once (pre-flight first,
// read-only), and only when nothing is wrong sets the staging environment's
// POLYPHONY_REPERTOIRE_CONFIG itself, the value on stdin only. --check judges
// and sets nothing. No output holds a private term. REP-0010 PR 2: production
// too, which needs private terms, and a file inside any git checkout is
// refused in both modes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { insideCheckout, parseArgs, runSet } from "../../../deploy/lib/repertoire-config-set.mjs";
import { LICENCE, PLANTED, library } from "../../environments/unit/repertoire-fixture.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const R = "owner/polyphony";

/** A gh that answers like GitHub for a logged-in Owner; `over` changes one answer by its first matching key. */
function fakeGh(over = {}) {
  const calls = [];
  const gh = (args, input) => {
    calls.push({ args, input });
    const key = args.join(" ");
    for (const [k, v] of Object.entries(over)) if (key.includes(k)) return v;
    if (key.startsWith("api user")) return { status: 0, stdout: "owner\n", stderr: "" };
    if (/^api repos\/owner\/polyphony\/environments\/(staging|production) --jq/.test(key)) return { status: 0, stdout: "name\n", stderr: "" };
    if (/^api repos\/owner\/polyphony\/environments\/(staging|production)\/variables\/POLYPHONY_CONTENT_LICENCE/.test(key)) return { status: 0, stdout: `${LICENCE}\n`, stderr: "" };
    if (args[0] === "secret" && args[1] === "set") return { status: 0, stdout: "", stderr: "" };
    return { status: 1, stdout: "", stderr: "HTTP 404" };
  };
  return { gh, calls };
}

const files = (text) => (f) => {
  if (f !== "config.json") throw new Error("ENOENT");
  return text;
};
const run = ({ argv = ["staging", "config.json"], text = `${library()}\n`, gh = fakeGh(), loaderBuilt = true, repo = R, inCheckout = () => false } = {}) => ({ ...runSet({ argv, gh: gh.gh, readFile: files(text), loaderBuilt, repo, inCheckout }), calls: gh.calls });
const sets = (calls) => calls.filter((c) => c.args[0] === "secret");

test("given a sound config file, it sets staging's POLYPHONY_REPERTOIRE_CONFIG from stdin, as one line without content_licence", () => {
  const r = run();
  assert.equal(r.code, 0, r.lines.join("\n"));
  const s = sets(r.calls);
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].args, ["secret", "set", "POLYPHONY_REPERTOIRE_CONFIG", "--repo", R, "--env", "staging"]);
  assert.equal(s[0].input, library(), "the value goes on stdin, the trailing newline dropped");
  assert.match(r.lines.join("\n"), /is set in staging/);
});

test("given an indented, multi-line config file, it is set as one line holding the same config (so no brace becomes a mask)", () => {
  const pretty = `${JSON.stringify(JSON.parse(library()), null, 2)}\n`;
  assert.ok(pretty.split("\n").length > 10);
  const r = run({ text: pretty });
  assert.equal(r.code, 0, r.lines.join("\n"));
  const [s] = sets(r.calls);
  assert.doesNotMatch(s.input, /\n/);
  assert.deepEqual(JSON.parse(s.input), JSON.parse(library()));
});

test("given a gh call failing with an HTTP status, it names the status and nothing else of gh's output", () => {
  const r = run({ gh: fakeGh({ "secret set": { status: 1, stdout: "", stderr: `HTTP 403: ${PLANTED}` } }) });
  assert.match(r.lines.join("\n"), /failed \(HTTP 403\)/);
  assert.ok(!r.lines.join("\n").includes(PLANTED));
});

test("given --check, it judges and sets nothing", () => {
  const r = run({ argv: ["staging", "config.json", "--check"] });
  assert.equal(r.code, 0);
  assert.deepEqual(sets(r.calls), []);
  assert.match(r.lines[0], /--check: nothing set/);
});

test("given a config Repertoire's loader refuses, it names each member and rule and sets nothing", () => {
  for (const argv of [["staging", "config.json"], ["staging", "config.json", "--check"]]) {
    const r = run({ argv, text: library({ themes: ["Not A Slug"], evidence_hosts: ["10.0.0.1"] }) });
    assert.equal(r.code, 1);
    assert.deepEqual(sets(r.calls), []);
    const out = r.lines.join("\n");
    assert.match(out, /themes\[0\] \(not_a_slug\)/);
    assert.match(out, /evidence_hosts\[0\]/);
    assert.match(out, /nothing was set/);
  }
});

test("given a staging config with no Source label, it is set: a label joins when its Lesson is published (D-450)", () => {
  const r = run({ text: library({ themes: ["security-checks"], source_labels: undefined }) });
  assert.equal(r.code, 0, r.lines.join("\n"));
  assert.equal(sets(r.calls).length, 1);
});

test("given a config with no evidence_hosts, it is set in either environment: a site joins when its Lesson is published (D-451)", () => {
  for (const env of ["staging", "production"]) {
    const r = run({ argv: [env, "config.json"], text: library({ evidence_hosts: undefined }) });
    assert.equal(r.code, 0, r.lines.join("\n"));
    assert.equal(sets(r.calls).length, 1);
  }
});

test("given a staging config naming content_licence, it is refused naming it", () => {
  const licence = run({ text: library({ content_licence: "x" }) });
  assert.equal(licence.code, 1);
  assert.match(licence.lines.join("\n"), /names content_licence, which the deploy composes/);
  assert.deepEqual(sets(licence.calls), []);
});

test("given a config with no themes member, or an empty one, it is set in either environment (D-401)", () => {
  for (const env of ["staging", "production"]) {
    for (const themes of [undefined, []]) {
      const r = run({ argv: [env, "config.json"], text: library({ themes }) });
      assert.equal(r.code, 0, r.lines.join("\n"));
      assert.equal(sets(r.calls).length, 1);
    }
  }
});

test("pre-flight: every missing prerequisite is listed at once, before the config is judged, and nothing is set", () => {
  const gh = fakeGh({ "api user": { status: 1, stdout: "", stderr: "not logged in" } });
  const r = run({ gh, loaderBuilt: false, argv: ["staging", "missing.json"], repo: "" });
  assert.equal(r.code, 1);
  const out = r.lines.join("\n");
  for (const want of [/repository isn't known/, /gh isn't logged in/, /config file can't be read/, /loader isn't built/]) assert.match(out, want);
  assert.deepEqual(sets(r.calls), []);
  const noLicence = run({ gh: fakeGh({ "variables/POLYPHONY_CONTENT_LICENCE": { status: 1, stdout: "", stderr: "HTTP 404" } }) });
  assert.equal(noLicence.code, 1);
  assert.match(noLicence.lines.join("\n"), /POLYPHONY_CONTENT_LICENCE is not set/);
  const noEnv = run({ gh: fakeGh({ "environments/staging --jq": { status: 1, stdout: "", stderr: "HTTP 404" } }) });
  assert.match(noEnv.lines.join("\n"), /the staging environment can't be read/);
  assert.deepEqual([...sets(noLicence.calls), ...sets(noEnv.calls)], []);
});

test("given a sound config for production, it sets production's secret and asks nothing of staging", () => {
  const text = library({ themes: ["security-checks"], source_labels: ["Fixture project"] });
  const r = run({ argv: ["production", "config.json"], text });
  assert.equal(r.code, 0, r.lines.join("\n"));
  assert.deepEqual(sets(r.calls).map((c) => [c.args, c.input]), [[["secret", "set", "POLYPHONY_REPERTOIRE_CONFIG", "--repo", R, "--env", "production"], text]]);
  assert.ok(r.calls.every((c) => !c.args.join(" ").includes("staging")), "staging is never asked about");
});

test("security: given production's config with an empty private_terms list, or a synthetic one, it is refused with and without --check, and nothing is set", () => {
  for (const [over, want] of [[{ private_terms: [] }, /private_terms is empty/], [{ synthetic: true }, /refuses/]]) {
    for (const flags of [[], ["--check"]]) {
      const r = run({ argv: ["production", "config.json", ...flags], text: library(over) });
      assert.equal(r.code, 1);
      assert.match(r.lines.join("\n"), want);
      assert.deepEqual(sets(r.calls), []);
    }
  }
});

test("given private terms under three characters, it warns by position and still sets the config", () => {
  const r = run({ argv: ["production", "config.json"], text: library({ private_terms: [PLANTED, "qz"] }) });
  assert.equal(r.code, 0);
  assert.equal(sets(r.calls).length, 1);
  assert.match(r.lines.join("\n"), /private_terms\[1\] is under three characters/);
  assert.ok(!r.lines.join("\n").includes("qz"));
});

test("given a file that still holds the old numbers, it says by name that nothing reads each, with and without --check, and sets the file as it is", () => {
  const old = { shelf_expiry_days: 4321, max_open_proposals: 4322, max_import_batch: 4323, approval_expiry_minutes: 4324 };
  for (const env of ["staging", "production"]) {
    for (const flags of [[], ["--check"]]) {
      const r = run({ argv: [env, "config.json", ...flags], text: library(old) });
      assert.equal(r.code, 0, r.lines.join("\n"));
      for (const name of Object.keys(old)) assert.equal(r.lines.filter((l) => l.includes(`${name}: nothing reads it`)).length, 1, name);
      assert.doesNotMatch(r.lines.join("\n"), /432\d/, "never a value");
      assert.deepEqual(sets(r.calls).map((c) => c.input), flags.length ? [] : [library(old)]);
    }
  }
  const one = run({ text: library({ max_import_batch: 5 }) });
  assert.match(one.lines.join("\n"), /max_import_batch: nothing reads it/);
  assert.doesNotMatch(one.lines.join("\n"), /shelf_expiry_days/);
  assert.doesNotMatch(run().lines.join("\n"), /nothing reads it/);
});

test("given a refused file that holds an old number, it names the number too, and sets nothing", () => {
  const r = run({ text: library({ themes: ["Not A Slug"], max_import_batch: 5 }) });
  assert.equal(r.code, 1);
  assert.match(r.lines.join("\n"), /themes\[0\] \(not_a_slug\)/);
  assert.match(r.lines.join("\n"), /max_import_batch: nothing reads it/);
  assert.deepEqual(sets(r.calls), []);
});

test("security: given a file inside a git checkout, it refuses for either environment, with and without --check, and never reads it", () => {
  for (const env of ["staging", "production"]) {
    for (const flags of [[], ["--check"]]) {
      const gh = fakeGh();
      const r = runSet({ argv: [env, "config.json", ...flags], gh: gh.gh, readFile: () => assert.fail("the file was read"), loaderBuilt: true, repo: R, inCheckout: () => true });
      assert.equal(r.code, 1);
      assert.match(r.lines.join("\n"), /is inside a git checkout/);
      assert.deepEqual(sets(gh.calls), []);
    }
  }
});

/** A scratch clone with a worktree inside it (as new-worktree.sh makes them) and a second one beside it. */
function scratchClone() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "config-set-")));
  const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.test", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.test" };
  const git = (...args) => execFileSync("git", args, { env, stdio: ["ignore", "ignore", "pipe"] });
  const main = join(dir, "main");
  const nested = join(main, ".worktrees", "one");
  const beside = join(dir, "beside");
  const outside = join(dir, "outside");
  git("init", "-q", main);
  git("-C", main, "commit", "-q", "--allow-empty", "-m", "x");
  git("-C", main, "worktree", "add", "-q", "--detach", nested);
  git("-C", main, "worktree", "add", "-q", "--detach", beside);
  mkdirSync(outside);
  mkdirSync(join(main, "sub"));
  return { dir, git, main, nested, beside, outside };
}

test("security: a file in the main clone, any worktree or a second clone counts as inside, whichever of them the script runs from, symlinks followed", () => {
  const t = scratchClone();
  try {
    const file = (d) => (writeFileSync(join(d, "library.json"), "{}"), join(d, "library.json"));
    const inside = [file(t.main), file(join(t.main, "sub")), file(t.nested), file(t.beside)];
    const out = file(t.outside);
    symlinkSync(inside[1], join(t.outside, "link.json"));
    symlinkSync(join(t.main, "sub"), join(t.outside, "folder"));
    inside.push(join(t.outside, "link.json"), join(t.outside, "folder", "library.json"), join(t.outside, "..", "main", "library.json"));
    // A second clone is as easy to commit from as the first (code review round 1).
    const second = join(t.dir, "second");
    t.git("clone", "-q", t.main, second);
    mkdirSync(join(second, "deep", "er"), { recursive: true });
    inside.push(file(second), file(join(second, "deep", "er")));
    // A repository of its own nested in the clone is still inside the clone.
    t.git("init", "-q", join(t.main, "sub", "other"));
    inside.push(file(join(t.main, "sub", "other")));
    for (const root of [t.main, t.nested, t.beside]) {
      for (const f of inside) assert.equal(insideCheckout(f, root), true, `${f} from ${root}`);
      assert.equal(insideCheckout(out, root), false, `outside, from ${root}`);
    }
    // A folder that only starts with the clone's name is outside; any other repository is inside, since the file could be committed there too.
    mkdirSync(join(t.dir, "main-notes"));
    assert.equal(insideCheckout(file(join(t.dir, "main-notes")), t.main), false);
    t.git("init", "-q", join(t.outside, "mine"));
    assert.equal(insideCheckout(file(join(t.outside, "mine")), t.main), true);
    assert.equal(insideCheckout(join(t.outside, "none.json"), t.main), false, "a missing file is the reader's gap to name");
    // PLAT-0025: a file about to be made counts by its folder, links followed; so does a link to nothing.
    for (const d of [t.main, join(t.main, "sub"), t.nested, t.beside, second, join(t.outside, "folder")]) assert.equal(insideCheckout(join(d, "new.json"), t.outside), true, d);
    symlinkSync(join(t.dir, "nowhere"), join(t.main, "dangling.json"));
    assert.equal(insideCheckout(join(t.main, "dangling.json"), t.outside), true);
    assert.equal(insideCheckout(join(t.outside, "no-such-folder", "none.json"), t.main), false, "a missing folder is the caller's gap to name");
  } finally {
    rmSync(t.dir, { recursive: true, force: true });
  }
});

test("security: given a git that can't answer (a broken repository, or GIT_DIR pointing elsewhere), a file in a worktree, a second clone or the main clone still counts as inside", () => {
  const t = scratchClone();
  const saved = { GIT_DIR: process.env.GIT_DIR, GIT_COMMON_DIR: process.env.GIT_COMMON_DIR };
  try {
    writeFileSync(join(t.beside, "library.json"), "{}");
    process.env.GIT_DIR = join(t.outside, "nowhere");
    process.env.GIT_COMMON_DIR = join(t.outside, "nowhere");
    assert.equal(insideCheckout(join(t.beside, "library.json"), t.main), true);
    // No git can read the clone now: its HEAD is gone, and the worktree beside it points nowhere.
    writeFileSync(join(t.main, "library.json"), "{}");
    rmSync(join(t.main, ".git", "HEAD"));
    writeFileSync(join(t.beside, ".git"), "gitdir: /nowhere\n");
    for (const root of [t.main, t.nested, t.beside, t.outside]) for (const f of [join(t.beside, "library.json"), join(t.main, "library.json")]) assert.equal(insideCheckout(f, root), true, `${f} from ${root}`);
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(t.dir, { recursive: true, force: true });
  }
});

test("security: the script itself refuses a file in this clone, in a second clone and in a worktree git can't read, with and without --check, before gh is asked to set anything", () => {
  const t = scratchClone();
  const second = join(t.dir, "second");
  t.git("clone", "-q", t.main, second);
  writeFileSync(join(t.beside, ".git"), "gitdir: /nowhere\n");
  const refused = [join(REPO, "development/live/repertoire/staging-seed/config.json"), join(second, "library.json"), join(t.beside, "library.json")];
  for (const f of refused.slice(1)) writeFileSync(f, library());
  const bin = mkdtempSync(join(tmpdir(), "config-set-gh-"));
  try {
    writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    for (const f of refused) for (const flags of [[], ["--check"]]) {
      const r = spawnSync(process.execPath, [join(REPO, "development/scripts/deploy/lib/repertoire-config-set.mjs"), "production", f, "--repo", R, ...flags], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
      assert.equal(r.status, 1);
      assert.match(r.stderr, /is inside a git checkout/, f);
      assert.ok(!r.stderr.includes(PLANTED));
    }
  } finally {
    rmSync(t.dir, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});

test("given a wrong argument list, it refuses as usage and asks GitHub nothing", () => {
  for (const argv of [[], ["staging"], ["local", "a"], ["staging", "a", "b"], ["staging", "a", "--force"], ["staging", "a", "--repo"]]) assert.ok(parseArgs(argv).usage, argv.join(" "));
  const r = run({ argv: ["production-plan", "config.json"] });
  assert.equal(r.code, 2);
  assert.deepEqual(r.calls, [], "nothing is asked of GitHub");
});

test("given gh secret set failing, it says so and exits 1", () => {
  const r = run({ gh: fakeGh({ "secret set": { status: 1, stdout: "", stderr: "boom" } }) });
  assert.equal(r.code, 1);
  assert.match(r.lines.join("\n"), /gh secret set POLYPHONY_REPERTOIRE_CONFIG --env staging failed/);
});

test("security: given a planted private term, no line the script prints and no gh argument holds it, set, refused or failed", () => {
  const texts = [library(), library({ themes: ["Not A Slug"] }), library({ private_terms: [PLANTED, PLANTED] }), library({ content_licence: PLANTED }), `{"private_terms":["${PLANTED}"`];
  for (const text of texts) {
    for (const gh of [fakeGh(), fakeGh({ "secret set": { status: 1, stdout: "", stderr: PLANTED } })]) {
      const r = run({ text, gh });
      assert.ok(!r.lines.join("\n").includes(PLANTED), r.lines.join("\n"));
      assert.ok(r.calls.every((c) => !c.args.join(" ").includes(PLANTED)), "never in an argument");
    }
  }
});

test("the shell wrapper checks its tools first and runs the Node script", () => {
  const sh = readFileSync(join(REPO, "development/scripts/deploy/repertoire-config-set.sh"), "utf8");
  assert.match(sh, /command -v gh/);
  assert.match(sh, /exec node "\$here\/lib\/repertoire-config-set\.mjs" "\$@"/);
});
