// PLAT-0006 unit tests: OpenTofu's host variables come only from the deploy
// config (INFRA-0003's readDeployConfig, D-104), never from terraform.tfvars
// or a preset TF_VAR_*. Refusals name variables, never values.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { TOFU_HOST_VARS, tofuHostVars } from "../../../infra/lib/deploy-config.mjs";
import { SAMPLE_DEPLOY_CONFIG } from "../../../../../edge/packages/testkit/src/environments.ts";

const CLI = fileURLToPath(new URL("../../../infra/lib/deploy-config.mjs", import.meta.url));
const HOSTS = {
  POLYPHONY_STAGING_HOST: "staging.owner-fixture.net",
  POLYPHONY_STAGING_ZONE: "owner-fixture.net",
  POLYPHONY_PRODUCTION_HOST: "owner-fixture.net",
  POLYPHONY_PRODUCTION_ZONE: "owner-fixture.net",
};
const VALUES = /owner-fixture|example\.com|example\.test|other-fixture/;

const refused = (r) => {
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.doesNotMatch(r.reason, VALUES, r.reason);
  return r.reason;
};

test("given the deploy config, staging gets its own host and production's", () => {
  assert.deepEqual(tofuHostVars("staging", HOSTS), { ok: true, vars: { TF_VAR_host: "staging.owner-fixture.net", TF_VAR_production_host: "owner-fixture.net" } });
});

test("given the deploy config, production gets its host only", () => {
  assert.deepEqual(tofuHostVars("production", HOSTS), { ok: true, vars: { TF_VAR_host: "owner-fixture.net" } });
});

test("given the shared root, no host is needed", () => {
  assert.deepEqual(tofuHostVars("shared", {}), { ok: true, vars: {} });
});

test("given the hosts but none of the Owner's identity (the production-plan and drift jobs), the hosts still read", () => {
  assert.equal(tofuHostVars("production", HOSTS).ok, true);
});

test("given a missing or empty host variable, it refuses naming the variable", () => {
  for (const name of Object.keys(HOSTS)) {
    for (const env of [{ ...HOSTS, [name]: undefined }, { ...HOSTS, [name]: "" }]) {
      assert.match(refused(tofuHostVars("staging", env)), new RegExp(name));
    }
  }
});

test("given the synthetic sample's hosts, it refuses: the sample is never deployed", () => {
  const sample = Object.fromEntries(Object.keys(HOSTS).map((n) => [n, SAMPLE_DEPLOY_CONFIG[n]]));
  assert.match(refused(tofuHostVars("production", sample)), /sample/);
});

test("given a reserved name, a host outside its zone, or staging equal to production, it refuses", () => {
  assert.match(refused(tofuHostVars("staging", { ...HOSTS, POLYPHONY_STAGING_HOST: "staging.example.test", POLYPHONY_STAGING_ZONE: "example.test" })), /POLYPHONY_STAGING_HOST/);
  assert.match(refused(tofuHostVars("staging", { ...HOSTS, POLYPHONY_STAGING_HOST: "staging.other-fixture.net" })), /POLYPHONY_STAGING_HOST/);
  assert.match(refused(tofuHostVars("production", { ...HOSTS, POLYPHONY_STAGING_HOST: "owner-fixture.net" })), /POLYPHONY_STAGING_HOST/);
});

test("given a preset TF_VAR_host or TF_VAR_production_host, agreeing or not, it refuses rather than picking one", () => {
  assert.deepEqual([...TOFU_HOST_VARS], ["TF_VAR_host", "TF_VAR_production_host"]);
  for (const root of ["staging", "production", "shared"]) {
    for (const n of TOFU_HOST_VARS) {
      for (const v of ["other-fixture.net", "owner-fixture.net"]) {
        assert.match(refused(tofuHostVars(root, { ...HOSTS, [n]: v })), new RegExp(n));
      }
    }
  }
});

test("given an unknown root, it refuses", () => {
  assert.equal(tofuHostVars("elsewhere", HOSTS).ok, false);
});

test("given the CLI, it prints NAME=value lines for the shell, and on a refusal only names on stderr", () => {
  const env = { PATH: process.env.PATH, ...HOSTS };
  const ok = spawnSync(process.execPath, [CLI, "staging"], { env, encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, "TF_VAR_host=staging.owner-fixture.net\nTF_VAR_production_host=owner-fixture.net\n");
  const bad = spawnSync(process.execPath, [CLI, "production"], { env: { ...env, POLYPHONY_PRODUCTION_ZONE: "" }, encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /^refusing to run: .*POLYPHONY_PRODUCTION_ZONE/);
  assert.doesNotMatch(bad.stderr, VALUES);
});
