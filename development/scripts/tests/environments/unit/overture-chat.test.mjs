// OVT-0007 PR 2: the deploy can deliver the public chat's config.
// POLYPHONY_OVERTURE_CHAT is judged by Overture's own bounds (session length,
// limits, caps) plus the two Rate Limiting shapes, naming every gap and
// never a value. {{overture-chat}} becomes Overture's CHAT var with the
// environment's Turnstile sitekey (staging: Cloudflare's test sitekey;
// production: the overture_turnstile_sitekey output, never a test key), and
// CHAT_IP_LIMIT / CHAT_SESSION_LIMIT take per_network / per_session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_HOSTS } from "../../../../../edge/packages/testkit/src/environments.ts";
import { CALLABLE_CODES } from "../../../../../edge/workers/overture/src/domain/chat/models.ts";
import { parseChatConfig } from "../../../../../edge/workers/overture/src/domain/chat/config.ts";
import { RATELIMIT_FILLS, UNFILLED_LIMIT, VAR_PLACEHOLDERS, deployConfigFor, isTurnstileTestKey } from "../../../environments/lib/rules.mjs";
import { OVERTURE_CHAT_PLACEHOLDERS, OVERTURE_CHAT_VAR, overtureChatProblem, readOvertureChat } from "../../../environments/lib/overture.mjs";
import { CONDITIONAL_VARS, PLAN_MIRRORED_VARS, checkJob, missingFor, optionalSecretNames } from "../../../deploy/lib/config.mjs";
import { OVERTURE_CHAT_VAR as GUARD_CHAT_VAR, OVERTURE_TURNSTILE_SITEKEY_VAR, PRIVATE_CONFIG, planWranglerCall } from "../../../environments/lib/guard.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
// Numbers for these tests only, each distinct so a fill from the wrong member shows.
const LIMITS = { message_chars: 2001, history_turns: 11, history_chars: 12001, tool_result_chars: 4001, tool_calls: 3, output_tokens: 1001 };
const CAPS = Object.fromEntries(CALLABLE_CODES.map((c, i) => [c, { requests: 101 + i, tokens: 50001 + i }]));
const CHAT = { session_seconds: 1801, limits: LIMITS, caps: CAPS, per_network: { limit: 17, period: 60 }, per_session: { limit: 7, period: 10 } };
const raw = (over = {}) => JSON.stringify({ ...CHAT, ...over });
// A synthetic production sitekey, built in parts so the secrets scan never takes it for a key.
const SITEKEY = ["0x4AAAAAAA", "FixtureChat", "key01"].join("");
const KV = "00112233445566778899aabbccddeeff";
const SITE = { description: "A fixture site for the deploy's tests.", examples: ["What does Robin build?"], jurisdiction: "Fixture County", contact: "https://contact.example.net/robin" };
const facts = (over = {}) => ({
  siteName: "Fixture Site",
  lifetimes: JSON.stringify({ sign_in_link: 420, access_token: 1800, grant_visitor: 864000, grant_owner: 432000 }),
  ownerDisplayName: "Robin Fixture",
  overtureSite: JSON.stringify(SITE),
  liveComponents: '["cadence","overture"]',
  contentLicence: "CC BY-NC-SA 4.0",
  licenceHolder: "Robin Fixture",
  storage: { d1: {}, kv: { overture: KV } },
  overtureChat: raw(),
  repoCounts: () => ({ ok: true, counts: { "pull-requests": 1234, "rust-tests": 56, decisions: 7 } }),
  overtureTurnstileSitekey: SITEKEY,
  ...over,
});

/** Overture's wrangler.jsonc with the chat's placeholders in each deployed level, as PR 3 wires them. */
function overtureWithChat() {
  const parsed = readJsonc(readFileSync(join(REPO, "edge/workers/overture/wrangler.jsonc"), "utf8"));
  assert.ok(parsed.ok);
  const c = structuredClone(parsed.value);
  for (const [env, base] of [["staging", 7091000], ["production", 7092000]]) {
    c.env[env].vars = { ...c.env[env].vars, CHAT: "{{overture-chat}}" };
    c.env[env].ratelimits = [
      { name: "CHAT_IP_LIMIT", namespace_id: String(base + 1), simple: { ...UNFILLED_LIMIT } },
      { name: "CHAT_SESSION_LIMIT", namespace_id: String(base + 2), simple: { ...UNFILLED_LIMIT } },
    ];
  }
  return c;
}

test("given a well-formed POLYPHONY_OVERTURE_CHAT, it reads, and its members are kept apart for CHAT and each binding", () => {
  const r = readOvertureChat(raw());
  assert.ok(r.ok, r.reason);
  assert.deepEqual(r.value, { chat: { session_seconds: 1801, limits: LIMITS, caps: CAPS }, per_network: CHAT.per_network, per_session: CHAT.per_session });
  assert.equal(overtureChatProblem(raw()), null);
});

test("security: given each malformed member, the check names the variable and that member, never a value", () => {
  const without = (m) => {
    const o = { ...CHAT };
    delete o[m];
    return JSON.stringify(o);
  };
  const cases = [
    [undefined, /POLYPHONY_OVERTURE_CHAT is not set/],
    ["not json", /must be a JSON object/],
    ["[]", /must be a JSON object/],
    [without("caps"), /is missing: caps/],
    [without("per_session"), /is missing: per_session/],
    [raw({ extra: 1 }), /members Overture doesn't read: extra/],
    [raw({ session_seconds: 59 }), /\.session_seconds must be a whole number of seconds from 60 to 86400/],
    [raw({ session_seconds: 86401 }), /\.session_seconds/],
    [raw({ limits: { ...LIMITS, tool_calls: 9 } }), /\.limits: Overture refuses it/],
    [raw({ limits: { ...LIMITS, extra: 1 } }), /\.limits: Overture refuses it/],
    [raw({ caps: { ...CAPS, claude: { requests: 1, tokens: 1 } } }), /\.caps: Overture refuses it/],
    [raw({ caps: Object.fromEntries(Object.entries(CAPS).slice(1)) }), /\.caps: Overture refuses it/],
    [raw({ per_network: { limit: 0, period: 60 } }), /\.per_network must be exactly limit/],
    [raw({ per_session: { limit: 7, period: 30 } }), /\.per_session must be exactly limit/],
    [raw({ per_session: { limit: 7, period: 10, burst: 1 } }), /\.per_session must be exactly limit/],
  ];
  for (const [bad, re] of cases) {
    const p = overtureChatProblem(bad);
    assert.notEqual(p, null, String(bad));
    assert.match(p, re, String(bad));
    for (const n of ["1801", "2001", "12001", "50001", "17"]) assert.ok(!p.includes(n), `${p} quotes a value`);
  }
});

test("given several gaps at once, every one is named in one list (the Owner's pre-flight shows them together)", () => {
  const r = readOvertureChat(raw({ session_seconds: 1, per_network: null, caps: {} }));
  assert.equal(r.ok, false);
  assert.equal(r.reasons.length, 3, r.reason);
});

test("given the chat's placeholders, CHAT is filled only in staging and production, and the variable fills all three", () => {
  assert.deepEqual(VAR_PLACEHOLDERS["{{overture-chat}}"], ["staging", "production"]);
  assert.deepEqual(CONDITIONAL_VARS[OVERTURE_CHAT_VAR], ["{{overture-chat}}", "{{overture-chat-network-limit}}", "{{overture-chat-session-limit}}"]);
  assert.deepEqual(OVERTURE_CHAT_PLACEHOLDERS, CONDITIONAL_VARS[OVERTURE_CHAT_VAR]);
  assert.equal(RATELIMIT_FILLS["overture:CHAT_IP_LIMIT"].placeholder, "{{overture-chat-network-limit}}");
  assert.equal(RATELIMIT_FILLS["overture:CHAT_SESSION_LIMIT"].placeholder, "{{overture-chat-session-limit}}");
  // Private (D-428): production-plan holds its own copy as a secret, so its dry run can fill production's Overture.
  assert.ok(PRIVATE_CONFIG.includes(OVERTURE_CHAT_VAR) && !PLAN_MIRRORED_VARS.includes(OVERTURE_CHAT_VAR));
  assert.ok(optionalSecretNames("production-plan").includes(OVERTURE_CHAT_VAR));
});

for (const env of ["staging", "production"]) {
  test(`given the chat config, ${env}'s Overture gets a CHAT var Overture itself accepts, and each binding its own numbers`, () => {
    const r = deployConfigFor("overture", env, overtureWithChat(), SAMPLE_HOSTS, facts());
    assert.ok(r.ok, r.reason);
    const level = r.value.env[env];
    const chat = JSON.parse(level.vars.CHAT);
    assert.equal(chat.turnstile_sitekey, env === "production" ? SITEKEY : "1x00000000000000000000AA");
    assert.equal(isTurnstileTestKey(chat.turnstile_sitekey), env === "staging");
    // Overture's own parse takes it, with the environment's kind of key (D-267).
    const fake = { limit() {}, getByName() {} };
    const secret = env === "production" ? ["0x4AAAAAAA", "FixtureChat", "Secret01"].join("") : ["1x", "0".repeat(31), "AA"].join("");
    const parsed = parseChatConfig({ POLYPHONY_ENVIRONMENT: env, CHAT: level.vars.CHAT, CHAT_TURNSTILE_SECRET: secret, OVERTURE_CHAT_SESSION_KEY: "k".repeat(43), CHAT_GUARD: fake, CHAT_IP_LIMIT: fake, CHAT_SESSION_LIMIT: fake }, `https://${SAMPLE_HOSTS[env].host}`);
    assert.ok(parsed.ok, JSON.stringify(parsed));
    assert.equal(parsed.chat.sessionSeconds, 1801);
    const byName = Object.fromEntries(level.ratelimits.map((b) => [b.name, b.simple]));
    assert.deepEqual({ ...byName.CHAT_IP_LIMIT }, CHAT.per_network);
    assert.deepEqual({ ...byName.CHAT_SESSION_LIMIT }, CHAT.per_session);
  });
}

test("security: given production without its own widget's sitekey, or with a public test key, CHAT isn't filled (D-267)", () => {
  for (const bad of [undefined, "", "1x00000000000000000000AA", "short"]) {
    const r = deployConfigFor("overture", "production", overtureWithChat(), SAMPLE_HOSTS, facts({ overtureTurnstileSitekey: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /overture_turnstile_sitekey/);
  }
});

test("security: given no chat config or a malformed one, neither CHAT nor a binding is filled, and the refusal names the variable, never a value", () => {
  for (const bad of [undefined, raw({ per_network: { limit: 17, period: 30 } })]) {
    const r = deployConfigFor("overture", "staging", overtureWithChat(), SAMPLE_HOSTS, facts({ overtureChat: bad }));
    assert.equal(r.ok, false);
    assert.match(r.reason, /POLYPHONY_OVERTURE_CHAT/);
    assert.ok(!r.reason.includes("1801"), r.reason);
  }
});

test("given a job whose run holds the chat's placeholders, it refuses at its start without the variable or with a malformed one", () => {
  for (const job of ["staging", "production", "production-plan"]) {
    const env = Object.fromEntries(missingFor(job, {}).map((n) => [n, "x"]));
    const placeholders = new Set(["{{overture-chat-session-limit}}"]);
    assert.match(checkJob(job, env, { placeholders }).join("\n"), /POLYPHONY_OVERTURE_CHAT not set/, job);
    assert.match(checkJob(job, { ...env, [OVERTURE_CHAT_VAR]: raw({ caps: {} }) }, { placeholders }).join("\n"), /POLYPHONY_OVERTURE_CHAT\.caps/, job);
  }
});

test("given the guard, it carries the chat config and production's chat sitekey from its environment to the fill, and nothing when unset", () => {
  // A complete deploy config on names nobody routes but the guard accepts (as tonic.test.mjs).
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
  assert.equal(GUARD_CHAT_VAR, OVERTURE_CHAT_VAR);
  const given = planWranglerCall(argv, { ...env, [OVERTURE_CHAT_VAR]: raw(), [OVERTURE_TURNSTILE_SITEKEY_VAR]: SITEKEY }, dir);
  assert.ok(given.ok, given.reason);
  assert.equal(given.overtureChat, raw());
  assert.equal(given.overtureTurnstileSitekey, SITEKEY);
  const none = planWranglerCall(argv, { ...env, [OVERTURE_CHAT_VAR]: "" }, dir);
  assert.ok(none.ok, none.reason);
  assert.equal(none.overtureChat, undefined);
  assert.equal(none.overtureTurnstileSitekey, undefined);
});
