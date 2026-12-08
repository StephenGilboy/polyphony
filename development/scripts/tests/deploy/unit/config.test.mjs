// INFRA-0004: each deploy job maps its GitHub Environment secrets to the
// names the infra scripts read, per root, and refuses a missing one by name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JOBS, missingFor, rootEnv } from "../../../deploy/lib/config.mjs";

const SENTINEL = "sentinel-config-91c2";
function full(job) {
  const env = {};
  for (const n of missingFor(job, {})) env[n] = `${SENTINEL}-${n}`;
  return env;
}

test("security: given the staging-live job, it needs only staging's read-only state credential, passphrase and endpoint, and no API token", () => {
  const names = missingFor("staging-live", {});
  assert.deepEqual(names.sort(), ["AWS_ENDPOINT_URL_S3", "POLYPHONY_STAGING_HOST", "TF_STATE_PASSPHRASE", "TF_STATE_R2_READONLY_ACCESS_KEY_ID", "TF_STATE_R2_READONLY_SECRET_ACCESS_KEY"].sort());
  const r = rootEnv("staging-live", "staging", full("staging-live"));
  assert.equal(r.ok, true);
  assert.equal(r.env.CLOUDFLARE_API_TOKEN, undefined);
  assert.equal(r.env.AWS_ACCESS_KEY_ID, `${SENTINEL}-TF_STATE_R2_READONLY_ACCESS_KEY_ID`);
});

test("security: given the production-plan job, every credential it maps is a read-only one", () => {
  const names = missingFor("production-plan", {});
  for (const n of names) {
    if (/ACCESS_KEY_ID|SECRET_ACCESS_KEY/.test(n)) assert.match(n, /READONLY/, `${n} must be read-only`);
    if (/API_TOKEN/.test(n)) assert.match(n, /READONLY/, `${n} must be read-only`);
  }
  assert.ok(names.includes("CLOUDFLARE_API_TOKEN_READONLY_PRODUCTION"));
  assert.ok(!names.includes("CLOUDFLARE_API_TOKEN"));
});

test("security: given a root's environment, it holds only that root's state credential, never another root's", () => {
  const env = full("production");
  const p = rootEnv("production", "production", env);
  const s = rootEnv("production", "shared", env);
  assert.equal(p.env.AWS_ACCESS_KEY_ID, `${SENTINEL}-TF_STATE_R2_ACCESS_KEY_ID`);
  assert.equal(s.env.AWS_ACCESS_KEY_ID, `${SENTINEL}-SHARED_TF_STATE_R2_ACCESS_KEY_ID`);
  assert.equal(s.env.TF_VAR_state_passphrase, `${SENTINEL}-SHARED_TF_STATE_PASSPHRASE`);
  for (const k of Object.keys(p.env)) assert.ok(!k.startsWith("SHARED_"), `production's env carries ${k}`);
  for (const k of Object.keys(s.env)) assert.ok(!/^TF_STATE_/.test(k), `shared's env carries ${k}`);
  assert.equal(s.env.TF_VAR_zone_id, undefined, "shared takes no zone id");
});

test("given any job, the map never sets TF_VAR_host or TF_VAR_production_host, and drops a preset one (PLAT-0006)", () => {
  for (const job of Object.keys(JOBS)) {
    const env = { ...full(job), TF_VAR_host: "x.example.com", TF_VAR_production_host: "y.example.com" };
    for (const root of Object.keys(JOBS[job].roots)) {
      const r = rootEnv(job, root, env);
      assert.equal(r.ok, true, `${job}/${root}`);
      assert.equal(r.env.TF_VAR_host, undefined);
      assert.equal(r.env.TF_VAR_production_host, undefined);
    }
  }
});

test("given a missing secret, the refusal names the variable and never a value", () => {
  const env = full("staging");
  delete env.TF_STATE_PASSPHRASE;
  const r = rootEnv("staging", "staging", env);
  assert.equal(r.ok, false);
  assert.match(r.reason, /TF_STATE_PASSPHRASE/);
  assert.ok(!r.reason.includes(SENTINEL));
});

test("given the drift job, it maps each root's own read-only credential and the settings token", () => {
  const names = missingFor("drift", {});
  for (const n of ["STAGING_TF_STATE_R2_READONLY_ACCESS_KEY_ID", "PRODUCTION_TF_STATE_PASSPHRASE", "SHARED_TF_STATE_R2_READONLY_SECRET_ACCESS_KEY", "CLOUDFLARE_API_TOKEN_READONLY", "GH_SETTINGS_READ_TOKEN", "POLYPHONY_STAGING_HOST", "POLYPHONY_PRODUCTION_HOST"]) assert.ok(names.includes(n), n);
  const r = rootEnv("drift", "staging", full("drift"));
  assert.equal(r.env.CLOUDFLARE_API_TOKEN, `${SENTINEL}-CLOUDFLARE_API_TOKEN_READONLY`);
  assert.equal(r.env.TF_VAR_access_owner_emails, `${SENTINEL}-TF_VAR_access_owner_emails`);
});

test("given an unknown job or a root the job doesn't hold, the map refuses", () => {
  assert.equal(rootEnv("nope", "staging", {}).ok, false);
  assert.equal(rootEnv("staging", "production", full("staging")).ok, false);
});
