// FUG-0011 PR 3: the Owner's pre-flight for POLYPHONY_FUGUE_CONFIG reads
// staging, production and production-plan, composes each environment's
// Fugue config from the same sources the deploy uses, judges it with the
// deploy's own check (Fugue's config loader, owner.subject filled from
// POLYPHONY_OWNER_SUBJECT_ID), and names every gap in one list: a missing
// variable, each member Fugue refuses, each composed source missing. Never a
// value; an unreadable variable is never reported as missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FUGUE_CHECK_VARS, fugueConfigGaps } from "../../../deploy/lib/fugue-config-check.mjs";
import { FUGUE_CONFIG_VAR, FUGUE_SOURCES } from "../../../environments/lib/fugue.mjs";

const OWN = {
  notes: { note_max_chars: 281 },
  frame: { about: "Fugue answers with Robin Fixture's published Posts and Notes.", licence: { url: "https://licence.example.org/fixture-1.0", notice: "Free to read and share; other uses need permission." } },
  readers: { response_max_chars: 601, display_name_max_chars: 41, featured_max_chars: 121 },
  limits: { post_per_hour: 3, post_per_day: 7, total_per_hour: 5, total_per_day: 11, ip_per_hour: 13, ip_per_day: 17, tally_per_hour: 19, daily_stored_cap: 23 },
  moderation: { drop_set: ["S1", "S2", "S3", "S4", "S10"], spam_drop_at: 80, spam_collect_below: 30, on_topic_min: 60, constructive_min: 50, mute_after_drops: 3, daily_call_cap: 29, sorter_harassment_drops: true },
  flood: { flood_on: 31, flood_off: 20 },
  feed: { page_size: 4, cursor_lifetime_secs: 3601, cursor_future_skew_secs: 61, push_edits_default: false },
  retention: { held_days: 30, collected_days: 60, handled_days: 10, duplicate_key_hours: 24, drop_count_days: 7 },
  owner: { date_skew_secs: 301 },
};
const SOURCES = {
  POLYPHONY_CONTENT_LICENCE: "CC BY-NC-SA 4.0",
  POLYPHONY_LICENCE_REQUEST_POINTER: "Ask your agent to get in touch through Antiphon; reason: licence request.",
  POLYPHONY_TONIC_FRAME: JSON.stringify({ owner: "Robin Fixture", about: "Tonic answers questions about Robin Fixture's work.", source: "https://forge.example.org/robin/polyphony" }),
  POLYPHONY_OWNER_DISPLAY_NAME: "Robin Fixture",
  POLYPHONY_SITE_NAME: "Fixture Site",
  POLYPHONY_OWNER_SUBJECT_ID: `${"O".repeat(42)}A`,
};
const ok = (value) => ({ status: "ok", value });
const envReads = (over = {}) => ({ [FUGUE_CONFIG_VAR]: ok(JSON.stringify(OWN)), ...Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, ok(v)])), ...over });

test("given the variables it reads, they are POLYPHONY_FUGUE_CONFIG and every composed source", () => {
  assert.deepEqual([...FUGUE_CHECK_VARS].sort(), [FUGUE_CONFIG_VAR, ...Object.values(FUGUE_SOURCES)].sort());
});

test("given a sound config and sources in staging, production and production-plan, there is no gap", () => {
  assert.deepEqual(fugueConfigGaps({ staging: envReads(), production: envReads(), "production-plan": envReads() }), []);
});

test("security: given several gaps, each environment's are all named in one list by member and source, and no value is printed", () => {
  const bad = JSON.stringify({ ...OWN, notes: { note_max_chars: 987654321 }, owner: { ...OWN.owner, subject: SOURCES.POLYPHONY_OWNER_SUBJECT_ID } });
  const gaps = fugueConfigGaps({
    staging: envReads({ [FUGUE_CONFIG_VAR]: { status: "missing" } }),
    production: envReads({ [FUGUE_CONFIG_VAR]: ok(bad), POLYPHONY_TONIC_FRAME: { status: "missing" } }),
    "production-plan": envReads({ [FUGUE_CONFIG_VAR]: { status: "unreadable" } }),
  });
  const text = gaps.join("\n");
  assert.match(text, /^staging: POLYPHONY_FUGUE_CONFIG is not set/m);
  assert.match(text, /^production: .*owner\.subject/m);
  assert.match(text, /^production: .*POLYPHONY_TONIC_FRAME is not set/m);
  assert.match(text, /^production-plan: POLYPHONY_FUGUE_CONFIG can't be read with this token.*not the same as missing/m);
  for (const v of ["987654321", SOURCES.POLYPHONY_OWNER_SUBJECT_ID, "forge.example.org", "Robin"]) assert.ok(!text.includes(v), `a gap quotes a value: ${v}`);
});

test("given a member Fugue refuses, the gap names it and its rule", () => {
  const gaps = fugueConfigGaps({ staging: envReads({ [FUGUE_CONFIG_VAR]: ok(JSON.stringify({ ...OWN, flood: { flood_on: 20, flood_off: 31 } })) }), production: envReads(), "production-plan": envReads() });
  assert.equal(gaps.length >= 1, true);
  assert.match(gaps.join("\n"), /^staging: .*flood/m);
});

test("given production-plan's mirror differing from production's, it says to run the bootstrap, never quoting either", () => {
  const other = JSON.stringify({ ...OWN, owner: { date_skew_secs: 302 } });
  const gaps = fugueConfigGaps({ staging: envReads(), production: envReads(), "production-plan": envReads({ [FUGUE_CONFIG_VAR]: ok(other) }) });
  assert.equal(gaps.length, 1);
  assert.match(gaps[0], /production-plan: POLYPHONY_FUGUE_CONFIG differs from production's; run the bootstrap/);
  assert.ok(!gaps[0].includes("302"));
});
