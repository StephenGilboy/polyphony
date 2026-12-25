// OVT-0009 PR 4: the deploy can deliver what Overture's privacy notice and
// terms read. {{live-components}} is filled with the environment's deploy
// list minus the never-public Workers; {{content-licence}} and
// {{licence-holder}} from the identity config (D-119); Overture's staging and
// production levels route /privacy, /terms and their twins (D-143, D-260).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ROUTE_TABLE, SAMPLE_HOSTS } from "../../../../../edge/packages/testkit/src/environments.ts";
import { LIVE_COMPONENTS_VAR, VAR_PLACEHOLDERS, checkWorker, deployConfigFor, liveComponentsProblem } from "../../../environments/lib/rules.mjs";
import { planWranglerCall } from "../../../environments/lib/guard.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";
import { liveComponentsFor } from "../../../deploy/lib/workers.mjs";
import { CALLABLE_CODES } from "../../../../../edge/workers/overture/src/domain/chat/models.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const LIFETIMES = JSON.stringify({ sign_in_link: 900, access_token: 3600, grant_visitor: 2592000, grant_owner: 604800 });
const LIVE = JSON.stringify(["cadence", "fermata", "motif-echo"]);
const ACCESS = { teamDomain: "https://team.cloudflareaccess.com", aud: "a".repeat(64), ciClientId: `${"b".repeat(32)}.access`, mailCaptureAddress: `capture@${SAMPLE_HOSTS.staging.host}` };
// FU-480: Overture's site config, as POLYPHONY_OVERTURE_SITE carries it (fixture copy).
const SITE = { description: "A fixture site for the deploy's tests.", examples: ["What does Robin build?", "How do I reach Robin?"], jurisdiction: "Fixture County, Nowhere", contact: "https://contact.example.net/robin", links: [{ label: "Code", href: "https://code.example.net/robin" }], hsts: "on" };
// OVT-0007 PR 3: Overture's chat is wired, so its config and production's widget sitekey are deploy facts too.
const CHAT_CAPS = Object.fromEntries(CALLABLE_CODES.map((c, i) => [c, { requests: 201 + i, tokens: 60001 + i }]));
const OVERTURE_CHAT = JSON.stringify({ session_seconds: 1802, limits: { message_chars: 2002, history_turns: 12, history_chars: 12002, tool_result_chars: 4002, tool_calls: 3, output_tokens: 1002 }, caps: CHAT_CAPS, per_network: { limit: 19, period: 60 }, per_session: { limit: 9, period: 60 } });
const OVERTURE_SITEKEY = ["0x4AAAAAAA", "FixtureChat", "key02"].join("");
// OVT-0011 PR 4: Overture keeps the home Page's last good answer in its own KV namespace.
const STORAGE = { d1: {}, kv: { overture: "00112233445566778899aabbccddeeff" } };
// OVT-0011 PR 5: the site's three numbers.
const COUNTS = () => ({ ok: true, counts: { "pull-requests": 1234, "rust-tests": 56, decisions: 7 } });
const facts = (over = {}) => ({ access: ACCESS, storage: STORAGE, lifetimes: LIFETIMES, liveComponents: LIVE, contentLicence: "CC BY-NC-SA 4.0", licenceHolder: "Robin Fixture", siteName: "Fixture Site", ownerDisplayName: "Robin Fixture", overtureSite: JSON.stringify(SITE), overtureChat: OVERTURE_CHAT, repoCounts: COUNTS, overtureTurnstileSitekey: OVERTURE_SITEKEY, ...over });
const overture = () => {
  const parsed = readJsonc(readFileSync(join(REPO, "edge/workers/overture/wrangler.jsonc"), "utf8"));
  assert.ok(parsed.ok);
  return parsed.value;
};

test("given the placeholders, each is filled only in staging and production, and Overture's committed config passes the check", () => {
  for (const p of ["{{live-components}}", "{{content-licence}}", "{{licence-holder}}"]) assert.deepEqual(VAR_PLACEHOLDERS[p], ["staging", "production"], p);
  assert.deepEqual(checkWorker("overture", overture()).findings, []);
});

test("given the route table, Overture routes /privacy, /terms and their twins as exact paths, in both deployed environments", () => {
  for (const path of ["/privacy", "/privacy.md", "/terms", "/terms.md"]) assert.ok(ROUTE_TABLE.overture.some((r) => r.path === path && r.match === "exact"), path);
  for (const env of ["staging", "production"]) {
    const patterns = overture().env[env].routes.map((r) => r.pattern);
    for (const path of ["/privacy", "/privacy.md", "/terms", "/terms.md"]) assert.ok(patterns.includes(`{{host}}${path}`), `${env} ${path}`);
  }
});

test("given the deploy's facts, staging's and production's Overture get the live components, Fermata's lifetimes and the licence as vars", () => {
  for (const env of ["staging", "production"]) {
    const r = deployConfigFor("overture", env, overture(), SAMPLE_HOSTS, facts());
    assert.ok(r.ok, r.reason);
    const vars = r.value.env[env].vars;
    assert.equal(vars.LIVE_COMPONENTS, LIVE);
    assert.equal(vars.FERMATA_LIFETIMES, LIFETIMES);
    assert.equal(vars.CONTENT_LICENCE, "CC BY-NC-SA 4.0");
    assert.equal(vars.LICENCE_HOLDER, "Robin Fixture");
  }
});

test("security: given a live list that is missing, empty, repeats a name, isn't names or names a never-public Worker, the deploy refuses naming the variable, never the value", () => {
  for (const bad of [undefined, "", "nope", "{}", "[]", JSON.stringify(["fermata", "fermata"]), JSON.stringify(["Fermata"]), JSON.stringify(["mail-capture", "fermata"]), JSON.stringify([7])]) {
    const r = deployConfigFor("overture", "staging", overture(), SAMPLE_HOSTS, facts({ liveComponents: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, new RegExp(LIVE_COMPONENTS_VAR));
    assert.ok(!r.reason.includes("Fermata\"") && !r.reason.includes("mail-capture\""), r.reason);
  }
  assert.equal(liveComponentsProblem(LIVE), null);
});

test("given no content licence or holder in the deploy config, the deploy refuses naming the identity variable", () => {
  for (const [over, name] of [[{ contentLicence: undefined }, "POLYPHONY_CONTENT_LICENCE"], [{ licenceHolder: " " }, "POLYPHONY_LICENCE_HOLDER"]]) {
    const r = deployConfigFor("overture", "production", overture(), SAMPLE_HOSTS, facts(over));
    assert.equal(r.ok, false);
    assert.match(r.reason, new RegExp(name));
  }
});

test("given the environment's deploy list, the live list drops only the never-public Workers, whatever the run changed", () => {
  assert.deepEqual(liveComponentsFor(["cadence", "fermata", "mail-capture", "motif-echo"]), ["cadence", "fermata", "motif-echo"]);
  assert.deepEqual(liveComponentsFor(["cadence"]), ["cadence"]);
});

test("given the guard, it carries the live list from its environment and the licence from the identity config", () => {
  const env = {
    POLYPHONY_STAGING_HOST: "staging.example.net",
    POLYPHONY_STAGING_ZONE: "example.net",
    POLYPHONY_PRODUCTION_HOST: "example.net",
    POLYPHONY_PRODUCTION_ZONE: "example.net",
    POLYPHONY_OWNER_DISPLAY_NAME: "Robin Fixture",
    POLYPHONY_SITE_NAME: "Fixture Site",
    POLYPHONY_OWNER_EMAIL: "owner@example.net",
    POLYPHONY_OWNER_SUBJECT_ID: "A".repeat(43),
    POLYPHONY_ACCESS_OWNER_IDENTITY: "owner@example.net",
    POLYPHONY_LICENCE_HOLDER: "Robin Fixture",
    POLYPHONY_CONTENT_LICENCE: "CC BY-NC-SA 4.0",
    POLYPHONY_LICENCE_REQUEST_POINTER: "https://example.net/licence",
  };
  const dir = { workerDir: join(REPO, "edge/workers/overture") };
  const argv = ["deploy", "--env", "production"];
  const given = planWranglerCall(argv, { ...env, [LIVE_COMPONENTS_VAR]: LIVE }, dir);
  assert.ok(given.ok, given.reason);
  assert.equal(given.liveComponents, LIVE);
  assert.equal(given.contentLicence, "CC BY-NC-SA 4.0");
  assert.equal(given.licenceHolder, "Robin Fixture");
  const none = planWranglerCall(argv, env, dir);
  assert.ok(none.ok, none.reason);
  assert.equal(none.liveComponents, undefined);
  assert.equal(LIVE_COMPONENTS_VAR, "POLYPHONY_LIVE_COMPONENTS");
});

// FU-480: Overture's site config reaches staging and production through the
// deploy config, so Overture stops answering 503 there.
test("given the deploy's facts, staging's and production's Overture get the whole site config as vars, and Overture accepts it", async () => {
  const { parseSiteConfig } = await import("../../../../../edge/workers/overture/src/domain/config.ts");
  for (const env of ["staging", "production"]) {
    const r = deployConfigFor("overture", env, overture(), SAMPLE_HOSTS, facts());
    assert.ok(r.ok, r.reason);
    const vars = r.value.env[env].vars;
    assert.equal(vars.SITE_NAME, "Fixture Site");
    assert.equal(vars.OWNER_DISPLAY_NAME, "Robin Fixture");
    assert.equal(vars.SITE_DESCRIPTION, SITE.description);
    assert.deepEqual(JSON.parse(vars.AGENT_EXAMPLES), SITE.examples);
    assert.deepEqual(JSON.parse(vars.SITE_LINKS), SITE.links);
    assert.equal(vars.HSTS, "on");
    assert.equal(vars.OWNER_JURISDICTION, SITE.jurisdiction);
    assert.equal(vars.CONTACT_HREF, SITE.contact);
    assert.ok(!Object.values(vars).some((v) => typeof v === "string" && v.includes("{{")), env);
    const parsed = parseSiteConfig(vars);
    assert.ok(parsed.ok, `${env}: ${parsed.ok ? "" : parsed.keys.join(", ")}`);
  }
});

// FU-753: the Owner's "Built here" section rides in the same variable.
test("given a showcase in the site config, staging's and production's Overture get it as one JSON var, and Overture reads it back", async () => {
  const { parseSiteConfig } = await import("../../../../../edge/workers/overture/src/domain/config.ts");
  const showcase = { heading: "Built here", text: "Robin built this.", facts: [{ value: "7", label: "days" }], links: [{ label: "Source", href: "https://code.example.net/robin" }] };
  for (const env of ["staging", "production"]) {
    const r = deployConfigFor("overture", env, overture(), SAMPLE_HOSTS, facts({ overtureSite: JSON.stringify({ ...SITE, showcase }) }));
    assert.ok(r.ok, r.reason);
    const vars = r.value.env[env].vars;
    assert.deepEqual(JSON.parse(vars.SHOWCASE), showcase);
    const parsed = parseSiteConfig(vars);
    assert.ok(parsed.ok && parsed.config.showcase !== null, env);
  }
});

test("security: given a showcase Overture refuses, the deploy refuses naming the member, never the value", () => {
  for (const showcase of [[], "secret-value", { heading: "secret-value" }, { heading: "x", text: "x", links: [{ label: "x" }] }]) {
    const r = deployConfigFor("overture", "production", overture(), SAMPLE_HOSTS, facts({ overtureSite: JSON.stringify({ ...SITE, showcase }) }));
    assert.equal(r.ok, false, JSON.stringify(showcase));
    assert.match(r.reason, /showcase/);
    assert.doesNotMatch(r.reason, /secret-value/);
  }
});

test("given the optional members left out, links default to none and HSTS to on", () => {
  const { links, hsts, ...rest } = SITE;
  const r = deployConfigFor("overture", "production", overture(), SAMPLE_HOSTS, facts({ overtureSite: JSON.stringify(rest) }));
  assert.ok(r.ok, r.reason);
  assert.equal(r.value.env.production.vars.SITE_LINKS, "[]");
  assert.equal(r.value.env.production.vars.HSTS, "on");
  assert.equal(r.value.env.production.vars.SHOWCASE, "");
});

test("security: given a missing or bad site config, the deploy refuses naming the variable and the member, never the value", () => {
  const cases = [
    [undefined, /POLYPHONY_OVERTURE_SITE is not set/],
    ["not json", /must be a JSON object/],
    [JSON.stringify({ ...SITE, colour: "secret-value" }), /doesn't read: colour/],
    [JSON.stringify({ ...SITE, description: undefined }), /missing: description/],
    [JSON.stringify({ ...SITE, contact: "mailto:secret-value@example.net" }), /refuses contact/],
    [JSON.stringify({ ...SITE, contact: "http://secret-value.example.net" }), /refuses contact/],
    [JSON.stringify({ ...SITE, jurisdiction: "secret-value@example.net" }), /refuses jurisdiction/],
    [JSON.stringify({ ...SITE, examples: [] }), /refuses examples/],
    [JSON.stringify({ ...SITE, hsts: "secret-value" }), /refuses hsts/],
    [JSON.stringify({ ...SITE, links: [{ label: "x" }] }), /refuses links/],
    [JSON.stringify({ ...SITE, description: "x".repeat(281) }), /refuses description/],
  ];
  for (const [raw, re] of cases) {
    const r = deployConfigFor("overture", "staging", overture(), SAMPLE_HOSTS, facts({ overtureSite: raw }));
    assert.equal(r.ok, false, String(raw));
    assert.match(r.reason, re);
    assert.ok(!r.reason.includes("secret-value"), r.reason);
  }
});

test("given no Owner display name in the deploy config, the deploy refuses naming the identity variable", () => {
  const r = deployConfigFor("overture", "production", overture(), SAMPLE_HOSTS, facts({ ownerDisplayName: undefined }));
  assert.equal(r.ok, false);
  assert.match(r.reason, /POLYPHONY_OWNER_DISPLAY_NAME/);
});

test("given deploy.yml and the repo settings, staging and production pass and list the site config (and production-plan, for its dry run: D-373)", () => {
  const yml = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
  assert.equal(yml.split("POLYPHONY_OVERTURE_SITE: ${{ vars.POLYPHONY_OVERTURE_SITE }}").length - 1, 3);
  const settings = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  for (const env of ["staging", "production"]) assert.ok(settings.environments[env].variables.includes("POLYPHONY_OVERTURE_SITE"), env);
});
