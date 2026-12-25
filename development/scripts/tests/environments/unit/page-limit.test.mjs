// FU-852 (D-06): Cadence's Rate Limiting binding for the pages Overture
// composes. Its numbers are deploy config of their own
// (POLYPHONY_CADENCE_PAGE_LIMIT), beside the per-Grant limit's: a deployed
// level holds only the marker, which the deploy fills, and refuses to fill
// without a well-formed value.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_HOSTS, cadencePageLimitProblem, readCadencePageLimit } from "../../../../../edge/packages/testkit/src/environments.ts";
import { RATELIMIT_FILLS, UNFILLED_LIMIT, checkWorker, deployConfigFor } from "../../../environments/lib/rules.mjs";
import { PAGE_LIMIT_VAR, planWranglerCall } from "../../../environments/lib/guard.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
/** The Workers the deploy keeps off production: a binding to one may be left out there (REP-0007). */
const STAGING_ONLY = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8")).workers;
const LIMIT = JSON.stringify({ limit: 47, period: 10 });
const OWNER = "FixtureOwnerSubject".padEnd(43, "_");
const STORAGE = { d1: {}, kv: {} };
const ACCESS = { teamDomain: "https://team.cloudflareaccess.com", aud: "a".repeat(64), ciClientId: `${"b".repeat(32)}.access`, mailCaptureAddress: `capture@${SAMPLE_HOSTS.staging.host}` };
const facts = (over = {}) => ({ ownerSubjectId: OWNER, storage: STORAGE, access: ACCESS, grantLimit: JSON.stringify({ limit: 41, period: 60 }), pageLimit: LIMIT, serverName: "fixture-server", healthPolicy: JSON.stringify({ open_after_failures: 3, close_after_successes: 2, probe_timeout_ms: 4321, slow_probe_ms: 1234, isolate_open_after: 3, isolate_cool_down_secs: 30, snapshot_fresh_secs: 10, snapshot_max_age_secs: 60 }), ...over });

function cadence() {
  const parsed = readJsonc(readFileSync(join(REPO, "edge/workers/cadence/wrangler.jsonc"), "utf8"));
  assert.ok(parsed.ok);
  return parsed.value;
}

test("given Cadence's wrangler.jsonc, its PAGE_LIMIT binding holds the marker in staging and production, on namespaces of its own, and passes the conventions", () => {
  const c = cadence();
  assert.deepEqual(checkWorker("cadence", c, STAGING_ONLY).findings, []);
  assert.equal(c.ratelimits.find((b) => b.name === "PAGE_LIMIT")?.namespace_id, "7032003");
  for (const [env, ns] of [["production", "7032004"], ["staging", "7032005"]]) {
    const b = c.env[env].ratelimits.find((x) => x.name === "PAGE_LIMIT");
    assert.deepEqual({ ...b.simple }, { ...UNFILLED_LIMIT }, env);
    assert.equal(b.namespace_id, ns, env);
  }
  assert.equal(RATELIMIT_FILLS["cadence:PAGE_LIMIT"].placeholder, "{{cadence-page-limit}}");
});

test("given both limits, the deploy fills each binding from its own variable in staging and production", () => {
  for (const env of ["staging", "production"]) {
    const r = deployConfigFor("cadence", env, cadence(), SAMPLE_HOSTS, facts());
    assert.ok(r.ok, r.reason);
    const simple = (name) => r.value.env[env].ratelimits.find((x) => x.name === name).simple;
    assert.deepEqual(simple("PAGE_LIMIT"), { limit: 47, period: 10 });
    assert.deepEqual(simple("GRANT_LIMIT"), { limit: 41, period: 60 });
  }
});

test("security: given no page limit or a bad shape, the deploy refuses naming the variable, never echoing the value, though the Grant limit is there", () => {
  for (const bad of [undefined, "", "not json", "[]", JSON.stringify({ limit: 47 }), JSON.stringify({ limit: 0, period: 60 }), JSON.stringify({ limit: 47, period: 30 }), JSON.stringify({ limit: 4.5, period: 60 }), JSON.stringify({ limit: 47, period: 60, burst: 3 })]) {
    const r = deployConfigFor("cadence", "staging", cadence(), SAMPLE_HOSTS, facts({ pageLimit: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /POLYPHONY_CADENCE_PAGE_LIMIT/);
    if (bad !== undefined && bad !== "") assert.ok(!r.reason.includes(bad), "never echoes the value");
    assert.notEqual(cadencePageLimitProblem(bad), null);
  }
  assert.deepEqual({ ...readCadencePageLimit(LIMIT).value }, { limit: 47, period: 10 });
  assert.equal(cadencePageLimitProblem(LIMIT), null);
});

test("given the guard, it carries POLYPHONY_CADENCE_PAGE_LIMIT to the fill only when set", () => {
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
  assert.equal(PAGE_LIMIT_VAR, "POLYPHONY_CADENCE_PAGE_LIMIT");
  const plan = (value) => planWranglerCall(["deploy", "--env", "production"], { ...base, [PAGE_LIMIT_VAR]: value }, { workerDir: join(REPO, "edge/workers/cadence") });
  const [set, unset] = [plan(LIMIT), plan("")];
  assert.ok(set.ok, set.reason);
  assert.ok(unset.ok, unset.reason);
  assert.equal(set.pageLimit, LIMIT);
  assert.equal(unset.pageLimit, undefined);
});
