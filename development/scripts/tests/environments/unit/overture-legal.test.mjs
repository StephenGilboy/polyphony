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

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const LIFETIMES = JSON.stringify({ sign_in_link: 900, access_token: 3600, grant_visitor: 2592000, grant_owner: 604800 });
const LIVE = JSON.stringify(["cadence", "fermata", "motif-echo"]);
const ACCESS = { teamDomain: "https://team.cloudflareaccess.com", aud: "a".repeat(64), ciClientId: `${"b".repeat(32)}.access`, mailCaptureAddress: `capture@${SAMPLE_HOSTS.staging.host}` };
const facts = (over = {}) => ({ access: ACCESS, lifetimes: LIFETIMES, liveComponents: LIVE, contentLicence: "CC BY-NC-SA 4.0", licenceHolder: "Robin Fixture", ...over });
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
