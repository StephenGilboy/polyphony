// PLAT-0018 (D-363): the full runs and the production approval. The policy
// accepts check.yml and deploy.yml as written, and refuses each widening:
// check.yml's full-run triggers with a secret, an environment, a write
// scope, inputs or another trigger; the schedule or a manual run in another
// workflow; actions: write anywhere but deploy.yml's full-check job, or on
// that job when it changes shape; production-gate on another job; and
// production without full-check before it, in any workflow file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkWorkflow, readYaml } from "../../lib/workflow-policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const CHECK = ".github/workflows/check.yml";
const DEPLOY = ".github/workflows/deploy.yml";
const TEXT = { [CHECK]: readFileSync(join(ROOT, CHECK), "utf8"), [DEPLOY]: readFileSync(join(ROOT, DEPLOY), "utf8") };
const problems = (text, name) => checkWorkflow(readYaml(text, name), name);
const refused = (text, re, name) => {
  const p = problems(text, name);
  assert.ok(p.some((x) => re.test(x)), `expected ${re} in:\n${p.join("\n") || "(no problems)"}`);
};
const swap = (name, from, to) => {
  assert.ok(TEXT[name].includes(from), `${name} no longer holds ${JSON.stringify(from)}`);
  return TEXT[name].replace(from, to);
};

test("given check.yml and deploy.yml as written, the policy accepts them", () => {
  assert.deepEqual(problems(TEXT[CHECK], CHECK), []);
  assert.deepEqual(problems(TEXT[DEPLOY], DEPLOY), []);
});

test("given check.yml, it runs on pull requests, pushes to main, one nightly schedule and a manual run with no inputs", () => {
  const doc = readYaml(TEXT[CHECK], CHECK);
  assert.deepEqual(Object.keys(doc.on).sort(), ["pull_request", "push", "schedule", "workflow_dispatch"]);
  assert.equal(doc.on.workflow_dispatch, null);
  assert.equal(doc.on.schedule.length, 1);
  assert.deepEqual(doc.permissions, { contents: "read" });
});

test("security: given check.yml with its full runs naming a secret, an environment or a write scope, it is refused", () => {
  const job = "  check:\n";
  refused(swap(CHECK, job, `${job}    env:\n      T: \${{ secrets.ANY_TOKEN }}\n`), /check\.yml names a secret/, CHECK);
  refused(swap(CHECK, job, `${job}    environment: production\n`), /check\.yml may name no environment/, CHECK);
  refused(swap(CHECK, "permissions:\n  contents: read\n", "permissions:\n  contents: write\n"), /check\.yml holds nothing above read/, CHECK);
  refused(swap(CHECK, job, `${job}    permissions:\n      actions: write\n`), /actions: write is allowed only on deploy\.yml's full-check job/, CHECK);
});

test("security: given check.yml with workflow_dispatch inputs, it is refused", () => {
  refused(swap(CHECK, "  workflow_dispatch:\n", "  workflow_dispatch:\n    inputs:\n      full:\n        type: string\n"), /check\.yml: workflow_dispatch takes no inputs/, CHECK);
});

test("security: given check.yml's schedule and manual run copied into another workflow beside other triggers, they are refused", () => {
  const other = ".github/workflows/other.yml";
  refused(TEXT[CHECK], /schedule is allowed only in a workflow whose only trigger is schedule/, other);
  refused(TEXT[CHECK], /trigger workflow_dispatch is allowed only in/, other);
});

test("given deploy.yml, full-check holds the approval in production-gate and production waits for it", () => {
  const doc = readYaml(TEXT[DEPLOY], DEPLOY);
  const gate = doc.jobs["full-check"];
  assert.equal(gate.environment, "production-gate");
  assert.deepEqual(gate.permissions, { contents: "read", actions: "write" });
  assert.deepEqual(gate.steps.filter((s) => s.run !== undefined).map((s) => s.run.trim()), ["development/scripts/deploy/require-full-check.sh"]);
  for (const s of gate.steps) assert.ok(!/secrets\./.test(JSON.stringify(s)), "full-check reads a secret");
  assert.ok([].concat(doc.jobs.production.needs).includes("full-check"));
  const writers = Object.entries(doc.jobs).filter(([, j]) => Object.values(j.permissions ?? {}).includes("write")).map(([id]) => id);
  assert.deepEqual(writers, ["full-check"]);
});

test("security: given production without full-check before it, it is refused", () => {
  refused(swap(DEPLOY, "needs: [production-plan, full-check]", "needs: production-plan"), /environment production needs: must name full-check/, DEPLOY);
  refused(swap(DEPLOY, "environment: production-gate", "environment: production-plan"), /environment production needs: must name full-check, a job in environment production-gate/, DEPLOY);
});

test("security: given production-gate on another job, it is refused", () => {
  refused(swap(DEPLOY, "  full-check:\n", "  gatekeeper:\n").replace("needs: [production-plan, full-check]", "needs: [production-plan, gatekeeper]"), /environment production-gate is allowed only on a job named full-check/, DEPLOY);
});

test("security: given full-check widened, actions: write is refused", () => {
  refused(swap(DEPLOY, "      contents: read\n      actions: write\n", "      contents: write\n      actions: write\n"), /actions: write is allowed only .*the job also holds contents: write/, DEPLOY);
  refused(swap(DEPLOY, "        run: development/scripts/deploy/require-full-check.sh\n", "        run: development/scripts/deploy/require-full-check.sh\n      - run: development/scripts/deploy/setup.sh\n"), /actions: write is allowed only .*its run: lines are/, DEPLOY);
  const prod = "      cancel-in-progress: false\n    permissions:\n      contents: read\n      actions: read\n";
  refused(swap(DEPLOY, prod, prod.replace("actions: read", "actions: write")), /jobs\.production\.permissions\.actions: write is allowed only/, DEPLOY);
});

test("security: given an environment in a workflow that isn't a deploy workflow, production-gate included, it is still refused", () => {
  refused(TEXT[DEPLOY], /environment is allowed only in deploy\.yml and drift\.yml/, ".github/workflows/other-deploy.yml");
});
