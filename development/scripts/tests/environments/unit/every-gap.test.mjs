// PLAT-0021 PR 2: deployConfigGaps names every gap in a Worker in one go
// (acceptance line 2's second half); deployConfigFor keeps its result (the
// first gap as `reason`) so the guard and the Workers step refuse as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_HOSTS } from "../../../../../edge/packages/testkit/src/environments.ts";
import { deployConfigFor, deployConfigGaps } from "../../../environments/lib/rules.mjs";
import { readConfigs } from "../../../deploy/lib/workers.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const configs = readConfigs(REPO, ["overture", "fermata"]);

test("given Overture's production config with no site config and no site name, every unfilled var is named in one result", () => {
  const facts = { liveComponents: JSON.stringify(["overture"]) };
  const r = deployConfigGaps("overture", "production", configs.overture, SAMPLE_HOSTS, facts);
  assert.equal(r.ok, false);
  assert.ok(Array.isArray(r.reasons) && r.reasons.length >= 2, JSON.stringify(r.reasons));
  assert.deepEqual(deployConfigFor("overture", "production", configs.overture, SAMPLE_HOSTS, facts), { ok: false, reason: r.reasons[0] });
  assert.ok(r.reasons.some((x) => /POLYPHONY_SITE_NAME/.test(x)), "the site name gap");
  assert.ok(r.reasons.some((x) => /\{\{site-description\}\}/.test(x)), "a site var gap");
  assert.ok(r.reasons.some((x) => /\{\{owner-jurisdiction\}\}/.test(x)), "another site var gap");
});

test("given Fermata's production config missing a var's fact and its storage ids, both kinds of gap are named", () => {
  const r = deployConfigGaps("fermata", "production", configs.fermata, SAMPLE_HOSTS, {});
  assert.equal(r.ok, false);
  assert.ok(r.reasons.some((x) => /^vars\..*POLYPHONY_OWNER_SUBJECT_ID/.test(x)), JSON.stringify(r.reasons));
  assert.ok(r.reasons.some((x) => /d1_databases\[0\]\.database_id/.test(x)), JSON.stringify(r.reasons));
  assert.ok(r.reasons.some((x) => /ratelimits\[\d+\]\.simple/.test(x)), JSON.stringify(r.reasons));
  assert.equal(new Set(r.reasons).size, r.reasons.length, "no gap named twice");
});

test("given a filled gap, it is no longer named, and deployConfigFor's refusal is still the first gap alone", () => {
  const facts = { liveComponents: JSON.stringify(["overture"]), siteName: "Fixture Site" };
  const r = deployConfigGaps("overture", "production", configs.overture, SAMPLE_HOSTS, facts);
  assert.equal(r.ok, false);
  assert.ok(!r.reasons.some((x) => /POLYPHONY_SITE_NAME/.test(x)));
  assert.deepEqual(deployConfigFor("overture", "production", configs.overture, SAMPLE_HOSTS, facts), { ok: false, reason: r.reasons[0] });
});
