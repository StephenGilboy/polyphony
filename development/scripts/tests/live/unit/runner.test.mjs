// OPS-0003: the live check runner. Discovery of development/live/<component>/
// index.mjs, explicit selection (--select), the three real runs against the
// fake, "none deployed" before needs, failing (never skipping) on a missing
// need, the suite deadline and the exit code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discover, parseSelector, runScenarios, select } from "../../../../live/lib/runner.mjs";
import { runKindOf, runLive } from "../../../../live/lib/main.mjs";
import { fakeWorld, vars, sink, WORKERS_DEV, STAGING_COMPONENTS, PRODUCTION_COMPONENTS, SUBDOMAIN } from "./fake.mjs";

const scenarioSrc = (id, extra = "") => `{ id: ${JSON.stringify(id)}, title: "Given x, then y", boundary: "B19", environments: ["staging"], needs: [], ${extra} run: async () => ({ ok: true, detail: "fine" }) }`;

function liveDir(folders) {
  const dir = mkdtempSync(join(tmpdir(), "live-runner-"));
  for (const [name, files] of Object.entries(folders)) {
    mkdirSync(join(dir, name));
    for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, name, f), text);
  }
  return dir;
}
const lines = (s) => s.out.stdout.join("\n");

test("given component folders, discovery reads each <component>/index.mjs, skips lib and hook, and a folder without index.mjs contributes nothing", async () => {
  const dir = liveDir({
    alpha: { "index.mjs": `export const scenarios = [${scenarioSrc("alpha.one")}, ${scenarioSrc("alpha.two")}];` },
    fermata: { "scenarios.mjs": `export const scenarios = [${scenarioSrc("fermata.one")}];` },
    lib: { "index.mjs": `export const scenarios = [${scenarioSrc("lib.one")}];` },
    hook: { "index.mjs": `export const scenarios = [${scenarioSrc("hook.one")}];` },
  });
  try {
    const found = await discover(dir);
    assert.deepEqual(found.map((s) => s.id).sort(), ["alpha.one", "alpha.two"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("security: given two scenarios with one id, or an id outside its folder's component, discovery refuses", async () => {
  const dup = liveDir({ alpha: { "index.mjs": `export const scenarios = [${scenarioSrc("alpha.one")}, ${scenarioSrc("alpha.one")}];` } });
  const foreign = liveDir({ alpha: { "index.mjs": `export const scenarios = [${scenarioSrc("beta.one")}];` } });
  const bad = liveDir({ alpha: { "index.mjs": `export const scenarios = [{ id: "alpha.x", title: "t", boundary: "B1", environments: ["moon"], needs: ["root"], run: 1 }];` } });
  try {
    await assert.rejects(discover(dup), /duplicate scenario id alpha\.one/);
    await assert.rejects(discover(foreign), /beta\.one.*alpha/);
    await assert.rejects(discover(bad), /alpha\.x/);
  } finally {
    for (const d of [dup, foreign, bad]) rmSync(d, { recursive: true, force: true });
  }
});

test("given this repo's development/live, discovery finds the access, attack, cadence, fermata, fugue, mail-capture, overture, production, reachability, repertoire, routes and tonic scenarios, each id under its component", async () => {
  const found = await discover();
  const comps = new Set(found.map((s) => s.id.split(".")[0]));
  assert.deepEqual([...comps].sort(), ["access", "attack", "cadence", "fermata", "fugue", "mail-capture", "overture", "production", "reachability", "repertoire", "routes", "tonic"]);
  for (const id of ["access.refuses-without-credentials", "access.admits-ci-pair", "cadence.smoke", "cadence.query-token", "fermata.sign-in-form", "reachability.bypass-hosts", "reachability.production-routes", "routes.staging-cadence-mcp", "routes.production-overture-root", "mail-capture.ci-takes-once", "tonic.scope-advertised", "tonic.profile-version", "fugue.scope-advertised", "fugue.responses", "repertoire.scope-advertised", "repertoire.search-lessons"]) {
    assert.ok(found.some((s) => s.id === id), `missing ${id}`);
  }
});

test("given a selector, component: and without-need: select what they say within the run's environment; anything else is refused", () => {
  const all = [
    { id: "a.one", environments: ["staging"], needs: ["access"] },
    { id: "a.two", environments: ["staging", "production"], needs: [] },
    { id: "b.one", environments: ["staging", "production"], needs: ["workers-dev"] },
    { id: "b.two", environments: ["production"], needs: [] },
  ];
  const ids = (sel, env) => select(all, parseSelector(sel), env).map((s) => s.id);
  assert.deepEqual(ids("component:a", "staging"), ["a.one", "a.two"]);
  assert.deepEqual(ids("component:b", "staging"), ["b.one"]);
  assert.deepEqual(ids("without-need:workers-dev", "staging"), ["a.one", "a.two"]);
  assert.deepEqual(ids("without-need:access", "production"), ["a.two", "b.one", "b.two"]);
  for (const bad of ["", "a", "component:", "component:A B", "without-need:root", "only:a", "component:a,b"]) assert.throws(() => parseSelector(bad), /selector/);
});

test("given a selection that matches nothing, the run fails saying so", async () => {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", "component:nothing-here"], vars: vars(), fetch: fakeWorld().fetch, io: s.io, components: STAGING_COMPONENTS });
  assert.equal(code, 1);
  assert.match(lines(s), /live-check: FAIL selection component:nothing-here: nothing selected/);
});

test("given no --select, or an unknown environment, the run refuses to start", async () => {
  for (const argv of [["staging"], ["staging", "--select"], ["local", "--select", "component:access"], ["staging", "--select", "component:access", "extra"]]) {
    const s = sink();
    assert.equal(await runLive({ argv, vars: vars(), fetch: fakeWorld().fetch, io: s.io, components: STAGING_COMPONENTS }), 2, argv.join(" "));
  }
});

test("given the staging job's run (component:reachability) with the subdomain and version ids, bypass-hosts runs and passes; production-routes isn't selected", async () => {
  const s = sink();
  const w = fakeWorld();
  const code = await runLive({ argv: ["staging", "--select", "component:reachability"], vars: { POLYPHONY_STAGING_HOST: "staging.example.test", ...WORKERS_DEV }, fetch: w.fetch, io: s.io, components: STAGING_COMPONENTS });
  assert.equal(code, 0, lines(s));
  assert.match(lines(s), /ok reachability\.bypass-hosts/);
  assert.doesNotMatch(lines(s), /production-routes/);
  assert.ok(w.seen.some((r) => r.host === `polyphony-cadence-staging.${SUBDOMAIN}.workers.dev`));
  assert.ok(w.seen.some((r) => r.host === `a1b2c3d4-polyphony-cadence-staging.${SUBDOMAIN}.workers.dev`));
  assert.ok(w.seen.some((r) => r.host === `e5f6a7b8-polyphony-motif-echo-staging.${SUBDOMAIN}.workers.dev`));
});

test("given the staging job's run where the account has no workers.dev subdomain (the hook's \"-\"), bypass-hosts passes saying nothing to probe and requests no workers.dev host", async () => {
  const s = sink();
  const w = fakeWorld();
  const code = await runLive({ argv: ["staging", "--select", "component:reachability"], vars: { POLYPHONY_STAGING_HOST: "staging.example.test", POLYPHONY_WORKERS_DEV_SUBDOMAIN: "-", POLYPHONY_PREVIEW_VERSIONS: WORKERS_DEV.POLYPHONY_PREVIEW_VERSIONS }, fetch: w.fetch, io: s.io, components: STAGING_COMPONENTS });
  assert.equal(code, 0, lines(s));
  assert.match(lines(s), /ok reachability\.bypass-hosts: .*no workers\.dev subdomain on the account: nothing to probe/);
  assert.ok(w.seen.every((r) => !r.host.endsWith(".workers.dev")));
  const s2 = sink();
  assert.equal(await runLive({ argv: ["staging", "--select", "component:reachability"], vars: { POLYPHONY_STAGING_HOST: "staging.example.test", POLYPHONY_WORKERS_DEV_SUBDOMAIN: "-" }, fetch: fakeWorld().fetch, io: s2.io, components: STAGING_COMPONENTS }), 1, "without the version ids the need is still unmet");
  assert.match(lines(s2), /FAIL reachability\.bypass-hosts: .* - needs workers-dev/);
});

test("given the staging job's run without the subdomain, bypass-hosts fails naming the missing need, never skips", async () => {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", "component:reachability"], vars: { POLYPHONY_STAGING_HOST: "staging.example.test" }, fetch: fakeWorld().fetch, io: s.io, components: STAGING_COMPONENTS });
  assert.equal(code, 1);
  assert.match(lines(s), /FAIL reachability\.bypass-hosts: .* - needs workers-dev/);
});

test("given staging-live's run (without-need:workers-dev) with no subdomain, no workers-dev scenario is selected, the access and cadence scenarios all run, and it passes", async () => {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", "without-need:workers-dev"], vars: vars(), fetch: fakeWorld().fetch, io: s.io, components: STAGING_COMPONENTS });
  assert.equal(code, 0, lines(s));
  assert.doesNotMatch(lines(s), /reachability\./);
  const found = await discover();
  for (const sc of found.filter((x) => /^(access|cadence)\./.test(x.id))) assert.match(lines(s), new RegExp(`ok ${sc.id.replace(".", "\\.")}:`));
});

test("given staging-live's run without CI's Access pair, every scenario that needs it fails naming the need", async () => {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", "without-need:workers-dev"], vars: { POLYPHONY_STAGING_HOST: "staging.example.test" }, fetch: fakeWorld().fetch, io: s.io, components: STAGING_COMPONENTS });
  assert.equal(code, 1);
  assert.match(lines(s), /FAIL access\.admits-ci-pair: .* - needs access/);
  assert.match(lines(s), /FAIL cadence\.smoke: .* - needs access/);
});

test("given production with zero Workers (without-need:access) and no subdomain, bypass-hosts says none deployed, production-routes runs, no access scenario is selected, and it passes", async () => {
  const s = sink();
  const w = fakeWorld();
  const code = await runLive({ argv: ["production", "--select", "without-need:access"], vars: { POLYPHONY_PRODUCTION_HOST: "example.test" }, fetch: w.fetch, io: s.io, components: PRODUCTION_COMPONENTS });
  assert.equal(code, 0, lines(s));
  assert.match(lines(s), /ok reachability\.bypass-hosts: .* - none deployed/);
  assert.match(lines(s), /ok reachability\.production-routes/);
  assert.doesNotMatch(lines(s), /access\.|cadence\./);
  assert.ok(w.seen.every((r) => r.host === "example.test"));
});

test("given production with one Worker, bypass-hosts probes its workers.dev host and preview URL with the subdomain, and fails naming the need without it", async () => {
  // A Motif (no routes), so production's smoke checks (CAD-0005) target nothing here.
  const one = { components: ["motif-tonic"], stagingOnly: ["motif-echo"], held: [] };
  const versions = JSON.stringify({ "polyphony-motif-tonic-production": ["0badc0de-0000-4000-8000-000000000003"] });
  const s = sink();
  const w = fakeWorld({ productionWorkers: true });
  const code = await runLive({ argv: ["production", "--select", "without-need:access"], vars: { POLYPHONY_PRODUCTION_HOST: "example.test", POLYPHONY_WORKERS_DEV_SUBDOMAIN: SUBDOMAIN, POLYPHONY_PREVIEW_VERSIONS: versions }, fetch: w.fetch, io: s.io, components: one });
  assert.equal(code, 0, lines(s));
  assert.ok(w.seen.some((r) => r.host === `polyphony-motif-tonic-production.${SUBDOMAIN}.workers.dev`));
  assert.ok(w.seen.some((r) => r.host === `0badc0de-polyphony-motif-tonic-production.${SUBDOMAIN}.workers.dev`));
  const s2 = sink();
  assert.equal(await runLive({ argv: ["production", "--select", "without-need:access"], vars: { POLYPHONY_PRODUCTION_HOST: "example.test" }, fetch: fakeWorld({ productionWorkers: true }).fetch, io: s2.io, components: one }), 1);
  assert.match(lines(s2), /FAIL reachability\.bypass-hosts: .* - needs workers-dev/);
});

test("given a scenario with nothing deployed to check, it reports none deployed before its needs are looked at; with targets and an unmet need it fails", async () => {
  const dir = liveDir({
    zeta: {
      "index.mjs": `export const scenarios = [
        { id: "zeta.empty", title: "Given nothing, then nothing", boundary: "B19", environments: ["staging"], needs: ["workers-dev"], targets: () => [], run: async () => { throw new Error("must not run"); } },
        { id: "zeta.some", title: "Given one, then check", boundary: "B19", environments: ["staging"], needs: ["workers-dev"], targets: () => ["x"], run: async () => ({ ok: true, detail: "ran" }) },
      ];`,
    },
  });
  try {
    const s = sink();
    const code = await runLive({ argv: ["staging", "--select", "component:zeta"], vars: vars(), fetch: fakeWorld().fetch, io: s.io, components: STAGING_COMPONENTS, liveDir: dir });
    assert.equal(code, 1);
    assert.match(lines(s), /ok zeta\.empty: Given nothing, then nothing - none deployed/);
    assert.match(lines(s), /FAIL zeta\.some: .* - needs workers-dev/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("given a scenario that outlives the suite's deadline, it fails by name and the scenarios after it fail as not run", async () => {
  const dir = liveDir({
    slow: {
      "index.mjs": `export const scenarios = [
        { id: "slow.hangs", title: "Given a hang, then a timeout", boundary: "B19", environments: ["staging"], needs: [], run: () => new Promise(() => {}) },
        { id: "slow.after", title: "Given time is up, then not run", boundary: "B19", environments: ["staging"], needs: [], run: async () => ({ ok: true, detail: "ran" }) },
      ];`,
    },
  });
  try {
    const s = sink();
    const code = await runLive({ argv: ["staging", "--select", "component:slow"], vars: vars(), fetch: fakeWorld().fetch, io: s.io, components: STAGING_COMPONENTS, liveDir: dir, deadlineMs: 100 });
    assert.equal(code, 1);
    assert.match(lines(s), /FAIL slow\.hangs: .* - the suite's deadline passed/);
    assert.match(lines(s), /FAIL slow\.after: .* - not run: the suite's deadline passed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("given the deadline timer fires before the clock reaches the deadline, the scenarios after the cut-off one still don't run", async () => {
  // A clock that never moves: the timer cuts the hang off, but now() never reaches the end.
  const scenarios = [
    { id: "slow.hangs", title: "hang", boundary: "B19", environments: ["staging"], needs: [], run: () => new Promise(() => {}) },
    { id: "slow.after", title: "after", boundary: "B19", environments: ["staging"], needs: [], run: async () => ({ ok: true, detail: "ran" }) },
  ];
  const ctx = { has: () => true, host: "staging.example.test", env: "staging" };
  const results = await runScenarios(scenarios, ctx, { deadlineMs: 20, now: () => 0 });
  assert.deepEqual(results.map((r) => [r.id, r.ok, r.detail]), [
    ["slow.hangs", false, "the suite's deadline passed"],
    ["slow.after", false, "not run: the suite's deadline passed"],
  ]);
});

test("given an unreachable host, the scenario fails rather than passing, naming itself", async () => {
  const s = sink();
  const fetch = async () => {
    throw new TypeError("fetch failed");
  };
  const code = await runLive({ argv: ["staging", "--select", "component:cadence"], vars: vars(), fetch, io: s.io, components: STAGING_COMPONENTS });
  assert.equal(code, 1);
  assert.match(lines(s), /FAIL cadence\.smoke: /);
  assert.match(lines(s), /live-check: staging: FAILED/);
});

test("given a passing run, it prints the selected ids first and ends passed; exit 0", async () => {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", "component:access"], vars: vars(), fetch: fakeWorld().fetch, io: s.io, components: STAGING_COMPONENTS });
  assert.equal(code, 0, lines(s));
  assert.match(s.out.stdout[0], /^live-check: staging --select component:access: \d+ selected: access\./);
  assert.match(s.out.stdout.at(-1), /^live-check: staging: passed/);
});

// FER-0006: order "last" and the run kind.
test("given scenarios some of which say order last, selection keeps discovery order and puts those last, still in discovery order", () => {
  const mk = (id, order) => ({ id, title: "t", boundary: "B1", environments: ["staging"], needs: [], ...(order ? { order } : {}), run: async () => ({ ok: true, detail: "" }) });
  const all = [mk("alpha.flood", "last"), mk("alpha.one"), mk("beta.flood", "last"), mk("beta.one"), mk("gamma.one")];
  assert.deepEqual(select(all, parseSelector("without-need:workers-dev"), "staging").map((s) => s.id), ["alpha.one", "beta.one", "gamma.one", "alpha.flood", "beta.flood"]);
  assert.deepEqual(select(all, parseSelector("component:beta"), "staging").map((s) => s.id), ["beta.one", "beta.flood"]);
});

test("given a scenario with an order other than last, discovery refuses it", async () => {
  const dir = liveDir({ alpha: { "index.mjs": `export const scenarios = [${scenarioSrc("alpha.one", 'order: "first",')}];` } });
  try {
    await assert.rejects(discover(dir), /alpha\.one: order must be one of last/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("given order last, the runner really runs it after the others", async () => {
  const ran = [];
  const mk = (id, order) => ({ id, title: "t", boundary: "B1", environments: ["staging"], needs: [], ...(order ? { order } : {}), run: async () => (ran.push(id), { ok: true, detail: "" }) });
  const chosen = select([mk("alpha.flood", "last"), mk("alpha.one"), mk("beta.one")], parseSelector("without-need:workers-dev"), "staging");
  await runScenarios(chosen, { has: () => true, host: "staging.example.test", env: "staging" });
  assert.deepEqual(ran, ["alpha.one", "beta.one", "alpha.flood"]);
});

test("security: only the nightly workflow, or a run outside Actions that asks, is a nightly run; a deploy's run can't become one by setting the variable", () => {
  const nightly = "StephenGilboy/polyphony/.github/workflows/live-nightly.yml@refs/heads/main";
  const deploy = "StephenGilboy/polyphony/.github/workflows/deploy.yml@refs/heads/main";
  assert.equal(runKindOf({ GITHUB_WORKFLOW_REF: nightly }), "nightly");
  assert.equal(runKindOf({ GITHUB_WORKFLOW_REF: deploy }), "deploy");
  assert.equal(runKindOf({ GITHUB_WORKFLOW_REF: deploy, POLYPHONY_LIVE_SIGN_IN_MAIL: "1" }), "deploy");
  assert.equal(runKindOf({ GITHUB_WORKFLOW_REF: `${deploy}?x=live-nightly.yml@` }), "deploy");
  assert.equal(runKindOf({}), "deploy");
  assert.equal(runKindOf({ POLYPHONY_LIVE_SIGN_IN_MAIL: "1" }), "nightly");
  assert.equal(runKindOf({ POLYPHONY_LIVE_SIGN_IN_MAIL: "true" }), "deploy");
});
