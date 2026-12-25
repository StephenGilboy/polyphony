// CAD-0006 PR 3 (D-391, D-06): Cadence's Health policy is deploy config.
// POLYPHONY_CADENCE_HEALTH_POLICY is required exactly when a Worker in the
// run holds {{cadence-health-policy}}: staging, production, and the
// production-plan dry run before the approval (D-373). A bad shape, or a
// probe timeout over the cap, refuses before anything deploys, naming the
// variable and never the value.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { placeholdersInRun } from "../../../deploy/lib/workers.mjs";
import { CONDITIONAL_VARS, PLAN_MIRRORED_VARS, checkJob, requiredNames, runEnvironment } from "../../../deploy/lib/config.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const VAR = "POLYPHONY_CADENCE_HEALTH_POLICY";
const PLACEHOLDER = "{{cadence-health-policy}}";
const POLICY = { open_after_failures: 3, close_after_successes: 2, probe_timeout_ms: 4321, slow_probe_ms: 1234, isolate_open_after: 3, isolate_cool_down_secs: 30, snapshot_fresh_secs: 10, snapshot_max_age_secs: 60 };
const base = (job) => Object.fromEntries(requiredNames(job).map((n) => [n, "set"]));
const uses = new Set([PLACEHOLDER]);

test("given the Workers a run deploys, the Health policy is required in staging, production and production-plan, because Cadence holds the placeholder in both environments", () => {
  assert.deepEqual(CONDITIONAL_VARS[VAR], [PLACEHOLDER]);
  assert.ok(placeholdersInRun(REPO, "staging").has(PLACEHOLDER), "staging deploys Cadence");
  assert.ok(placeholdersInRun(REPO, "production").has(PLACEHOLDER), "production deploys Cadence");
  assert.equal(runEnvironment("production-plan"), "production");
  for (const job of ["staging-live", "production", "production-plan"]) {
    assert.ok(checkJob(job, base(job), { placeholders: uses }).some((x) => x.includes(`${VAR} not set`)), job);
  }
  assert.ok(!checkJob("staging-live", base("staging-live"), { placeholders: new Set() }).some((x) => x.includes(VAR)), "a run without Cadence needs none");
});

test("security: given a job whose run uses the policy, a bad shape or a probe timeout over the cap refuses naming the variable only", () => {
  for (const job of ["staging-live", "production", "production-plan"]) {
    for (const bad of ["{}", "4321", JSON.stringify({ ...POLICY, probe_timeout_ms: 30_001 }), JSON.stringify({ ...POLICY, extra: 1 }), JSON.stringify({ ...POLICY, slow_probe_ms: 0 })]) {
      const p = checkJob(job, { ...base(job), [VAR]: bad }, { placeholders: uses });
      assert.ok(p.some((x) => x.includes(VAR)), `${job}: ${p.join("; ")}`);
      assert.ok(!/4321|1234/.test(p.join(" ")), "never echoes the value");
    }
    // (production's own base also lacks real hosts; only this variable's problems matter here.)
    const mine = (value) => checkJob(job, { ...base(job), [VAR]: value }, { placeholders: uses }).filter((x) => x.includes(VAR));
    assert.deepEqual(mine(JSON.stringify(POLICY)), [], job);
    assert.deepEqual(mine(JSON.stringify({ ...POLICY, probe_timeout_ms: 30_000 })), [], `${job} at the cap`);
  }
});

test("given deploy.yml, the staging, production-plan and production jobs pass POLYPHONY_CADENCE_HEALTH_POLICY from the environment's variables, and no other job", () => {
  const yml = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
  const job = (name, next) => yml.slice(yml.indexOf(`\n  ${name}:\n`), next ? yml.indexOf(`\n  ${next}:\n`) : undefined);
  const line = /\n {10}POLYPHONY_CADENCE_HEALTH_POLICY: \$\{\{ secrets\.POLYPHONY_CADENCE_HEALTH_POLICY \}\}\n/;
  assert.match(job("staging", "staging-live"), line);
  assert.match(job("production-plan", "full-check"), line);
  assert.match(job("production", null), line);
  for (const [name, next] of [["staging-live", "production-plan"], ["full-check", "production"]]) assert.doesNotMatch(job(name, next), /CADENCE_HEALTH_POLICY/, name);
});

test("given the repo settings, staging, production and production-plan list it as a secret, so the bootstrap's mirror leaves it alone (D-428)", () => {
  const settings = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  const envs = settings.environments;
  for (const name of ["staging", "production", "production-plan"]) assert.ok(envs[name].secrets.includes(VAR) && !envs[name].variables.includes(VAR), name);
  assert.ok(!PLAN_MIRRORED_VARS.includes(VAR));
});
