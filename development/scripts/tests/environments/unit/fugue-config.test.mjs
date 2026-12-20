// FUG-0011 PR 3: the deploy can deliver Fugue's config. {{fugue-config}}
// becomes Fugue's FUGUE_CONFIG var: POLYPHONY_FUGUE_CONFIG (the Owner's own
// numbers, `about`, the licence's url and notice) with the parts the deploy
// already holds composed in: the licence's name (POLYPHONY_CONTENT_LICENCE)
// and request pointer (POLYPHONY_LICENCE_REQUEST_POINTER), the site's source
// (POLYPHONY_TONIC_FRAME's source), the protected names (the Owner's display
// name and the site's name) and the chat Subject. The whole is judged by
// Fugue's own config loader, with owner.subject filled from
// POLYPHONY_OWNER_SUBJECT_ID exactly as Fugue's shell fills it from its
// OWNER_SUBJECT_ID var, before any Worker deploys. A member that belongs to
// a composed part, or owner.subject, is refused; every problem names the
// member and its source, never a value.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_HOSTS } from "../../../../../edge/packages/testkit/src/environments.ts";
import { VAR_PLACEHOLDERS, checkWorker, deployConfigFor } from "../../../environments/lib/rules.mjs";
import { FUGUE_CHAT_SUBJECT, FUGUE_CONFIG_PLACEHOLDER, FUGUE_CONFIG_VAR, FUGUE_SOURCES, fugueConfigProblem, fugueSourcesFrom, readFugueConfig } from "../../../environments/lib/fugue.mjs";
import { FUGUE_CONFIG_VAR as GUARD_FUGUE_VAR, planWranglerCall } from "../../../environments/lib/guard.mjs";
import { CONDITIONAL_VARS, PLAN_MIRRORED_VARS, checkJob, missingFor } from "../../../deploy/lib/config.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";
import { loadConfig } from "../../../../../edge/packages/fugue/src/node.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

// Numbers for these tests only, each distinct so a member from the wrong place shows.
const OWN = {
  notes: { note_max_chars: 281 },
  frame: {
    about: "Fugue answers with Robin Fixture's published Posts and Notes.",
    licence: { url: "https://licence.example.org/fixture-1.0", notice: "Free to read and share; other uses need permission." },
  },
  readers: { response_max_chars: 601, display_name_max_chars: 41, featured_max_chars: 121 },
  limits: { post_per_hour: 3, post_per_day: 7, total_per_hour: 5, total_per_day: 11, ip_per_hour: 13, ip_per_day: 17, tally_per_hour: 19, daily_stored_cap: 23 },
  moderation: { drop_set: ["S1", "S2", "S3", "S4", "S10"], spam_drop_at: 80, spam_collect_below: 30, on_topic_min: 60, constructive_min: 50, mute_after_drops: 3, daily_call_cap: 29, sorter_harassment_drops: true },
  flood: { flood_on: 31, flood_off: 20 },
  feed: { page_size: 4, cursor_lifetime_secs: 3601, cursor_future_skew_secs: 61, push_edits_default: false },
  retention: { held_days: 30, collected_days: 60, handled_days: 10, duplicate_key_hours: 24, drop_count_days: 7 },
  owner: { date_skew_secs: 301 },
};
const raw = (over = {}) => JSON.stringify({ ...OWN, ...over });
const SOURCE = "https://forge.example.org/robin/polyphony";
const FRAME = JSON.stringify({ owner: "Robin Fixture", about: "Tonic answers questions about Robin Fixture's published work.", source: SOURCE });
const OWNER = `${"O".repeat(42)}A`;
const SOURCES = {
  contentLicence: "CC BY-NC-SA 4.0",
  licenceRequestPointer: "Ask your agent to get in touch through Antiphon; reason: licence request.",
  tonicFrame: FRAME,
  ownerDisplayName: "Robin Fixture",
  siteName: "Fixture Site",
  ownerSubjectId: OWNER,
};
const STORAGE = { d1: { fugue: "00000000-0000-4000-8000-00000000f011" }, kv: {} };
const facts = (over = {}) => ({
  ...SOURCES,
  fugueConfig: raw(),
  storage: STORAGE,
  ...over,
});

/** Fugue's wrangler.jsonc as committed. */
function fugueWrangler() {
  const parsed = readJsonc(readFileSync(join(REPO, "edge/workers/motif-fugue/wrangler.jsonc"), "utf8"));
  assert.ok(parsed.ok);
  return parsed.value;
}

test("given POLYPHONY_FUGUE_CONFIG and the composed sources, the result is the Owner's members with the composed parts filled in, and owner.subject left to Fugue's OWNER_SUBJECT_ID var", () => {
  const r = readFugueConfig(raw(), SOURCES);
  assert.ok(r.ok, r.reason);
  const v = JSON.parse(r.value);
  assert.deepEqual(v.frame, { about: OWN.frame.about, source: SOURCE, licence: { name: SOURCES.contentLicence, url: OWN.frame.licence.url, notice: OWN.frame.licence.notice, requests: SOURCES.licenceRequestPointer } });
  assert.deepEqual(v.readers, { ...OWN.readers, protected_names: [SOURCES.ownerDisplayName, SOURCES.siteName], chat_subject: FUGUE_CHAT_SUBJECT });
  assert.deepEqual(v.owner, OWN.owner, "owner.subject is never in FUGUE_CONFIG: Fugue's shell fills it from OWNER_SUBJECT_ID");
  for (const k of ["notes", "limits", "moderation", "flood", "feed", "retention"]) assert.deepEqual(v[k], OWN[k], k);
  // What Fugue's shell will load: the same text with the Owner's SubjectId put in.
  const loaded = loadConfig(JSON.stringify({ ...v, owner: { ...v.owner, subject: OWNER } }));
  assert.ok(loaded.ok, JSON.stringify(loaded));
});

test("given the Owner's display name equal to the site's name, the protected names hold it once", () => {
  const r = readFugueConfig(raw(), { ...SOURCES, siteName: SOURCES.ownerDisplayName });
  assert.ok(r.ok, r.reason);
  assert.deepEqual(JSON.parse(r.value).readers.protected_names, [SOURCES.ownerDisplayName]);
});

test("given the chat Subject, it is a SubjectId Fugue accepts, fixed, and never the Owner's", () => {
  assert.match(FUGUE_CHAT_SUBJECT, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(FUGUE_CHAT_SUBJECT, OWNER);
  assert.notEqual(FUGUE_CHAT_SUBJECT, "A".repeat(43));
});

test("security: given a member the deploy composes, or owner.subject, in POLYPHONY_FUGUE_CONFIG, it is refused naming the member and where it comes from, never the value", () => {
  const cases = [
    [{ frame: { ...OWN.frame, source: "https://elsewhere.example.org/x" } }, /frame\.source.*POLYPHONY_TONIC_FRAME/],
    [{ frame: { ...OWN.frame, licence: { ...OWN.frame.licence, name: "Smuggled Licence" } } }, /frame\.licence\.name.*POLYPHONY_CONTENT_LICENCE/],
    [{ frame: { ...OWN.frame, licence: { ...OWN.frame.licence, requests: "Smuggled pointer" } } }, /frame\.licence\.requests.*POLYPHONY_LICENCE_REQUEST_POINTER/],
    [{ readers: { ...OWN.readers, protected_names: ["Smuggled Name"] } }, /readers\.protected_names.*POLYPHONY_OWNER_DISPLAY_NAME/],
    [{ readers: { ...OWN.readers, chat_subject: `${"S".repeat(42)}A` } }, /readers\.chat_subject/],
    [{ owner: { ...OWN.owner, subject: `${"S".repeat(42)}A` } }, /owner\.subject.*POLYPHONY_OWNER_SUBJECT_ID/],
  ];
  for (const [over, re] of cases) {
    const r = readFugueConfig(raw(over), SOURCES);
    assert.equal(r.ok, false, JSON.stringify(over));
    assert.match(r.reason, re);
    assert.match(r.reason, /POLYPHONY_FUGUE_CONFIG/);
    for (const secret of ["elsewhere", "Smuggled", "SSSS"]) assert.ok(!r.reason.includes(secret), r.reason);
  }
});

test("security: given a member Fugue refuses, every gap is named by its member and rule, never its value", () => {
  const r = readFugueConfig(raw({ notes: { note_max_chars: 987654321 }, flood: { flood_on: 20, flood_off: 31 }, unknown_section: { x: 1 } }), SOURCES);
  assert.equal(r.ok, false);
  assert.ok(r.reasons.length >= 2, r.reason);
  assert.match(r.reason, /notes\.note_max_chars/);
  assert.match(r.reason, /unknown_section/);
  assert.ok(!r.reason.includes("987654321"), r.reason);
});

test("security: given a composed source Fugue refuses, the gap names the source variable, never its value", () => {
  const r = readFugueConfig(raw(), { ...SOURCES, tonicFrame: JSON.stringify({ ...JSON.parse(FRAME), source: "http://plain.example.org/robin" }) });
  assert.equal(r.ok, false);
  assert.match(r.reason, /frame\.source/);
  assert.match(r.reason, /POLYPHONY_TONIC_FRAME/);
  assert.ok(!r.reason.includes("plain.example.org"), r.reason);
});

test("given missing or unreadable inputs, every gap is named at once", () => {
  const none = readFugueConfig(undefined, {});
  assert.equal(none.ok, false);
  assert.match(none.reason, /POLYPHONY_FUGUE_CONFIG is not set/);
  for (const v of Object.values(FUGUE_SOURCES)) assert.match(none.reason, new RegExp(`${v} is not set`), v);
  for (const bad of ["not json", "[]", "null", '"text"']) {
    const r = readFugueConfig(bad, SOURCES);
    assert.equal(r.ok, false, bad);
    assert.match(r.reason, /POLYPHONY_FUGUE_CONFIG must be a JSON object/);
  }
  const frame = readFugueConfig(raw(), { ...SOURCES, tonicFrame: "not json" });
  assert.equal(frame.ok, false);
  assert.match(frame.reason, /POLYPHONY_TONIC_FRAME.*frame\.source/);
});

test("given a process environment, the sources are read from the variables the deploy already holds", () => {
  const env = Object.fromEntries(Object.entries(FUGUE_SOURCES).map(([k, n]) => [n, SOURCES[k]]));
  assert.deepEqual(fugueSourcesFrom(env), SOURCES);
  assert.equal(fugueConfigProblem(raw(), env), null);
  assert.match(fugueConfigProblem(raw({ owner: { date_skew_secs: 301, subject: OWNER } }), env), /owner\.subject/);
});

test("given the placeholder, it is filled only in staging and production, and Fugue's committed config holds it at both", () => {
  assert.equal(FUGUE_CONFIG_PLACEHOLDER, "{{fugue-config}}");
  assert.deepEqual(VAR_PLACEHOLDERS[FUGUE_CONFIG_PLACEHOLDER], ["staging", "production"]);
  const c = fugueWrangler();
  assert.equal(c.vars.FUGUE_CONFIG, undefined, "local takes FUGUE_CONFIG from .dev.vars");
  for (const env of ["staging", "production"]) assert.equal(c.env[env].vars.FUGUE_CONFIG, FUGUE_CONFIG_PLACEHOLDER, env);
  assert.deepEqual(checkWorker("motif-fugue", c).findings, []);
});

test("given the facts, staging's and production's Fugue get the composed config as FUGUE_CONFIG, and no limit number or Subject lands anywhere else", () => {
  for (const env of ["staging", "production"]) {
    const r = deployConfigFor("motif-fugue", env, fugueWrangler(), SAMPLE_HOSTS, facts());
    assert.ok(r.ok, `${env}: ${r.reason}`);
    const vars = r.value.env[env].vars;
    assert.deepEqual(JSON.parse(vars.FUGUE_CONFIG), JSON.parse(readFugueConfig(raw(), SOURCES).value));
    assert.equal(vars.OWNER_SUBJECT_ID, OWNER);
  }
});

test("security: given no POLYPHONY_FUGUE_CONFIG or one Fugue refuses, the deploy stops naming the variable and member, never a value", () => {
  for (const bad of [undefined, "", raw({ owner: { date_skew_secs: 301, subject: OWNER } }), raw({ notes: { note_max_chars: 987654321 } })]) {
    const r = deployConfigFor("motif-fugue", "staging", fugueWrangler(), SAMPLE_HOSTS, facts({ fugueConfig: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /POLYPHONY_FUGUE_CONFIG/);
    assert.ok(!r.reason.includes("987654321") && !r.reason.includes(OWNER), r.reason);
  }
});

test("given a job whose run holds {{fugue-config}}, it refuses at its start without the variable or with one Fugue refuses; the variable is mirrored to production-plan", () => {
  assert.deepEqual(CONDITIONAL_VARS[FUGUE_CONFIG_VAR], [FUGUE_CONFIG_PLACEHOLDER]);
  assert.ok(PLAN_MIRRORED_VARS.includes(FUGUE_CONFIG_VAR));
  const sources = Object.fromEntries(Object.entries(FUGUE_SOURCES).map(([k, n]) => [n, SOURCES[k]]));
  const placeholders = new Set([FUGUE_CONFIG_PLACEHOLDER]);
  for (const job of ["staging", "production", "production-plan"]) {
    const env = { ...Object.fromEntries(missingFor(job, {}).map((n) => [n, "x"])), ...sources };
    assert.match(checkJob(job, env, { placeholders }).join("\n"), /POLYPHONY_FUGUE_CONFIG not set/, job);
    const refused = checkJob(job, { ...env, [FUGUE_CONFIG_VAR]: raw({ owner: { date_skew_secs: 301, subject: OWNER } }) }, { placeholders }).join("\n");
    assert.match(refused, /POLYPHONY_FUGUE_CONFIG.*owner\.subject/, job);
    assert.ok(!refused.includes(OWNER), refused);
  }
});

test("given the guard, it carries POLYPHONY_FUGUE_CONFIG and the licence request pointer from its environment to the fill, and nothing when unset", () => {
  const env = {
    POLYPHONY_STAGING_HOST: "staging.example.net",
    POLYPHONY_STAGING_ZONE: "example.net",
    POLYPHONY_PRODUCTION_HOST: "example.net",
    POLYPHONY_PRODUCTION_ZONE: "example.net",
    POLYPHONY_OWNER_DISPLAY_NAME: "Robin Fixture",
    POLYPHONY_SITE_NAME: "Fixture Site",
    POLYPHONY_OWNER_EMAIL: "owner@example.net",
    POLYPHONY_OWNER_SUBJECT_ID: OWNER,
    POLYPHONY_ACCESS_OWNER_IDENTITY: "owner@example.net",
    POLYPHONY_LICENCE_HOLDER: "Robin Fixture",
    POLYPHONY_CONTENT_LICENCE: SOURCES.contentLicence,
    POLYPHONY_LICENCE_REQUEST_POINTER: SOURCES.licenceRequestPointer,
  };
  const dir = { workerDir: join(REPO, "edge/workers/motif-fugue") };
  const argv = ["deploy", "--env", "production"];
  assert.equal(GUARD_FUGUE_VAR, FUGUE_CONFIG_VAR);
  const given = planWranglerCall(argv, { ...env, [FUGUE_CONFIG_VAR]: raw() }, dir);
  assert.ok(given.ok, given.reason);
  assert.equal(given.fugueConfig, raw());
  assert.equal(given.licenceRequestPointer, SOURCES.licenceRequestPointer);
  const none = planWranglerCall(argv, { ...env, [FUGUE_CONFIG_VAR]: "" }, dir);
  assert.ok(none.ok, none.reason);
  assert.equal(none.fugueConfig, undefined);
});
