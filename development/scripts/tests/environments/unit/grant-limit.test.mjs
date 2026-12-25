// CAD-0004 PR 1 (D-327, D-06): Cadence's per-Grant Rate Limiting binding.
// Its numbers are deploy config (POLYPHONY_CADENCE_GRANT_LIMIT): a deployed
// level holds only the marker, which the deploy fills, and refuses to fill
// without a well-formed value; the namespaces are Cadence's alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_HOSTS, cadenceGrantLimitProblem, readCadenceGrantLimit } from "../../../../../edge/packages/testkit/src/environments.ts";
import { RATELIMIT_FILLS, UNFILLED_LIMIT, checkAll, checkWorker, deployConfigFor } from "../../../environments/lib/rules.mjs";
import { GRANT_LIMIT_VAR, planWranglerCall } from "../../../environments/lib/guard.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
/** The Workers the deploy keeps off production: a binding to one may be left out there (REP-0007). */
const STAGING_ONLY = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8")).workers;
const LIMIT = JSON.stringify({ limit: 41, period: 10 });
const OWNER = "FixtureOwnerSubject".padEnd(43, "_");
const STORAGE = { d1: {}, kv: {} };
const ACCESS = { teamDomain: "https://team.cloudflareaccess.com", aud: "a".repeat(64), ciClientId: `${"b".repeat(32)}.access`, mailCaptureAddress: `capture@${SAMPLE_HOSTS.staging.host}` };
const facts = (over = {}) => ({ ownerSubjectId: OWNER, storage: STORAGE, access: ACCESS, grantLimit: LIMIT, pageLimit: JSON.stringify({ limit: 47, period: 60 }), serverName: "fixture-server", healthPolicy: JSON.stringify({ open_after_failures: 3, close_after_successes: 2, probe_timeout_ms: 4321, slow_probe_ms: 1234, isolate_open_after: 3, isolate_cool_down_secs: 30, snapshot_fresh_secs: 10, snapshot_max_age_secs: 60 }), ...over });

function cadence() {
  const parsed = readJsonc(readFileSync(join(REPO, "edge/workers/cadence/wrangler.jsonc"), "utf8"));
  assert.ok(parsed.ok);
  return parsed.value;
}

test("given Cadence's wrangler.jsonc, its GRANT_LIMIT binding holds the marker in staging and production and passes the conventions", () => {
  const c = cadence();
  assert.deepEqual(checkWorker("cadence", c, STAGING_ONLY).findings, []);
  assert.equal(c.ratelimits.find((b) => b.name === "GRANT_LIMIT")?.namespace_id, "7032000");
  for (const [env, ns] of [["production", "7032001"], ["staging", "7032002"]]) {
    const b = c.env[env].ratelimits.find((x) => x.name === "GRANT_LIMIT");
    assert.deepEqual({ ...b.simple }, { ...UNFILLED_LIMIT }, env);
    assert.equal(b.namespace_id, ns, env);
  }
  assert.equal(RATELIMIT_FILLS["cadence:GRANT_LIMIT"].placeholder, "{{cadence-grant-limit}}");
});

test("security: given Cadence's namespace on another binding, in Cadence or beside Fermata's, the check refuses it (they would share counters)", () => {
  const c = cadence();
  const twice = { ...c, env: { ...c.env, staging: { ...c.env.staging, ratelimits: [...c.env.staging.ratelimits, { name: "SECOND", namespace_id: "7032002", simple: { ...UNFILLED_LIMIT } }] } } };
  assert.ok(checkAll([{ file: "c", component: "cadence", config: twice }], STAGING_ONLY).some((f) => f.rule === "ratelimit-namespace"));
  const fermata = readJsonc(readFileSync(join(REPO, "edge/workers/fermata/wrangler.jsonc"), "utf8")).value;
  assert.deepEqual(checkAll([{ file: "c", component: "cadence", config: c }, { file: "f", component: "fermata", config: fermata }], STAGING_ONLY), []);
});

test("given a well-formed POLYPHONY_CADENCE_GRANT_LIMIT, the deploy fills GRANT_LIMIT's numbers in staging and production", () => {
  for (const [env, ns] of [["staging", "7032002"], ["production", "7032001"]]) {
    const r = deployConfigFor("cadence", env, cadence(), SAMPLE_HOSTS, facts());
    assert.ok(r.ok, r.reason);
    const b = r.value.env[env].ratelimits.find((x) => x.name === "GRANT_LIMIT");
    assert.deepEqual(b, { name: "GRANT_LIMIT", namespace_id: ns, simple: { limit: 41, period: 10 } });
  }
});

test("security: given no grant limit or a bad shape, the deploy refuses naming the variable, never echoing the value", () => {
  for (const bad of [undefined, "", "not json", "[]", JSON.stringify({ limit: 41 }), JSON.stringify({ limit: 0, period: 60 }), JSON.stringify({ limit: 41, period: 30 }), JSON.stringify({ limit: 4.5, period: 60 }), JSON.stringify({ limit: 41, period: 60, burst: 3 })]) {
    const r = deployConfigFor("cadence", "staging", cadence(), SAMPLE_HOSTS, facts({ grantLimit: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /POLYPHONY_CADENCE_GRANT_LIMIT/);
    if (bad !== undefined && bad !== "") assert.ok(!r.reason.includes(bad), "never echoes the value");
    assert.notEqual(cadenceGrantLimitProblem(bad), null);
  }
});

test("given Fermata's sign-in limits but no grant limit, Cadence's binding still refuses: each binding reads its own variable", () => {
  const signInLimits = JSON.stringify({ per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 37, period: 10 } });
  const r = deployConfigFor("cadence", "staging", cadence(), SAMPLE_HOSTS, facts({ grantLimit: undefined, signInLimits }));
  assert.equal(r.ok, false);
  assert.match(r.reason, /POLYPHONY_CADENCE_GRANT_LIMIT/);
});

test("given readCadenceGrantLimit, a well-formed value reads as { limit, period } and the period is 10 or 60", () => {
  assert.deepEqual({ ...readCadenceGrantLimit(LIMIT).value }, { limit: 41, period: 10 });
  assert.equal(readCadenceGrantLimit(JSON.stringify({ limit: 41, period: 60 })).ok, true);
  assert.equal(cadenceGrantLimitProblem(LIMIT), null);
});

test("given the guard, it carries POLYPHONY_CADENCE_GRANT_LIMIT to the fill only when set", () => {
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
  assert.equal(GRANT_LIMIT_VAR, "POLYPHONY_CADENCE_GRANT_LIMIT");
  const plan = (value) => planWranglerCall(["deploy", "--env", "production"], { ...base, [GRANT_LIMIT_VAR]: value }, { workerDir: join(REPO, "edge/workers/cadence") });
  const [set, unset] = [plan(LIMIT), plan("")];
  assert.ok(set.ok, set.reason);
  assert.ok(unset.ok, unset.reason);
  assert.equal(set.grantLimit, LIMIT);
  assert.equal(unset.grantLimit, undefined);
});
