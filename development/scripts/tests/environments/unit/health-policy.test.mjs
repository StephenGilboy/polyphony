// CAD-0006 PR 3 (D-390, D-391): Cadence's probe run is on in staging and
// production. Its Health policy is deploy config per environment
// (POLYPHONY_CADENCE_HEALTH_POLICY fills {{cadence-health-policy}}), refused
// unset, misshapen or over the probe timeout cap; its Cron Trigger is one a
// minute, the same list at every level (rule registry-cron), and the cap is
// half that period.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_PROBE_TIMEOUT_MS, SAMPLE_HOSTS } from "../../../../../edge/packages/testkit/src/environments.ts";
import { REGISTRY_CRONS, VAR_PLACEHOLDERS, checkWorker, deployConfigFor } from "../../../environments/lib/rules.mjs";
import { HEALTH_POLICY_VAR, planWranglerCall } from "../../../environments/lib/guard.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
/** The Workers the deploy keeps off production: a binding to one may be left out there (REP-0007). */
const STAGING_ONLY = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8")).workers;
const OWNER = "FixtureOwnerSubject".padEnd(43, "_");
const ACCESS = { teamDomain: "https://team.cloudflareaccess.com", aud: "a".repeat(64), ciClientId: `${"b".repeat(32)}.access`, mailCaptureAddress: `capture@${SAMPLE_HOSTS.staging.host}` };
const POLICY = { open_after_failures: 3, close_after_successes: 2, probe_timeout_ms: 4321, slow_probe_ms: 1234, isolate_open_after: 3, isolate_cool_down_secs: 30, snapshot_fresh_secs: 10, snapshot_max_age_secs: 60 };
const POLICY_TEXT = JSON.stringify(POLICY);
const facts = (over = {}) => ({ ownerSubjectId: OWNER, storage: { d1: {}, kv: {} }, access: ACCESS, grantLimit: JSON.stringify({ limit: 41, period: 10 }), pageLimit: JSON.stringify({ limit: 47, period: 60 }), serverName: "fixture-server", healthPolicy: POLICY_TEXT, ...over });
const levels = (c) => [["local", c], ["staging", c.env.staging], ["production", c.env.production]];

function cadence() {
  const parsed = readJsonc(readFileSync(join(REPO, "edge/workers/cadence/wrangler.jsonc"), "utf8"));
  assert.ok(parsed.ok);
  return structuredClone(parsed.value);
}

test("given Cadence's wrangler.jsonc, staging and production hold the policy placeholder, local none, and every level runs the probe once a minute", () => {
  const c = cadence();
  assert.deepEqual(checkWorker("cadence", c, STAGING_ONLY).findings, []);
  assert.deepEqual(VAR_PLACEHOLDERS["{{cadence-health-policy}}"], ["staging", "production"]);
  assert.equal(c.vars.CADENCE_HEALTH_POLICY, undefined, "local holds no policy");
  for (const env of ["staging", "production"]) assert.equal(c.env[env].vars.CADENCE_HEALTH_POLICY, "{{cadence-health-policy}}", env);
  assert.deepEqual(REGISTRY_CRONS, ["* * * * *"]);
  for (const [l, level] of levels(c)) assert.deepEqual(level.triggers, { crons: ["* * * * *"] }, l);
});

test("given the cron, the probe timeout cap is half its period, so a run that waits out every timeout ends before the next starts", () => {
  // "* * * * *" fires every minute (developers.cloudflare.com/workers/configuration/cron-triggers/).
  assert.equal(REGISTRY_CRONS.length, 1);
  assert.equal(REGISTRY_CRONS[0], "* * * * *");
  assert.equal(MAX_PROBE_TIMEOUT_MS * 2, 60_000);
});

test("given a well-formed POLYPHONY_CADENCE_HEALTH_POLICY, the deploy fills CADENCE_HEALTH_POLICY with it in staging and production", () => {
  for (const env of ["staging", "production"]) {
    const r = deployConfigFor("cadence", env, cadence(), SAMPLE_HOSTS, facts());
    assert.ok(r.ok, `${env}: ${r.reason}`);
    assert.equal(r.value.env[env].vars.CADENCE_HEALTH_POLICY, POLICY_TEXT, env);
    assert.deepEqual(r.value.env[env].triggers, { crons: ["* * * * *"] }, env);
  }
});

test("security: given the policy unset, misshapen or over the cap, the deploy refuses in each environment, naming the variable and never the value", () => {
  for (const env of ["staging", "production"]) {
    for (const bad of [undefined, "", "not json", "{}", JSON.stringify({ ...POLICY, probe_timeout_ms: MAX_PROBE_TIMEOUT_MS + 1 }), JSON.stringify({ ...POLICY, extra: 1 }), JSON.stringify({ ...POLICY, slow_probe_ms: 0 })]) {
      const r = deployConfigFor("cadence", env, cadence(), SAMPLE_HOSTS, facts({ healthPolicy: bad }));
      assert.equal(r.ok, false, `${env} ${bad}`);
      assert.match(r.reason, /POLYPHONY_CADENCE_HEALTH_POLICY/);
      assert.doesNotMatch(r.reason, /4321|1234/, "never echoes the value");
    }
  }
});

test("security: given the placeholder at the top level, the check refuses it (local deploys nothing, so it is filled only in staging and production)", () => {
  const c = cadence();
  c.vars.CADENCE_HEALTH_POLICY = "{{cadence-health-policy}}";
  assert.ok(checkWorker("cadence", c, STAGING_ONLY).findings.some((f) => f.rule === "var-placeholder"));
});

test("security: given Cadence's cron missing, different or extra at any level, the check refuses it (registry-cron)", () => {
  for (const [l] of levels(cadence())) {
    for (const change of [(x) => delete x.triggers, (x) => (x.triggers = { crons: ["*/5 * * * *"] }), (x) => (x.triggers = { crons: ["* * * * *", "17 * * * *"] })]) {
      const c = cadence();
      change(l === "local" ? c : c.env[l]);
      const found = checkWorker("cadence", c, STAGING_ONLY).findings.filter((f) => f.rule === "registry-cron");
      assert.equal(found.length, 1, `${l}: ${JSON.stringify(found)}`);
      assert.equal(found[0].path, `${l === "local" ? "" : `env.${l}.`}triggers`);
    }
  }
});

test("given another Worker, registry-cron leaves its triggers alone (Fermata's hourly digest)", () => {
  const fermata = readJsonc(readFileSync(join(REPO, "edge/workers/fermata/wrangler.jsonc"), "utf8")).value;
  assert.ok(!checkWorker("fermata", fermata).findings.some((f) => f.rule === "registry-cron"));
});

test("given the guard, it carries POLYPHONY_CADENCE_HEALTH_POLICY to the fill only when set", () => {
  assert.equal(HEALTH_POLICY_VAR, "POLYPHONY_CADENCE_HEALTH_POLICY");
  // A fixture deploy config (D-104), not the synthetic sample the guard refuses.
  const base = {
    POLYPHONY_STAGING_HOST: "staging.example.net",
    POLYPHONY_STAGING_ZONE: "example.net",
    POLYPHONY_PRODUCTION_HOST: "example.net",
    POLYPHONY_PRODUCTION_ZONE: "example.net",
    POLYPHONY_OWNER_DISPLAY_NAME: "Fixture Owner",
    POLYPHONY_SITE_NAME: "Fixture Site",
    POLYPHONY_OWNER_EMAIL: "owner@example.net",
    POLYPHONY_OWNER_SUBJECT_ID: OWNER,
    POLYPHONY_ACCESS_OWNER_IDENTITY: "owner@example.net",
    POLYPHONY_LICENCE_HOLDER: "Fixture Owner",
    POLYPHONY_CONTENT_LICENCE: "Fixture licence",
    POLYPHONY_LICENCE_REQUEST_POINTER: "Fixture pointer",
  };
  const workerDir = join(REPO, "edge/workers/cadence");
  const set = planWranglerCall(["deploy", "--env", "production"], { ...base, [HEALTH_POLICY_VAR]: POLICY_TEXT }, { workerDir });
  const unset = planWranglerCall(["deploy", "--env", "production"], { ...base, [HEALTH_POLICY_VAR]: "" }, { workerDir });
  assert.ok(set.ok, set.reason);
  assert.ok(unset.ok, unset.reason);
  assert.equal(set.healthPolicy, POLICY_TEXT);
  assert.equal(unset.healthPolicy, undefined);
});
