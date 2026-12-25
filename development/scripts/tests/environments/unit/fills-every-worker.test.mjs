// PLAT-0021 PR 1: with a complete deploy config, every Worker each
// environment deploys fills with no placeholder left. checkLevel already
// refuses a placeholder the guard doesn't know; this catches one it knows
// but deployConfigFor has no fill for (a VAR_PLACEHOLDERS entry with no
// branch in fillVars), before a deploy finds it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_HOSTS, storageKey } from "../../../../../edge/packages/testkit/src/environments.ts";
import { deployConfigFor } from "../../../environments/lib/rules.mjs";
import { liveComponentsFor, readConfigs, repoComponentsFor } from "../../../deploy/lib/workers.mjs";
import { CALLABLE_CODES } from "../../../../../edge/workers/overture/src/domain/chat/models.ts";
import { FUGUE_OWN } from "./fugue-fixture.mjs";
import { BACKUP_FACTS } from "./backup-fixture.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const D1 = "11111111-2222-4333-8444-555555555555";
const KV = "0123456789abcdef0123456789abcdef";
const SITE = { description: "A fixture site for the deploy's tests.", examples: ["What does Robin build?"], jurisdiction: "Fixture County", contact: "https://contact.example.net/robin", links: [{ label: "Code", href: "https://code.example.net/robin" }], hsts: "on" };

/** Storage ids for every component (each kind), so any bound id fills. */
function storageFor(components) {
  const d1 = {};
  const kv = {};
  for (const c of components) {
    d1[storageKey(c)] = D1;
    kv[storageKey(c)] = KV;
  }
  return { d1, kv };
}

// OVT-0007 PR 3: Overture's chat is wired, so its config and production's widget sitekey are deploy facts too.
const CHAT_CAPS = Object.fromEntries(CALLABLE_CODES.map((c, i) => [c, { requests: 201 + i, tokens: 60001 + i }]));
const OVERTURE_CHAT = JSON.stringify({ session_seconds: 1802, limits: { message_chars: 2002, history_turns: 12, history_chars: 12002, tool_result_chars: 4002, tool_calls: 3, output_tokens: 1002 }, caps: CHAT_CAPS, per_network: { limit: 19, period: 60 }, per_session: { limit: 9, period: 60 } });
const OVERTURE_SITEKEY = ["0x4AAAAAAA", "FixtureChat", "key02"].join("");
const factsFor = (env, components) => ({
  ...BACKUP_FACTS,
  ownerSubjectId: `${"FixtureOwnerSubject".padEnd(42, "_")}A`, // a well-formed SubjectId: Fugue checks its shape
  lifetimes: JSON.stringify({ sign_in_link: 420, access_token: 1800, grant_visitor: 864000, grant_owner: 432000 }),
  signInLimits: JSON.stringify({ per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 37, period: 60 } }),
  oauthLimit: JSON.stringify({ limit: 43, period: 60 }),
  grantLimit: JSON.stringify({ limit: 41, period: 10 }),
  pageLimit: JSON.stringify({ limit: 47, period: 60 }),
  healthPolicy: JSON.stringify({ open_after_failures: 3, close_after_successes: 2, probe_timeout_ms: 4321, slow_probe_ms: 1234, isolate_open_after: 3, isolate_cool_down_secs: 30, snapshot_fresh_secs: 10, snapshot_max_age_secs: 60 }),
  tonicFrame: JSON.stringify({ owner: "Robin Example", about: "Tonic answers questions about Robin Example's published work.", source: "https://forge.example.org/robin/polyphony" }),
  serverName: "fixture-server",
  siteName: "Fixture Site",
  ownerDisplayName: "Robin Fixture",
  overtureSite: JSON.stringify(SITE),
  overtureChat: OVERTURE_CHAT,
  repoCounts: () => ({ ok: true, counts: { "pull-requests": 1234, "rust-tests": 56, decisions: 7 } }),
  overtureTurnstileSitekey: env === "production" ? OVERTURE_SITEKEY : undefined,
  turnstileSitekey: env === "production" ? ["0x4AAAAAAA", "FixtureSite", "key01"].join("") : undefined,
  liveComponents: JSON.stringify(liveComponentsFor(components)),
  contentLicence: "CC BY-NC-SA 4.0",
  licenceHolder: "Robin Fixture",
  licenceRequestPointer: "Ask your agent to get in touch; reason: licence request.",
  fugueConfig: JSON.stringify(FUGUE_OWN),
  access: env === "staging" ? { teamDomain: "https://team.cloudflareaccess.com", aud: "a".repeat(64), ciClientId: `${"b".repeat(32)}.access`, mailCaptureAddress: `capture@${SAMPLE_HOSTS.staging.host}` } : undefined,
  storage: storageFor(components),
});

for (const env of ["staging", "production"]) {
  test(`given a complete deploy config, every Worker ${env} deploys fills with no placeholder left`, () => {
    const { components, prepare } = repoComponentsFor(REPO, env);
    assert.ok(components.length > 0);
    const configs = readConfigs(REPO, [...components, ...prepare]);
    const facts = factsFor(env, components);
    for (const c of components) {
      const r = deployConfigFor(c, env, configs[c], SAMPLE_HOSTS, facts);
      assert.ok(r.ok, `${c} in ${env}: ${r.reason}`);
      assert.ok(!JSON.stringify(r.value).includes("{{"), c);
    }
  });
}

// OPS-0010 (D-437): two recovery keys' public halves take 3,918 characters of the 5 KB a Worker variable holds.
test("given every data Worker's config with both recovery keys and full-length ids, BACKUP_SETTINGS fits a Worker variable in both environments", () => {
  for (const env of ["staging", "production"]) {
    const { components, prepare } = repoComponentsFor(REPO, env);
    const configs = readConfigs(REPO, [...components, ...prepare]);
    const holders = components.filter((c) => configs[c].env?.[env]?.vars?.BACKUP_SETTINGS !== undefined);
    assert.deepEqual(holders.sort(), ["fermata", "motif-fugue", "motif-repertoire", "motif-tonic"], env);
    for (const c of holders) {
      const r = deployConfigFor(c, env, configs[c], SAMPLE_HOSTS, factsFor(env, components));
      assert.ok(r.ok, `${c} in ${env}: ${r.reason}`);
      const size = Buffer.byteLength(r.value.env[env].vars.BACKUP_SETTINGS);
      assert.ok(size > 3918 && size <= 5000, `${c} in ${env}: ${size} bytes`);
    }
  }
});
