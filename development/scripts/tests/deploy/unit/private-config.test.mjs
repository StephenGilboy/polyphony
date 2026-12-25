// PLAT-0025 PR 2 (D-428): the Owner's command for the private settings, run
// on a real disk with a fake gh that holds each environment's secrets and
// variables. No value may be in a line it prints or in an argument it passes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PARTS, disk, parseArgs, runPrivateConfig, unreadSecrets } from "../../../deploy/lib/private-config.mjs";
import { PRIVATE_CONFIG } from "../../../environments/lib/guard.mjs";
import { DEPLOY_ENV, marks, privateSettings } from "../../environments/stand-in/tree.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const DEPLOY_YML = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
const OLD_YML = PRIVATE_CONFIG.reduce((t, n) => t.replaceAll(`secrets.${n} `, `vars.${n} `), DEPLOY_YML);
const R = "owner/repo";
const ENVS = ["staging", "production-plan", "production"];
const PUBLIC = Object.fromEntries(Object.entries({ ...DEPLOY_ENV, POLYPHONY_TONIC_FRAME: DEPLOY_ENV.POLYPHONY_TONIC_FRAME }).filter(([n]) => !PRIVATE_CONFIG.includes(n)));
// Staging and production hold different numbers, so a value stored in the wrong place shows.
const STAGING = privateSettings("a");
const PRODUCTION = privateSettings("b");
const LIMIT = "POLYPHONY_CADENCE_GRANT_LIMIT";

/** GitHub as the command sees it. `failAt`: the nth write fails; `yml`: deploy.yml by ref; `runs`: main's successful deploy runs. */
function github({ variables = true, secrets = false } = {}) {
  const g = {
    state: Object.fromEntries(ENVS.map((e) => {
      const own = e === "staging" ? STAGING : PRODUCTION;
      return [e, { variables: { ...PUBLIC, ...(variables ? own : {}) }, secrets: secrets ? { ...own } : {} }];
    })),
    writes: [],
    args: [],
    failAt: undefined,
    push: "true",
    yml: { main: DEPLOY_YML },
    runs: [],
  };
  const ok = (stdout = "") => ({ status: 0, stdout, stderr: "" });
  const no = (code) => ({ status: 1, stdout: "", stderr: `gh: refused (HTTP ${code})` });
  g.gh = (args, input) => {
    g.args.push(...args);
    const env = args[args.indexOf("--env") + 1];
    const [kind, verb, name] = args;
    if (kind === "api") {
      if (args[1] === "user") return ok("owner\n");
      if (args[1] === `repos/${R}`) return ok(`${g.push}\n`);
      const ref = /contents\/\.github\/workflows\/deploy\.yml\?ref=(.+)$/.exec(args[1])?.[1];
      if (ref) return g.yml[ref] === undefined ? no(404) : ok(g.yml[ref]);
      const jobs = /actions\/runs\/(\d+)\/jobs/.exec(args[1])?.[1];
      if (jobs) return ok(JSON.stringify([g.runs.find((r) => String(r.id) === jobs).production]));
      if (args[1].includes("/deploy.yml/runs?")) return ok(JSON.stringify(g.runs.map(({ id, head_sha }) => ({ id, head_sha }))));
      return no(500);
    }
    const at = g.state[env];
    if (verb === "list") return ok(JSON.stringify(Object.entries(kind === "secret" ? at.secrets : at.variables).map(([n, value]) => (kind === "secret" ? { name: n } : { name: n, value }))));
    if (g.failAt !== undefined && g.writes.length + 1 === g.failAt) return (g.failAt = undefined), no(502);
    g.writes.push(`${kind} ${verb} ${env} ${name}`);
    if (kind === "secret" && verb === "set") at.secrets[name] = input;
    else if (kind === "variable" && verb === "delete") delete at.variables[name];
    else assert.fail(`the command may not run gh ${kind} ${verb}`);
    return ok();
  };
  return g;
}

/** A private folder outside every checkout, and a run of the command in it. */
function setup(t, opts) {
  const dir = mkdtempSync(join(tmpdir(), "private-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = github(opts);
  const file = join(dir, "settings.json");
  const all = [];
  const run = (...argv) => {
    const r = runPrivateConfig({ argv, gh: g.gh, files: disk(REPO), loaderBuilt: true, repo: R });
    all.push(...r.lines);
    // Every run in every test: no value in a line or an argument.
    const said = [...all, ...g.args].join("\n");
    for (const m of [...marks(STAGING), ...marks(PRODUCTION), "99991"]) assert.ok(!said.includes(m), `a value shows: ${m}`);
    return { ...r, text: r.lines.join("\n") };
  };
  return { dir, file, g, run, edit: (f) => writeFileSync(file, JSON.stringify(f(JSON.parse(readFileSync(file, "utf8"))), null, 2)) };
}
/** The file made, so the later modes can run. */
function made(t, opts) {
  const s = setup(t, opts);
  assert.equal(s.run("--first", s.file).code, 0);
  return s;
}
const agrees = (g, doc) => {
  for (const env of ENVS) for (const n of PRIVATE_CONFIG) assert.equal(g.state[env].secrets[n], JSON.stringify(doc[env === "staging" ? "staging" : "production"][n]), `${env}: ${n}`);
};
const variables = (g) => JSON.stringify(ENVS.map((e) => g.state[e].variables));

test("given a call that isn't exactly one mode and one file, it prints the usage and does nothing", () => {
  for (const argv of [[], ["a", "b"], ["--first"], ["--first", "--check", "a"], ["--frist", "a"], ["-f", "a"], [""], ["--first", "a", "--file-wins"], ["a", "--repo"]]) assert.ok(parseArgs(argv).usage, argv.join(" "));
  assert.deepEqual(parseArgs(["a", "--file-wins"]), { mode: "store", file: "a", fileWins: true, repo: undefined });
});

test("given no setting stored yet, --first makes the whole file from the variables, for the Owner alone, and stores nothing", (t) => {
  const s = setup(t);
  const r = s.run("--first", s.file);
  assert.equal(r.code, 0, r.text);
  assert.equal(statSync(s.file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(s.dir), ["settings.json"], "nothing else is left beside it");
  const doc = JSON.parse(readFileSync(s.file, "utf8"));
  for (const n of PRIVATE_CONFIG) {
    assert.deepEqual(doc.staging[n], JSON.parse(STAGING[n]));
    assert.deepEqual(doc.production[n], JSON.parse(PRODUCTION[n]));
  }
  assert.deepEqual(s.g.writes, []);
});

test("security: given --first and a path in a clone or worktree, a file or link already there, or no folder, it refuses and leaves no file", (t) => {
  const s = setup(t);
  mkdirSync(join(s.dir, "clone/.git"), { recursive: true });
  mkdirSync(join(s.dir, "clone/sub"));
  mkdirSync(join(s.dir, "worktree"));
  writeFileSync(join(s.dir, "worktree/.git"), "gitdir: /nowhere\n");
  symlinkSync(join(s.dir, "clone/sub"), join(s.dir, "folder"));
  for (const f of ["clone/new.json", "clone/sub/new.json", "worktree/new.json", "folder/new.json"]) {
    assert.match(s.run("--first", join(s.dir, f)).text, /inside a git checkout/, f);
    assert.ok(!existsSync(join(s.dir, f)), f);
  }
  assert.match(s.run("--first", join(REPO, "new.json")).text, /inside a git checkout/);
  assert.match(s.run("--first", join(s.dir, "none/new.json")).text, /folder for the file isn't there/);
  writeFileSync(s.file, "mine");
  symlinkSync(join(s.dir, "nowhere"), join(s.dir, "link.json"));
  for (const f of [s.file, join(s.dir, "link.json")]) assert.match(s.run("--first", f).text, /already at that path/);
  assert.equal(readFileSync(s.file, "utf8"), "mine");
  assert.ok(!existsSync(join(s.dir, "nowhere")));
});

test("security: given any setting already stored in any environment, --first refuses, since the variables may be older", (t) => {
  for (const env of ENVS) {
    const s = setup(t);
    s.g.state[env].secrets[LIMIT] = "{}";
    const r = s.run("--first", s.file);
    assert.equal(r.code, 1);
    assert.match(r.text, new RegExp(`already stored as secrets \\(${env}: ${LIMIT}\\)`));
    assert.ok(!existsSync(s.file));
  }
});

test("given variables that are missing or unsound, --first names them all and makes no file", (t) => {
  const s = setup(t);
  delete s.g.state.staging.variables[LIMIT];
  delete s.g.state.production.variables.POLYPHONY_FUGUE_CONFIG;
  s.g.state.production.variables.POLYPHONY_OVERTURE_CHAT = "99991";
  s.g.state["production-plan"].variables.POLYPHONY_FERMATA_OAUTH_LIMIT = '{"limit":99991,"period":60}';
  const r = s.run("--first", s.file);
  for (const re of [/staging: the variable POLYPHONY_CADENCE_GRANT_LIMIT isn't set/, /production: the variable POLYPHONY_FUGUE_CONFIG isn't set/, /production: the variable POLYPHONY_OVERTURE_CHAT isn't a JSON object/, /production-plan: the variable POLYPHONY_FERMATA_OAUTH_LIMIT differs/]) assert.match(r.text, re);
  assert.ok(!existsSync(s.file));
  const bad = setup(t);
  bad.g.state.staging.variables[LIMIT] = '{"limit":99991,"period":30}';
  assert.match(bad.run("--first", bad.file).text, /staging: POLYPHONY_CADENCE_GRANT_LIMIT must be/);
  assert.ok(!existsSync(bad.file));
});

test("given no file at the path, every other mode refuses and makes nothing", (t) => {
  for (const mode of [[], ["--check"], ["--remove-variables"], ["--file-wins"]]) {
    const s = setup(t);
    const r = s.run(...mode, s.file);
    assert.equal(r.code, 1);
    assert.match(r.text, /there is no file at that path/);
    assert.deepEqual(readdirSync(s.dir), []);
    assert.deepEqual(s.g.writes, []);
  }
});

test("security: given a file that others can read, or one inside a checkout, every mode that reads it refuses without reading it", (t) => {
  const s = made(t);
  chmodSync(s.file, 0o640);
  for (const mode of [[], ["--check"], ["--remove-variables"]]) assert.match(s.run(...mode, s.file).text, /no one else can read/);
  chmodSync(s.file, 0o600);
  mkdirSync(join(s.dir, ".git"));
  assert.match(s.run(s.file).text, /inside a git checkout/);
  assert.deepEqual(s.g.writes, []);
});

test("given a changed number in the file, storing puts staging's in staging and production's in both its environments, and leaves the variables", (t) => {
  const s = made(t);
  const before = variables(s.g);
  s.edit((d) => ((d.production[LIMIT].limit = 99991), d));
  const r = s.run(s.file);
  assert.equal(r.code, 0, r.text);
  const doc = JSON.parse(readFileSync(s.file, "utf8"));
  assert.equal(doc.production[LIMIT].limit, 99991);
  agrees(s.g, doc);
  assert.ok(ENVS.every((e) => PRIVATE_CONFIG.every((n) => !/[\r\n]/.test(s.g.state[e].secrets[n]))), "one line each");
  assert.equal(variables(s.g), before);
  assert.match(r.text, /takes effect at the next deploy of a newer commit/);
});

test("given a run that stops after any number of writes, the same call again stores the rest and all three environments agree with the file", (t) => {
  const s = made(t);
  const doc = JSON.parse(readFileSync(s.file, "utf8"));
  const total = ENVS.length * PRIVATE_CONFIG.length;
  for (let n = 1; n <= total; n++) {
    for (const e of ENVS) s.g.state[e].secrets = {};
    s.g.writes.length = 0;
    s.g.failAt = n;
    const stopped = s.run(s.file);
    assert.equal(stopped.code, 1);
    assert.equal(s.g.writes.length, n - 1, "it stops at the first failure");
    assert.match(stopped.text, /couldn't be stored \(HTTP 502\).*Run the same call again/);
    assert.equal(s.run(s.file).code, 0);
    agrees(s.g, doc);
  }
});

test("given values the deploy would refuse, missing ones and strangers in the file, storing writes nothing and names every gap", (t) => {
  const s = made(t);
  s.edit((d) => {
    delete d.staging.POLYPHONY_FUGUE_CONFIG;
    d.production[LIMIT] = "99991";
    d.production["99991"] = {};
    return d;
  });
  const shape = s.run(s.file);
  for (const re of [/staging: POLYPHONY_FUGUE_CONFIG is missing from the file/, /production: POLYPHONY_CADENCE_GRANT_LIMIT must be a JSON object/, /production part has 1 entry this command doesn't know/]) assert.match(shape.text, re);
  const v = made(t);
  v.edit((d) => {
    d.staging[LIMIT].period = 30;
    d.production.POLYPHONY_CADENCE_HEALTH_POLICY.probe_timeout_ms = 99991;
    d.production.POLYPHONY_FUGUE_CONFIG.owner = { subject: "x" };
    return d;
  });
  const values = v.run(v.file);
  for (const re of [/staging: POLYPHONY_CADENCE_GRANT_LIMIT/, /production: POLYPHONY_CADENCE_HEALTH_POLICY/, /production: POLYPHONY_FUGUE_CONFIG names owner\.subject/]) assert.match(values.text, re);
  assert.deepEqual([...s.g.writes, ...v.g.writes], []);
});

// Each way on, with nothing stored and with everything stored, through to the variables' removal.
for (const stored of [false, true]) {
  for (const env of ENVS) {
    test(`given ${env}'s variable changed by hand ${stored ? "after" : "before"} the settings were stored, it stops before any write, and each way on completes without touching it`, (t) => {
      for (const way of ["file", "wins"]) {
        const s = made(t);
        if (stored) assert.equal(s.run(s.file).code, 0);
        s.g.writes.length = 0;
        const hand = { limit: 4242, period: 60 };
        s.g.state[env].variables[LIMIT] = JSON.stringify(hand);
        // production-plan's copy and production's are one part of the file, so a change to one is made in both.
        if (env !== "staging") for (const e of ["production-plan", "production"]) s.g.state[e].variables[LIMIT] = JSON.stringify(hand);
        s.g.yml.old = OLD_YML;
        const before = variables(s.g);
        const stop = s.run(s.file);
        assert.equal(stop.code, 1);
        assert.match(stop.text, new RegExp(`${env}: the variable ${LIMIT} was changed by hand`));
        assert.match(stop.text, /put the variable's value in the file, or run this again with --file-wins/);
        assert.deepEqual(s.g.writes, []);
        const flags = way === "wins" ? ["--file-wins"] : [];
        if (way === "file") s.edit((d) => ((d[env === "staging" ? "staging" : "production"][LIMIT] = hand), d));
        assert.equal(s.run(s.file, ...flags).code, 0);
        assert.equal(variables(s.g), before, "the variable is left as it is");
        agrees(s.g, JSON.parse(readFileSync(s.file, "utf8")));
        s.g.runs = [{ id: 7, head_sha: "abc", production: "success" }];
        s.g.yml.abc = DEPLOY_YML;
        assert.equal(s.run("--remove-variables", s.file, ...flags).code, 0);
      }
    });
  }
}

test("given a file written by hand, with no record of what it was copied from, any variable that differs from it stops the run", (t) => {
  const s = made(t);
  s.edit(({ staging, production }) => ((staging[LIMIT].limit = 99991), { staging, production }));
  assert.match(s.run(s.file).text, /staging: the variable POLYPHONY_CADENCE_GRANT_LIMIT was changed by hand/);
  assert.equal(s.run(s.file, "--file-wins").code, 0);
});

test("given --check, it lists where each setting is and changes nothing", (t) => {
  const s = made(t);
  const before = s.run("--check", s.file);
  assert.equal(before.code, 0, before.text);
  assert.match(before.text, /staging: still variables only: POLYPHONY_/);
  s.run(s.file);
  s.g.writes.length = 0;
  const state = variables(s.g);
  assert.match(s.run("--check", s.file).text, /production-plan: both \(the variable is the old copy\): POLYPHONY_/);
  assert.deepEqual(s.g.writes, []);
  assert.equal(variables(s.g), state);
});

test("given the old variables, they are kept until every secret is stored and both main and production's newest release read the secrets; then only those seven go", (t) => {
  const s = made(t);
  const remove = () => s.run("--remove-variables", s.file);
  s.g.yml = { main: OLD_YML, old: OLD_YML, new: DEPLOY_YML };
  s.g.runs = [{ id: 1, head_sha: "old", production: "success" }];
  const start = variables(s.g);
  const none = remove();
  for (const re of [/production: not stored as secrets yet: POLYPHONY_/, /main: staging doesn't read POLYPHONY_.* so the variables stay/, /production's newest release \(old\): production doesn't read/]) assert.match(none.text, re);
  assert.equal(s.run(s.file).code, 0);
  // PR 2 merged, its release not approved yet: a newer successful run whose production job didn't pass doesn't count.
  s.g.yml.main = DEPLOY_YML;
  s.g.runs.unshift({ id: 2, head_sha: "new", production: "skipped" });
  assert.match(remove().text, /production's newest release \(old\)/);
  s.g.runs[0].production = "success";
  // Reverted on main since.
  s.g.yml.main = OLD_YML;
  assert.match(remove().text, /main: staging doesn't read/);
  s.g.yml.main = DEPLOY_YML;
  // One secret gone.
  const kept = s.g.state["production-plan"].secrets[LIMIT];
  delete s.g.state["production-plan"].secrets[LIMIT];
  assert.match(remove().text, /production-plan: not stored as secrets yet: POLYPHONY_CADENCE_GRANT_LIMIT/);
  s.g.state["production-plan"].secrets[LIMIT] = kept;
  s.g.runs = [];
  assert.match(remove().text, /no successful production release was found/);
  assert.equal(variables(s.g), start, "no refusal removed anything");
  s.g.runs = [{ id: 2, head_sha: "new", production: "success" }];
  s.g.writes.length = 0;
  s.g.failAt = 4;
  assert.match(remove().text, /couldn't be removed.*Run the same call again/);
  assert.equal(remove().code, 0);
  for (const e of ENVS) assert.deepEqual(s.g.state[e].variables, PUBLIC, `${e}: only the seven went`);
  assert.ok(s.g.writes.every((w) => w.startsWith("variable delete ")));
  assert.equal(remove().code, 0, "again: nothing left to do");
});

test("given a deploy.yml, it says which jobs don't read which settings as secrets", () => {
  assert.deepEqual(unreadSecrets(DEPLOY_YML), []);
  assert.equal(unreadSecrets(OLD_YML).length, 3);
  const at = DEPLOY_YML.lastIndexOf(`secrets.${LIMIT} `);
  assert.deepEqual(unreadSecrets(`${DEPLOY_YML.slice(0, at)}vars.${LIMIT} ${DEPLOY_YML.slice(at + `secrets.${LIMIT} `.length)}`), [`production doesn't read ${LIMIT}`]);
  assert.deepEqual(unreadSecrets("a: &b\n"), ["it can't be read"]);
});

test("given several things missing at once, the pre-flight names them all, and nothing is written", (t) => {
  const s = made(t);
  s.g.push = "false";
  s.edit((d) => (delete d.staging, d));
  const r = runPrivateConfig({ argv: [s.file], gh: s.g.gh, files: disk(REPO), loaderBuilt: false, repo: R });
  for (const re of [/loader isn't built/, /no staging part/, /can't write the repository's secrets/]) assert.match(r.lines.join("\n"), re);
  assert.deepEqual(s.g.writes, []);
  assert.deepEqual(Object.values(PARTS).flat().sort(), [...ENVS].sort());
});

test("given any Node but the pinned one, the script names both versions and stops before the command runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "private-config-node-"));
  try {
    // A node that isn't the pinned one: it answers its version, and would exit 0 having done nothing.
    const run = (version) => {
      writeFileSync(join(dir, "node"), `#!/bin/sh\n[ "$1" = --version ] && { ${version}; }\necho ran >"${dir}/ran"\nexit 0\n`, { mode: 0o755 });
      writeFileSync(join(dir, "gh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      return spawnSync("bash", [join(REPO, "development/scripts/deploy/private-config.sh"), "--first", join(dir, "file.json")], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
    };
    const want = readFileSync(join(REPO, ".node-version"), "utf8").trim();
    for (const [version, shown] of [["echo v24.1.0; exit 0", "v24.1.0"], ["exit 1", "none"]]) {
      const r = run(version);
      assert.equal(r.status, 2, r.stderr);
      assert.ok(r.stderr.includes(`- node v${want} (the version in .node-version; this is ${shown})`), r.stderr);
      assert.ok(!existsSync(join(dir, "ran")), "the command wasn't started");
    }
    const pinned = run(`echo v${want}; exit 0`);
    assert.ok(!pinned.stderr.includes("- node"), pinned.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
