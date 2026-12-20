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

const factsFor = (env, components) => ({
  ownerSubjectId: "FixtureOwnerSubject".padEnd(43, "_"),
  lifetimes: JSON.stringify({ sign_in_link: 420, access_token: 1800, grant_visitor: 864000, grant_owner: 432000 }),
  signInLimits: JSON.stringify({ per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 37, period: 60 } }),
  oauthLimit: JSON.stringify({ limit: 43, period: 60 }),
  grantLimit: JSON.stringify({ limit: 41, period: 10 }),
  healthPolicy: JSON.stringify({ open_after_failures: 3, close_after_successes: 2, probe_timeout_ms: 4321, slow_probe_ms: 1234, isolate_open_after: 3, isolate_cool_down_secs: 30, snapshot_fresh_secs: 10, snapshot_max_age_secs: 60 }),
  tonicFrame: JSON.stringify({ owner: "Robin Example", about: "Tonic answers questions about Robin Example's published work.", source: "https://forge.example.org/robin/polyphony" }),
  serverName: "fixture-server",
  siteName: "Fixture Site",
  ownerDisplayName: "Robin Fixture",
  overtureSite: JSON.stringify(SITE),
  turnstileSitekey: env === "production" ? ["0x4AAAAAAA", "FixtureSite", "key01"].join("") : undefined,
  liveComponents: JSON.stringify(liveComponentsFor(components)),
  contentLicence: "CC BY-NC-SA 4.0",
  licenceHolder: "Robin Fixture",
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
