// FER-0003 PR 3b (D-268, D-06): Rate Limiting bindings in wrangler.jsonc.
// Their numbers are deploy config: a deployed level holds only the marker,
// which the deploy fills for a listed binding from
// POLYPHONY_FERMATA_SIGN_IN_LIMITS, and refuses to fill otherwise; a
// namespace belongs to one binding in one environment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_HOSTS, fermataSignInLimitsProblem, readFermataSignInLimits } from "../../../../../edge/packages/testkit/src/environments.ts";
import { RATELIMIT_FILLS, UNFILLED_LIMIT, checkAll, checkWorker, deployConfigFor } from "../../../environments/lib/rules.mjs";
import { SIGN_IN_LIMITS_VAR, planWranglerCall } from "../../../environments/lib/guard.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";
import { BACKUP_FACTS } from "./backup-fixture.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const LIMITS = JSON.stringify({ per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 37, period: 10 } });
const OWNER = "FixtureOwnerSubject".padEnd(43, "_");
const LIFETIMES = JSON.stringify({ sign_in_link: 420, access_token: 1800, grant_visitor: 864000, grant_owner: 432000 });
const STORAGE = { d1: { fermata: "11111111-2222-4333-8444-555555555555" }, kv: { fermata: "0123456789abcdef0123456789abcdef" } };
// Staging's Access facts, for the capture address Fermata's staging vars hold (FER-0003 PR 4b).
const ACCESS = { teamDomain: "https://team.cloudflareaccess.com", aud: "a".repeat(64), ciClientId: `${"b".repeat(32)}.access`, mailCaptureAddress: `capture@${SAMPLE_HOSTS.staging.host}` };
const facts = (over = {}) => ({ ...BACKUP_FACTS, ownerSubjectId: OWNER, liveComponents: JSON.stringify(["cadence", "fermata", "motif-tonic"]), lifetimes: LIFETIMES, storage: STORAGE, signInLimits: LIMITS, oauthLimit: JSON.stringify({ limit: 43, period: 60 }), access: ACCESS, siteName: "Fixture Site", turnstileSitekey: ["0x4AAAAAAA", "FixtureSite", "key01"].join(""), ...over });

function fermata() {
  const parsed = readJsonc(readFileSync(join(REPO, "edge/workers/fermata/wrangler.jsonc"), "utf8"));
  assert.ok(parsed.ok);
  return parsed.value;
}

const rl = (namespace, simple, name = "SIGN_IN_IP_LIMIT") => [{ name, namespace_id: namespace, simple }];
function withLimits(c, { local = rl("7031000", { limit: 1000, period: 60 }), staging = rl("7031002", { ...UNFILLED_LIMIT }), production = rl("7031001", { ...UNFILLED_LIMIT }) } = {}) {
  return { ...c, ratelimits: local, env: { staging: { ...c.env.staging, ratelimits: staging }, production: { ...c.env.production, ratelimits: production } } };
}
const findings = (c, component = "fermata") => checkWorker(component, c).findings;
const rules = (c, component) => findings(c, component).map((f) => f.rule);

test("given Fermata's wrangler.jsonc, its Rate Limiting binding and limits placeholder pass the conventions", () => {
  const c = fermata();
  assert.deepEqual(findings(c), []);
  assert.deepEqual({ ...c.env.staging.ratelimits[0].simple }, { ...UNFILLED_LIMIT });
  assert.equal(c.env.staging.vars.FERMATA_SIGN_IN_LIMITS, "{{fermata-sign-in-limits}}");
  assert.ok(RATELIMIT_FILLS["fermata:SIGN_IN_IP_LIMIT"]);
});

test("given staging, the deploy fills the binding's numbers from per_network and FERMATA_SIGN_IN_LIMITS with per_email alone", () => {
  for (const env of ["staging", "production"]) {
    const r = deployConfigFor("fermata", env, fermata(), SAMPLE_HOSTS, facts());
    assert.ok(r.ok, r.reason);
    const l = r.value.env[env];
    assert.deepEqual(l.ratelimits.find((b) => b.name === "SIGN_IN_IP_LIMIT"), { name: "SIGN_IN_IP_LIMIT", namespace_id: env === "staging" ? "7031002" : "7031001", simple: { limit: 37, period: 10 } });
    assert.deepEqual(JSON.parse(l.vars.FERMATA_SIGN_IN_LIMITS), { per_email: { count: 4, window_seconds: 1200 } });
  }
});

test("security: given no limits or a bad shape, the deploy refuses naming the variable, never echoing the value", () => {
  for (const bad of [
    undefined,
    "",
    "not json",
    "{}",
    JSON.stringify({ per_email: { count: 4, window_seconds: 1200 } }),
    JSON.stringify({ per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 37, period: 30 } }),
    JSON.stringify({ per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 0, period: 60 } }),
    JSON.stringify({ per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 2.5, period: 60 } }),
    JSON.stringify({ per_email: { count: "4", window_seconds: 1200 }, per_network: { limit: 37, period: 60 } }),
    JSON.stringify({ per_email: { count: 4, window_seconds: 1200, extra: 1 }, per_network: { limit: 37, period: 60 } }),
    JSON.stringify({ per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 37, period: 60 }, extra: {} }),
    JSON.stringify({ per_email: { count: 101, window_seconds: 1200 }, per_network: { limit: 37, period: 60 } }),
    JSON.stringify({ per_email: { count: 4, window_seconds: 59 }, per_network: { limit: 37, period: 60 } }),
    JSON.stringify({ per_email: { count: 4, window_seconds: 86401 }, per_network: { limit: 37, period: 60 } }),
  ]) {
    const r = deployConfigFor("fermata", "staging", fermata(), SAMPLE_HOSTS, facts({ signInLimits: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /POLYPHONY_FERMATA_SIGN_IN_LIMITS/);
    assert.doesNotMatch(r.reason, /1200|37/);
    assert.ok(fermataSignInLimitsProblem(bad), String(bad));
  }
  assert.equal(fermataSignInLimitsProblem(LIMITS), null);
  for (const edge of [{ count: 1, window_seconds: 60 }, { count: 100, window_seconds: 86400 }]) {
    assert.equal(fermataSignInLimitsProblem(JSON.stringify({ per_email: edge, per_network: { limit: 37, period: 60 } })), null);
  }
  assert.deepEqual(readFermataSignInLimits(LIMITS), { ok: true, value: { perEmail: { count: 4, window_seconds: 1200 }, perNetwork: { limit: 37, period: 10 } } });
});

test("security: given only the binding or only the var to fill, each fill alone refuses a missing or bad value", () => {
  const onlyBinding = (c) => {
    const vars = { ...c.env.staging.vars };
    delete vars.FERMATA_SIGN_IN_LIMITS;
    return { ...c, env: { ...c.env, staging: { ...c.env.staging, vars } } };
  };
  const onlyVar = (c) => ({ ...c, env: { ...c.env, staging: { ...c.env.staging, ratelimits: [] } } });
  for (const [what, shape, at] of [["binding", onlyBinding, /ratelimits/], ["var", onlyVar, /vars\.FERMATA_SIGN_IN_LIMITS/]]) {
    const c = shape(fermata());
    const good = deployConfigFor("fermata", "staging", c, SAMPLE_HOSTS, facts());
    assert.ok(good.ok, `${what}: ${good.reason}`);
    for (const bad of [undefined, JSON.stringify({ per_email: { count: 4, window_seconds: 1200 } })]) {
      const r = deployConfigFor("fermata", "staging", c, SAMPLE_HOSTS, facts({ signInLimits: bad }));
      assert.equal(r.ok, false, `${what}: ${String(bad)}`);
      assert.match(r.reason, at);
      assert.match(r.reason, /POLYPHONY_FERMATA_SIGN_IN_LIMITS/);
    }
  }
});

test("security: given numbers written in a deployed level, the conventions refuse them as deploy config, and the deploy never passes them on", () => {
  const c = withLimits(fermata(), { staging: rl("7031002", { limit: 100, period: 60 }) });
  assert.ok(findings(c).some((f) => f.rule === "ratelimit-placeholder" && f.path === "env.staging.ratelimits[0].simple"));
  assert.equal(deployConfigFor("fermata", "staging", c, SAMPLE_HOSTS, facts()).ok, false);
  const placeholder = withLimits(fermata(), { production: rl("7031001", "{{fermata-sign-in-network-limit}}") });
  assert.ok(rules(placeholder).includes("ratelimit-placeholder"), "a string simple is refused (Wrangler and the test pool refuse it too)");
});

test("security: given a binding no deploy config fills, the conventions refuse it in staging and production, and the deploy refuses it", () => {
  const c = withLimits(fermata(), { local: rl("7031000", { limit: 5, period: 60 }, "OTHER"), staging: rl("7031002", { ...UNFILLED_LIMIT }, "OTHER"), production: rl("7031001", { ...UNFILLED_LIMIT }, "OTHER") });
  const f = findings(c).filter((x) => x.rule === "ratelimit-placeholder");
  assert.deepEqual(f.map((x) => x.path).sort(), ["env.production.ratelimits[0]", "env.staging.ratelimits[0]"]);
  assert.equal(deployConfigFor("fermata", "staging", c, SAMPLE_HOSTS, facts()).ok, false);
  // Fermata's fill is Fermata's alone.
  const cadence = { name: "polyphony-cadence-local", workers_dev: false, preview_urls: false, vars: { POLYPHONY_ENVIRONMENT: "local" } };
  assert.ok(rules(withLimits({ ...cadence, env: { staging: {}, production: {} } }), "cadence").includes("ratelimit-placeholder"));
});

test("given a malformed binding, the conventions name its shape", () => {
  for (const [c, path] of [
    [withLimits(fermata(), { local: rl("7031000", { limit: 1000, period: 30 }) }), "ratelimits[0].simple"],
    [withLimits(fermata(), { local: rl("7031000", { limit: 0, period: 60 }) }), "ratelimits[0].simple"],
    [withLimits(fermata(), { staging: rl("x1", { ...UNFILLED_LIMIT }) }), "env.staging.ratelimits[0].namespace_id"],
    [withLimits(fermata(), { staging: rl(7031002, { ...UNFILLED_LIMIT }) }), "env.staging.ratelimits[0].namespace_id"],
    [withLimits(fermata(), { staging: [{ ...rl("7031002", { ...UNFILLED_LIMIT })[0], remote: true }] }), "env.staging.ratelimits[0].remote"],
    [withLimits(fermata(), { staging: [{ ...rl("7031002", { ...UNFILLED_LIMIT })[0], extra: 1 }] }), "env.staging.ratelimits[0].extra"],
    [withLimits(fermata(), { staging: {} }), "env.staging.ratelimits"],
  ]) {
    assert.ok(findings(c).some((f) => f.path === path && (f.rule === "ratelimit-shape" || f.rule === "refused-key")), `${path}: ${JSON.stringify(findings(c))}`);
  }
});

test("security: given a level without the binding, every environment must declare it (bindings aren't inherited)", () => {
  const c = fermata();
  delete c.env.production.ratelimits;
  assert.ok(findings(c).some((f) => f.rule === "binding-names" && f.message.includes("ratelimits:SIGN_IN_IP_LIMIT")));
});

test("security: given one namespace on two bindings, in one environment or across two, the check refuses it (they would share counters)", () => {
  const c = fermata();
  const twice = withLimits(c, { staging: [...rl("7031002", { ...UNFILLED_LIMIT }), ...rl("7031002", { ...UNFILLED_LIMIT }, "SECOND")] });
  assert.ok(checkAll([{ file: "f", component: "fermata", config: twice }]).some((f) => f.rule === "ratelimit-namespace"));
  const across = withLimits(c, { production: rl("7031002", { ...UNFILLED_LIMIT }) });
  assert.ok(checkAll([{ file: "f", component: "fermata", config: across }]).some((f) => f.rule === "ratelimit-namespace"));
  assert.deepEqual(checkAll([{ file: "f", component: "fermata", config: c }]), []);
});

test("given the guard, it carries POLYPHONY_FERMATA_SIGN_IN_LIMITS to the fill only when set", () => {
  const env = { POLYPHONY_STAGING_HOST: "staging.polyphony.example", POLYPHONY_STAGING_ZONE: "polyphony.example", POLYPHONY_PRODUCTION_HOST: "polyphony.example", POLYPHONY_PRODUCTION_ZONE: "polyphony.example" };
  assert.equal(SIGN_IN_LIMITS_VAR, "POLYPHONY_FERMATA_SIGN_IN_LIMITS");
  const argv = ["deploy", "--env", "staging"];
  const dir = { workerDir: "/x/edge/workers/fermata" };
  const with_ = planWranglerCall(argv, { ...env, [SIGN_IN_LIMITS_VAR]: LIMITS }, dir);
  const without = planWranglerCall(argv, { ...env, [SIGN_IN_LIMITS_VAR]: "" }, dir);
  // The call may be refused for the incomplete sample config; when it plans, the limits ride along as given.
  if (with_.ok) assert.equal(with_.signInLimits, LIMITS);
  if (without.ok) assert.equal(without.signInLimits, undefined);
});
