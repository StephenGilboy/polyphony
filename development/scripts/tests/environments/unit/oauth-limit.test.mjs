// FU-727 (D-359, D-06): Fermata's per-network limit on its public OAuth
// endpoints. Its numbers are deploy config (POLYPHONY_FERMATA_OAUTH_LIMIT):
// a deployed level holds only the marker, which the deploy fills, and
// refuses to fill without a well-formed value; the namespaces are its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_HOSTS, fermataOAuthLimitProblem, readFermataOAuthLimit } from "../../../../../edge/packages/testkit/src/environments.ts";
import { RATELIMIT_FILLS, UNFILLED_LIMIT, checkAll, checkWorker, deployConfigFor } from "../../../environments/lib/rules.mjs";
import { OAUTH_LIMIT_VAR, planWranglerCall } from "../../../environments/lib/guard.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";
import { BACKUP_FACTS } from "./backup-fixture.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
/** The Workers the deploy keeps off production: a binding to one may be left out there (REP-0007). */
const STAGING_ONLY = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8")).workers;
const LIMIT = JSON.stringify({ limit: 43, period: 10 });
const SIGN_IN = JSON.stringify({ per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 37, period: 60 } });
const LIFETIMES = JSON.stringify({ sign_in_link: 420, access_token: 1800, grant_visitor: 864000, grant_owner: 432000 });
const OWNER = "FixtureOwnerSubject".padEnd(43, "_");
const STORAGE = { d1: { fermata: "11111111-2222-4333-8444-555555555555" }, kv: { fermata: "0123456789abcdef0123456789abcdef" } };
const ACCESS = { teamDomain: "https://team.cloudflareaccess.com", aud: "a".repeat(64), ciClientId: `${"b".repeat(32)}.access`, mailCaptureAddress: `capture@${SAMPLE_HOSTS.staging.host}` };
const facts = (over = {}) => ({ ...BACKUP_FACTS, ownerSubjectId: OWNER, liveComponents: JSON.stringify(["cadence", "fermata", "motif-tonic"]), storage: STORAGE, access: ACCESS, lifetimes: LIFETIMES, signInLimits: SIGN_IN, oauthLimit: LIMIT, siteName: "Fixture Site", turnstileSitekey: ["0x4AAAAAAA", "FixtureSite", "key01"].join(""), ...over });

function fermata() {
  const parsed = readJsonc(readFileSync(join(REPO, "edge/workers/fermata/wrangler.jsonc"), "utf8"));
  assert.ok(parsed.ok);
  return parsed.value;
}

test("given Fermata's wrangler.jsonc, its OAUTH_NETWORK_LIMIT binding holds the marker in staging and production, on its own namespaces, and passes the conventions", () => {
  const c = fermata();
  assert.deepEqual(checkWorker("fermata", c).findings, []);
  assert.equal(c.ratelimits.find((b) => b.name === "OAUTH_NETWORK_LIMIT")?.namespace_id, "7031003");
  for (const [env, ns] of [["production", "7031004"], ["staging", "7031005"]]) {
    const b = c.env[env].ratelimits.find((x) => x.name === "OAUTH_NETWORK_LIMIT");
    assert.deepEqual({ ...b.simple }, { ...UNFILLED_LIMIT }, env);
    assert.equal(b.namespace_id, ns, env);
  }
  assert.equal(RATELIMIT_FILLS["fermata:OAUTH_NETWORK_LIMIT"].placeholder, "{{fermata-oauth-network-limit}}");
  const cadence = readJsonc(readFileSync(join(REPO, "edge/workers/cadence/wrangler.jsonc"), "utf8")).value;
  assert.deepEqual(checkAll([{ file: "f", component: "fermata", config: c }, { file: "c", component: "cadence", config: cadence }], STAGING_ONLY), []);
});

test("given a well-formed POLYPHONY_FERMATA_OAUTH_LIMIT, the deploy fills OAUTH_NETWORK_LIMIT's numbers in staging and production, and the sign-in binding keeps its own", () => {
  for (const [env, ns] of [["staging", "7031005"], ["production", "7031004"]]) {
    const r = deployConfigFor("fermata", env, fermata(), SAMPLE_HOSTS, facts());
    assert.ok(r.ok, r.reason);
    const limits = r.value.env[env].ratelimits;
    assert.deepEqual(limits.find((x) => x.name === "OAUTH_NETWORK_LIMIT"), { name: "OAUTH_NETWORK_LIMIT", namespace_id: ns, simple: { limit: 43, period: 10 } });
    assert.deepEqual(limits.find((x) => x.name === "SIGN_IN_IP_LIMIT").simple, { limit: 37, period: 60 });
  }
});

test("security: given a missing or ill-shaped POLYPHONY_FERMATA_OAUTH_LIMIT, the deploy refuses naming the variable and never the value", () => {
  for (const bad of [undefined, "", "43", "{}", JSON.stringify({ limit: 0, period: 60 }), JSON.stringify({ limit: 43, period: 30 }), JSON.stringify({ limit: 43, period: 60, extra: 1 }), JSON.stringify({ limit: 4.3, period: 60 })]) {
    const r = deployConfigFor("fermata", "staging", fermata(), SAMPLE_HOSTS, facts({ oauthLimit: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /POLYPHONY_FERMATA_OAUTH_LIMIT/);
    if (bad !== undefined && bad !== "") assert.ok(!r.reason.includes(bad), "never echoes the value");
    assert.notEqual(fermataOAuthLimitProblem(bad), null);
  }
});

test("given the sign-in limits but no OAuth limit, the OAuth binding still refuses: each binding reads its own variable", () => {
  const r = deployConfigFor("fermata", "staging", fermata(), SAMPLE_HOSTS, facts({ oauthLimit: undefined }));
  assert.equal(r.ok, false);
  assert.match(r.reason, /POLYPHONY_FERMATA_OAUTH_LIMIT/);
});

test("given readFermataOAuthLimit, a well-formed value reads as { limit, period } and the period is 10 or 60", () => {
  assert.deepEqual({ ...readFermataOAuthLimit(LIMIT).value }, { limit: 43, period: 10 });
  assert.equal(readFermataOAuthLimit(JSON.stringify({ limit: 43, period: 60 })).ok, true);
  assert.equal(fermataOAuthLimitProblem(LIMIT), null);
});

test("given the guard, it carries POLYPHONY_FERMATA_OAUTH_LIMIT to the fill only when set", () => {
  const env = { POLYPHONY_STAGING_HOST: "staging.polyphony.example", POLYPHONY_STAGING_ZONE: "polyphony.example", POLYPHONY_PRODUCTION_HOST: "polyphony.example", POLYPHONY_PRODUCTION_ZONE: "polyphony.example" };
  assert.equal(OAUTH_LIMIT_VAR, "POLYPHONY_FERMATA_OAUTH_LIMIT");
  const argv = ["deploy", "--env", "staging"];
  const dir = { workerDir: "/x/edge/workers/fermata" };
  const with_ = planWranglerCall(argv, { ...env, [OAUTH_LIMIT_VAR]: LIMIT }, dir);
  const without = planWranglerCall(argv, { ...env, [OAUTH_LIMIT_VAR]: "" }, dir);
  if (with_.ok) assert.equal(with_.oauthLimit, LIMIT);
  if (without.ok) assert.equal(without.oauthLimit, undefined);
});
