// CAD-0004 PR 1 (D-327, D-06): Cadence's per-Grant limit numbers are deploy
// config. POLYPHONY_CADENCE_GRANT_LIMIT is required exactly when a Worker in
// the run holds Cadence's GRANT_LIMIT binding, is staging's variable only
// while Cadence is staging-only, and a bad shape is refused by name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { placeholdersInRun } from "../../../deploy/lib/workers.mjs";
import { CONDITIONAL_VARS, checkJob, requiredNames } from "../../../deploy/lib/config.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const VAR = "POLYPHONY_CADENCE_GRANT_LIMIT";
const base = (job) => Object.fromEntries(requiredNames(job).map((n) => [n, "set"]));

test("given the Workers a run deploys, the grant limit is required when Cadence's GRANT_LIMIT binding is among them", () => {
  assert.deepEqual(CONDITIONAL_VARS[VAR], ["{{cadence-grant-limit}}"]);
  assert.ok(placeholdersInRun(REPO, "staging").has("{{cadence-grant-limit}}"), "staging deploys Cadence");
  assert.ok(placeholdersInRun(REPO, "production").has("{{cadence-grant-limit}}"), "production deploys Cadence (CAD-0005)");
  const uses = new Set(["{{cadence-grant-limit}}"]);
  assert.ok(checkJob("staging-live", base("staging-live"), { placeholders: uses }).some((x) => x.includes(`${VAR} not set`)));
  assert.ok(!checkJob("staging-live", base("staging-live"), { placeholders: new Set() }).some((x) => x.includes(VAR)), "a run without Cadence needs none");
});

test("given the production job, a run that deploys Cadence there can't go ahead without the variable (the story taking Cadence off staging-only must add it)", () => {
  const uses = new Set(["{{cadence-grant-limit}}"]);
  assert.ok(checkJob("production", base("production"), { placeholders: uses }).some((x) => x.includes(`${VAR} not set`)));
});

test("security: given a job whose run uses the grant limit, a bad shape refuses naming the variable only", () => {
  const uses = new Set(["{{cadence-grant-limit}}"]);
  for (const bad of [JSON.stringify({ limit: 41, period: 30 }), JSON.stringify({ limit: -41, period: 60 }), "41"]) {
    const p = checkJob("staging-live", { ...base("staging-live"), [VAR]: bad }, { placeholders: uses });
    assert.ok(p.some((x) => x.includes(VAR)), p.join("; "));
    assert.ok(!p.join(" ").includes("41"), "never echoes the value");
  }
  assert.deepEqual(checkJob("staging-live", { ...base("staging-live"), [VAR]: JSON.stringify({ limit: 41, period: 60 }) }, { placeholders: uses }), []);
});

test("given deploy.yml, the staging job passes POLYPHONY_CADENCE_GRANT_LIMIT from the environment's secrets (D-428), and production's too, production-plan's for its dry run (D-373), and no other job (CAD-0005)", () => {
  const yml = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
  const job = (name, next) => yml.slice(yml.indexOf(`\n  ${name}:\n`), next ? yml.indexOf(`\n  ${next}:\n`) : undefined);
  assert.match(job("staging", "staging-live"), /\n {10}POLYPHONY_CADENCE_GRANT_LIMIT: \$\{\{ secrets\.POLYPHONY_CADENCE_GRANT_LIMIT \}\}\n/);
  // CAD-0005: production's job passes it too; the jobs that deploy no Worker don't.
  assert.match(job("production", null), /\n {10}POLYPHONY_CADENCE_GRANT_LIMIT: \$\{\{ secrets\.POLYPHONY_CADENCE_GRANT_LIMIT \}\}\n/);
  // D-373, D-428: production-plan holds production's private settings for its dry run before the approval.
  assert.match(job("production-plan", "full-check"), /\n {10}POLYPHONY_CADENCE_GRANT_LIMIT: \$\{\{ secrets\.POLYPHONY_CADENCE_GRANT_LIMIT \}\}\n/);
  for (const [name, next] of [["staging-live", "production-plan"], ["full-check", "production"]]) assert.doesNotMatch(job(name, next), /CADENCE_GRANT_LIMIT/, name);
});

test("given the repo settings, staging's and production's environments list it as a secret, never a variable (CAD-0005, D-428)", () => {
  const settings = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  const envs = settings.environments;
  for (const name of ["staging", "production-plan", "production"]) {
    assert.ok(envs[name].secrets.includes(VAR), name);
    assert.ok(!envs[name].variables.includes(VAR), name);
  }
});
