// FU-727 (D-359, D-06): Fermata's per-network OAuth limit numbers are deploy
// config. POLYPHONY_FERMATA_OAUTH_LIMIT is required exactly when a Worker in
// the run holds Fermata's OAUTH_NETWORK_LIMIT binding, is staging's variable
// only while Fermata is staging-only (production gets it with CAD-0005), and
// a bad shape is refused by name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { placeholdersInRun } from "../../../deploy/lib/workers.mjs";
import { CONDITIONAL_VARS, checkJob, requiredNames } from "../../../deploy/lib/config.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const VAR = "POLYPHONY_FERMATA_OAUTH_LIMIT";
const base = (job) => Object.fromEntries(requiredNames(job).map((n) => [n, "set"]));

test("given the Workers a run deploys, the OAuth limit is required when Fermata's OAUTH_NETWORK_LIMIT binding is among them", () => {
  assert.deepEqual(CONDITIONAL_VARS[VAR], ["{{fermata-oauth-network-limit}}"]);
  assert.ok(placeholdersInRun(REPO, "staging").has("{{fermata-oauth-network-limit}}"), "staging deploys Fermata");
  assert.ok(placeholdersInRun(REPO, "production").has("{{fermata-oauth-network-limit}}"), "production deploys Fermata (CAD-0005)");
  const uses = new Set(["{{fermata-oauth-network-limit}}"]);
  assert.ok(checkJob("staging-live", base("staging-live"), { placeholders: uses }).some((x) => x.includes(`${VAR} not set`)));
  assert.ok(!checkJob("staging-live", base("staging-live"), { placeholders: new Set() }).some((x) => x.includes(VAR)), "a run without Fermata needs none");
});

test("given the production job, a run that deploys Fermata there can't go ahead without the variable (CAD-0005 must add it)", () => {
  const uses = new Set(["{{fermata-oauth-network-limit}}"]);
  assert.ok(checkJob("production", base("production"), { placeholders: uses }).some((x) => x.includes(`${VAR} not set`)));
});

test("security: given a job whose run uses the grant limit, a bad shape refuses naming the variable only (OAuth limit)", () => {
  const uses = new Set(["{{fermata-oauth-network-limit}}"]);
  for (const bad of [JSON.stringify({ limit: 41, period: 30 }), JSON.stringify({ limit: -41, period: 60 }), "41"]) {
    const p = checkJob("staging-live", { ...base("staging-live"), [VAR]: bad }, { placeholders: uses });
    assert.ok(p.some((x) => x.includes(VAR)), p.join("; "));
    assert.ok(!p.join(" ").includes("41"), "never echoes the value");
  }
  assert.deepEqual(checkJob("staging-live", { ...base("staging-live"), [VAR]: JSON.stringify({ limit: 41, period: 60 }) }, { placeholders: uses }), []);
});

test("given deploy.yml, the staging job passes POLYPHONY_FERMATA_OAUTH_LIMIT from the environment's secrets (D-428), and production's too, production-plan's for its dry run (D-373), and no other job (CAD-0005)", () => {
  const yml = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
  const job = (name, next) => yml.slice(yml.indexOf(`\n  ${name}:\n`), next ? yml.indexOf(`\n  ${next}:\n`) : undefined);
  assert.match(job("staging", "staging-live"), /\n {10}POLYPHONY_FERMATA_OAUTH_LIMIT: \$\{\{ secrets\.POLYPHONY_FERMATA_OAUTH_LIMIT \}\}\n/);
  // CAD-0005: production's job passes it too; the jobs that deploy no Worker don't.
  assert.match(job("production", null), /\n {10}POLYPHONY_FERMATA_OAUTH_LIMIT: \$\{\{ secrets\.POLYPHONY_FERMATA_OAUTH_LIMIT \}\}\n/);
  // D-373, D-428: production-plan holds production's private settings for its dry run before the approval.
  assert.match(job("production-plan", "full-check"), /\n {10}POLYPHONY_FERMATA_OAUTH_LIMIT: \$\{\{ secrets\.POLYPHONY_FERMATA_OAUTH_LIMIT \}\}\n/);
  for (const [name, next] of [["staging-live", "production-plan"], ["full-check", "production"]]) assert.doesNotMatch(job(name, next), /FERMATA_OAUTH_LIMIT/, name);
});

test("given the repo settings, staging's and production's environments list it as a secret, never a variable (CAD-0005, D-428)", () => {
  const settings = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  const envs = settings.environments;
  for (const name of ["staging", "production-plan", "production"]) {
    assert.ok(envs[name].secrets.includes(VAR), name);
    assert.ok(!envs[name].variables.includes(VAR), name);
  }
});
