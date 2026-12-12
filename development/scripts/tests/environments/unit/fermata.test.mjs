// FER-0004 (D-104, D-255, FU-360, FU-401, FU-450): what the deploy fills in a
// Worker's config, and what it refuses: the OAuth issuer, the Owner's
// SubjectId and Fermata's lifetimes in vars, and each component's own D1 and
// KV ids from the environment's storage outputs, never another's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SAMPLE_HOSTS, oauthIssuerUrl } from "../../../../../edge/packages/testkit/src/environments.ts";
import { OBSERVABILITY, checkWorker, deployConfigFor, lifetimesProblem } from "../../../environments/lib/rules.mjs";
import { planWranglerCall } from "../../../environments/lib/guard.mjs";

const OWNER = "FixtureOwnerSubject".padEnd(43, "_");
const LIFETIMES = JSON.stringify({ sign_in_link: 420, access_token: 1800, grant_visitor: 864000, grant_owner: 432000 });
const D1 = "11111111-2222-4333-8444-555555555555";
const KV = "0123456789abcdef0123456789abcdef";
const STORAGE = { d1: { fermata: D1, other: "99999999-2222-4333-8444-555555555555" }, kv: { fermata: KV } };
const routes = [
  { pattern: "{{host}}/oauth*", zone_name: "{{zone}}" },
  { pattern: "{{host}}/.well-known/oauth-authorization-server*", zone_name: "{{zone}}" },
  { pattern: "{{host}}/.well-known/openid-configuration*", zone_name: "{{zone}}" },
];

function level(env, over = {}) {
  return {
    name: `polyphony-fermata-${env}`,
    workers_dev: false,
    preview_urls: false,
    observability: OBSERVABILITY,
    routes,
    vars: { POLYPHONY_ENVIRONMENT: env, FERMATA_ISSUER: "{{oauth-issuer}}", FERMATA_RESOURCE: "{{mcp-url}}", OWNER_SUBJECT_ID: "{{owner-subject-id}}", FERMATA_LIFETIMES: "{{fermata-lifetimes}}" },
    d1_databases: [{ binding: "DB", database_name: `polyphony-fermata-${env}`, database_id: `{{fermata-d1-id-${env}}}`, migrations_dir: "migrations" }],
    kv_namespaces: [{ binding: "OAUTH_KV", id: `{{fermata-kv-id-${env}}}` }],
    ...over,
  };
}

function config(over = {}) {
  return {
    name: "polyphony-fermata-local",
    main: "src/index.ts",
    compatibility_date: "2026-12-01",
    compatibility_flags: ["global_fetch_strictly_public"],
    workers_dev: false,
    preview_urls: false,
    vars: { POLYPHONY_ENVIRONMENT: "local" },
    d1_databases: [{ binding: "DB", database_name: "polyphony-fermata-local", database_id: "00000000-0000-4000-8000-00000fe40002", migrations_dir: "migrations" }],
    kv_namespaces: [{ binding: "OAUTH_KV", id: "00000000000040008000000fe4000004" }],
    env: { staging: level("staging"), production: level("production") },
    ...over,
  };
}

const facts = (over = {}) => ({ ownerSubjectId: OWNER, lifetimes: LIFETIMES, storage: STORAGE, ...over });

test("given Fermata's config, the conventions accept its placeholders", () => {
  assert.deepEqual(checkWorker("fermata", config()).findings, []);
});

test("given staging, the deploy fills the issuer from the hosts, the Owner SubjectId, the lifetimes and Fermata's own ids", () => {
  const r = deployConfigFor("fermata", "staging", config(), SAMPLE_HOSTS, facts());
  assert.ok(r.ok, r.reason);
  const l = r.value.env.staging;
  const issuer = oauthIssuerUrl("staging", SAMPLE_HOSTS);
  assert.ok(issuer.ok);
  assert.equal(issuer.value, "https://staging.example.com/oauth");
  assert.deepEqual(l.vars, { POLYPHONY_ENVIRONMENT: "staging", FERMATA_ISSUER: issuer.value, FERMATA_RESOURCE: "https://staging.example.com/mcp", OWNER_SUBJECT_ID: OWNER, FERMATA_LIFETIMES: LIFETIMES });
  assert.equal(l.d1_databases[0].database_id, D1);
  assert.equal(l.kv_namespaces[0].id, KV);
  assert.doesNotMatch(JSON.stringify(r.value), /\{\{/);
});

test("security: given ids missing or malformed, or no Owner or lifetimes, the deploy refuses naming what is wrong, never a value", () => {
  const cases = [
    [facts({ storage: { d1: {}, kv: { fermata: KV } } }), /fermata-d1-id-staging/],
    [facts({ storage: { d1: { fermata: D1 }, kv: {} } }), /fermata-kv-id-staging/],
    [facts({ storage: { d1: { fermata: "not-an-id" }, kv: { fermata: KV } } }), /fermata-d1-id-staging/],
    [facts({ storage: { d1: { fermata: D1 }, kv: { fermata: "zz" } } }), /fermata-kv-id-staging/],
    [facts({ storage: undefined }), /storage/],
    [facts({ ownerSubjectId: undefined }), /owner-subject-id/],
    [facts({ ownerSubjectId: "short" }), /owner-subject-id/],
    [facts({ lifetimes: undefined }), /POLYPHONY_FERMATA_LIFETIMES/],
    [facts({ lifetimes: "{}" }), /POLYPHONY_FERMATA_LIFETIMES/],
  ];
  for (const [f, why] of cases) {
    const r = deployConfigFor("fermata", "staging", config(), SAMPLE_HOSTS, f);
    assert.equal(r.ok, false, JSON.stringify(f));
    assert.match(r.reason, why);
    assert.doesNotMatch(r.reason, /0123456789abcdef|FixtureOwner/);
  }
});

test("security: given a component naming another component's or environment's id placeholder, the conventions refuse it and the deploy never fills it", () => {
  for (const [db, kv] of [
    ["{{fugue-d1-id-staging}}", "{{fermata-kv-id-staging}}"],
    ["{{fermata-d1-id-production}}", "{{fermata-kv-id-staging}}"],
    ["{{fermata-d1-id-staging}}", "{{tonic-kv-id-staging}}"],
  ]) {
    const c = config({ env: { staging: level("staging", { d1_databases: [{ binding: "DB", database_name: "polyphony-fermata-staging", database_id: db, migrations_dir: "migrations" }], kv_namespaces: [{ binding: "OAUTH_KV", id: kv }] }), production: level("production") } });
    assert.ok(checkWorker("fermata", c).findings.some((f) => f.rule === "id-placeholder"), `${db} ${kv}`);
    assert.equal(deployConfigFor("fermata", "staging", c, SAMPLE_HOSTS, facts({ storage: { d1: { fermata: D1, fugue: D1 }, kv: { fermata: KV, tonic: KV } } })).ok, false);
  }
});

test("given Fermata's lifetimes, the shape check wants a JSON object with exactly the four lifetimes, and leaves their values to Counterpoint", () => {
  assert.equal(lifetimesProblem(LIFETIMES), null);
  for (const bad of [undefined, "", "x", "[]", "{}", JSON.stringify({ ...JSON.parse(LIFETIMES), extra: 1 }), JSON.stringify({ ...JSON.parse(LIFETIMES), access_token: "1800" })]) {
    assert.ok(lifetimesProblem(bad), String(bad));
  }
  // A value out of D-240's bounds still has the right shape; Fermata's startup judges it.
  assert.equal(lifetimesProblem(JSON.stringify({ ...JSON.parse(LIFETIMES), access_token: 999999 })), null);
});

test("given the guard, d1 migrations apply and d1 execute reach remote D1, and nothing else may", () => {
  const env = { POLYPHONY_STAGING_HOST: "staging.polyphony.example", POLYPHONY_STAGING_ZONE: "polyphony.example", POLYPHONY_PRODUCTION_HOST: "polyphony.example", POLYPHONY_PRODUCTION_ZONE: "polyphony.example" };
  const dir = { workerDir: "/x/edge/workers/fermata" };
  for (const argv of [
    ["d1", "migrations", "apply", "DB", "--remote", "--env", "staging"],
    ["d1", "execute", "DB", "--remote", "--json", "--command", "SELECT 1", "--env", "staging"],
  ]) {
    const r = planWranglerCall(argv, env, dir);
    // Refused, if at all, only for the incomplete deploy config, never for the command or its flags.
    assert.ok(r.ok || !/not allowed|needs a value|remote database/.test(r.reason), r.reason);
  }
  for (const argv of [
    ["d1", "execute", "DB", "--remote", "--file", "x.sql", "--env", "staging", "--config", "other.jsonc"],
    ["d1", "delete", "DB", "--env", "staging"],
    ["d1", "execute", "DB", "--remote", "--command", "--env", "staging"],
  ]) {
    assert.equal(planWranglerCall(argv, env, dir).ok, false, argv.join(" "));
  }
});

test("given a Motif, its id placeholders go by its storage key, without motif-", () => {
  const motif = (env) => ({ name: `polyphony-motif-tonic-${env}`, workers_dev: false, preview_urls: false, observability: OBSERVABILITY, vars: { POLYPHONY_ENVIRONMENT: env }, kv_namespaces: [{ binding: "PROFILE", id: `{{tonic-kv-id-${env}}}` }] });
  const c = { name: "polyphony-motif-tonic-local", main: "src/index.ts", workers_dev: false, preview_urls: false, vars: { POLYPHONY_ENVIRONMENT: "local" }, kv_namespaces: [{ binding: "PROFILE", id: "00000000000040008000000000070002" }], env: { staging: motif("staging"), production: motif("production") } };
  assert.deepEqual(checkWorker("motif-tonic", c).findings.filter((f) => f.rule === "id-placeholder"), []);
  const r = deployConfigFor("motif-tonic", "staging", c, SAMPLE_HOSTS, facts({ storage: { d1: {}, kv: { tonic: KV } } }));
  assert.ok(r.ok, r.reason);
  assert.equal(r.value.env.staging.kv_namespaces[0].id, KV);
});

// FER-0003 PR 3c (D-267): staging carries Cloudflare's public Turnstile test
// pair as plain vars; production never holds a test key, under any name.
const TEST_SITEKEY = "1x00000000000000000000AA";
const TEST_SECRET = ["1x", "0".repeat(31), "AA"].join("");
const withVars = (env, vars) => level(env, { vars: { ...level(env).vars, ...vars } });
const turnstileFindings = (c) => checkWorker("fermata", c).findings.filter((f) => f.rule === "turnstile-test-key");

test("given staging's vars holding Turnstile's test pair, the conventions accept them and the deploy passes them on unchanged", () => {
  const c = config({ env: { staging: withVars("staging", { TURNSTILE_SITEKEY: TEST_SITEKEY, TURNSTILE_SECRET: TEST_SECRET }), production: level("production") } });
  assert.deepEqual(checkWorker("fermata", c).findings, []);
  const r = deployConfigFor("fermata", "staging", c, SAMPLE_HOSTS, facts());
  assert.ok(r.ok, r.reason);
  assert.equal(r.value.env.staging.vars.TURNSTILE_SITEKEY, TEST_SITEKEY);
  assert.equal(r.value.env.staging.vars.TURNSTILE_SECRET, TEST_SECRET);
});

// The guard runs these conventions over the whole tree before every wrangler
// call (wrangler.mjs), so a finding here is the production deploy's pre-flight.
test("security: given any Turnstile test key in a production var, whatever its name, the conventions refuse it without echoing it", () => {
  // Every key on Cloudflare's testing page: five sitekeys and three secrets.
  const secret = (n) => [`${n}x`, "0".repeat(31), "AA"].join("");
  for (const key of [TEST_SITEKEY, "2x00000000000000000000AB", "1x00000000000000000000BB", "2x00000000000000000000BB", "3x00000000000000000000FF", TEST_SECRET, secret(2), secret(3)]) {
    for (const name of ["TURNSTILE_SITEKEY", "TURNSTILE_SECRET", "SOMETHING_ELSE"]) {
      const c = config({ env: { staging: level("staging"), production: withVars("production", { [name]: key }) } });
      const found = turnstileFindings(c);
      assert.equal(found.length, 1, `${name}=${key}`);
      assert.equal(found[0].path, `env.production.vars.${name}`);
      assert.ok(!found[0].message.includes(key), "the finding never echoes the key");
    }
  }
});

test("security: given a test key inside a JSON object held by a production var, the conventions still find it", () => {
  const c = config({ env: { staging: level("staging"), production: withVars("production", { TURNSTILE: { keys: [TEST_SITEKEY] } }) } });
  assert.deepEqual(turnstileFindings(c).map((f) => f.path), ["env.production.vars.TURNSTILE"]);
});

test("given a production var that only looks close to a test key, or a test key at the top level or on staging, the Turnstile rule says nothing", () => {
  // Near misses at both ends of each pattern: one character short or long, trailing or leading text, another prefix digit, lower case.
  for (const v of ["0x4AAAAAAABkMYinukE8nzY", "1x00000000000000000000A", "1x00000000000000000000AAx", "x1x00000000000000000000AA", "1x000000000000000000000000000000AA", ["1x", "0".repeat(31), "AAx"].join(""), "4x00000000000000000000AA", ["4x", "0".repeat(31), "AA"].join(""), "1x00000000000000000000aa"]) {
    assert.deepEqual(turnstileFindings(config({ env: { staging: level("staging"), production: withVars("production", { TURNSTILE_SITEKEY: v }) } })), [], v);
  }
  const local = config({ vars: { POLYPHONY_ENVIRONMENT: "local", TURNSTILE_SITEKEY: TEST_SITEKEY }, env: { staging: withVars("staging", { TURNSTILE_SECRET: TEST_SECRET }), production: level("production") } });
  assert.deepEqual(turnstileFindings(local), []);
});

// FER-0003 PR 4b (D-269, D-46): the Sign-in mail's binding and sender, and
// staging's capture address for the allowlist.
const CAPTURE = `capture@${SAMPLE_HOSTS.staging.host}`;
const ACCESS = { teamDomain: "team.cloudflareaccess.com", aud: "a".repeat(64), ciClientId: `${"b".repeat(32)}.access`, mailCaptureAddress: CAPTURE };
const mailing = (over = {}) =>
  config({
    send_email: [{ name: "SIGN_IN_MAIL", allowed_sender_addresses: ["sign-in@fermata.test"] }],
    env: {
      staging: level("staging", {
        vars: { ...level("staging").vars, SIGN_IN_SENDER: "{{sign-in-sender}}", MAIL_CAPTURE_ADDRESS: "{{mail-capture-address}}" },
        send_email: [{ name: "SIGN_IN_MAIL", allowed_sender_addresses: ["{{sign-in-sender}}"] }],
      }),
      production: level("production", {
        vars: { ...level("production").vars, SIGN_IN_SENDER: "{{sign-in-sender}}" },
        send_email: [{ name: "SIGN_IN_MAIL", allowed_sender_addresses: ["{{sign-in-sender}}"] }],
      }),
    },
    ...over,
  });

test("given staging's mail binding and sender, the deploy fills both with sign-in@ on staging's host, and the capture address from staging's state", () => {
  assert.deepEqual(checkWorker("fermata", mailing()).findings, []);
  const r = deployConfigFor("fermata", "staging", mailing(), SAMPLE_HOSTS, facts({ access: ACCESS }));
  assert.ok(r.ok, r.reason);
  const sender = `sign-in@${SAMPLE_HOSTS.staging.host}`;
  assert.equal(r.value.env.staging.vars.SIGN_IN_SENDER, sender);
  assert.deepEqual(r.value.env.staging.send_email, [{ name: "SIGN_IN_MAIL", allowed_sender_addresses: [sender] }]);
  assert.equal(r.value.env.staging.vars.MAIL_CAPTURE_ADDRESS, CAPTURE);
});

test("security: given a staging deploy without its capture fact, or one on another host, the deploy refuses rather than allowing anything else", () => {
  assert.equal(deployConfigFor("fermata", "staging", mailing(), SAMPLE_HOSTS, facts({ access: { ...ACCESS, mailCaptureAddress: undefined } })).ok, false);
  assert.equal(deployConfigFor("fermata", "staging", mailing(), SAMPLE_HOSTS, facts({ access: { ...ACCESS, mailCaptureAddress: "capture@elsewhere.example.com" } })).ok, false);
});

test("security: given a mail binding that could send from more or from a written address, or a capture address outside staging, the conventions refuse it", () => {
  const rules = (c) => checkWorker("fermata", c).findings.map((f) => `${f.rule} ${f.path}`);
  const staging = (send_email) => mailing({ env: { staging: level("staging", { send_email }), production: mailing().env.production } });
  assert.deepEqual(rules(staging([{ name: "SIGN_IN_MAIL", allowed_sender_addresses: ["someone@staging.example.com"] }])), ["send-email-sender env.staging.send_email[0].allowed_sender_addresses[0]"]);
  assert.deepEqual(rules(staging([{ name: "SIGN_IN_MAIL" }])), ["send-email-shape env.staging.send_email[0].allowed_sender_addresses"]);
  assert.deepEqual(rules(staging([{ name: "SIGN_IN_MAIL", allowed_sender_addresses: ["{{sign-in-sender}}", "{{sign-in-sender}}"] }])), ["send-email-shape env.staging.send_email[0].allowed_sender_addresses"]);
  assert.deepEqual(rules(staging([{ name: "SIGN_IN_MAIL", allowed_sender_addresses: ["{{sign-in-sender}}"], destination_address: "x@example.com" }])), ["send-email-shape env.staging.send_email[0].destination_address"]);
  assert.deepEqual(rules(mailing({ send_email: [{ name: "SIGN_IN_MAIL", allowed_sender_addresses: ["sign-in@example.com"] }] })), ["send-email-sender send_email[0].allowed_sender_addresses[0]"]);
  // A capture address is staging's alone.
  const prodCapture = mailing();
  prodCapture.env.production.vars.MAIL_CAPTURE_ADDRESS = "{{mail-capture-address}}";
  assert.ok(rules(prodCapture).includes("var-placeholder env.production.vars.MAIL_CAPTURE_ADDRESS"));
  // Production's sender is sign-in@ on production's host.
  const r = deployConfigFor("fermata", "production", mailing(), SAMPLE_HOSTS, facts());
  assert.ok(r.ok, r.reason);
  assert.deepEqual(r.value.env.production.send_email, [{ name: "SIGN_IN_MAIL", allowed_sender_addresses: [`sign-in@${SAMPLE_HOSTS.production.host}`] }]);
});

// FER-0003 PR 6 (D-318, FU-491): the pages' privacy link on staging.
test("given staging's PRIVACY_HREF placeholder, the deploy fills it with /privacy on staging's host", () => {
  const c = mailing();
  c.env.staging.vars.PRIVACY_HREF = "{{privacy-href}}";
  assert.deepEqual(checkWorker("fermata", c).findings, []);
  const r = deployConfigFor("fermata", "staging", c, SAMPLE_HOSTS, facts({ access: ACCESS }));
  assert.ok(r.ok, r.reason);
  assert.equal(r.value.env.staging.vars.PRIVACY_HREF, `https://${SAMPLE_HOSTS.staging.host}/privacy`);
});

test("given the privacy-href placeholder in production, the conventions refuse it: production's link comes with Overture's site config (FU-480)", () => {
  const c = mailing();
  c.env.production.vars.PRIVACY_HREF = "{{privacy-href}}";
  assert.ok(checkWorker("fermata", c).findings.some((f) => f.rule === "var-placeholder" && f.path === "env.production.vars.PRIVACY_HREF"));
});
