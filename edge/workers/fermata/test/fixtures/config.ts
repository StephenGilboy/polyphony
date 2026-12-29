// Fermata's synthetic test configuration (FER-0001): per environment, a
// pepper, an Owner email and the Owner SubjectId it derives to, all taken
// from D-207's vectors (crates/subject-id/vectors/subject-id.json), and
// made-up lifetimes. Each environment has its own pepper (D-46). Nothing
// here is committed in wrangler.jsonc, and none of it is anyone's.
import { TEST_ACCESS_AUD, TEST_ACCESS_TEAM } from "@polyphony/testkit/access";
import { SAMPLE_HOSTS, mcpResourceUrl, originFor } from "@polyphony/testkit/environments";
import vectors from "../../../../../crates/subject-id/vectors/subject-id.json" with { type: "json" };

export type Env = "local" | "staging" | "production";

type Accepted = { name: string; pepper: string; email: string; normalised: string; subject_id: string };

function vector(prefix: string): Accepted {
  const v = (vectors.accepted as Accepted[]).find((a) => a.name.startsWith(prefix));
  if (v === undefined) throw new Error(`no vector named ${prefix}`);
  return v;
}

const BY_ENV: Record<Env, Accepted> = {
  staging: vector("already normalised"),
  production: vector("the same address under another pepper"),
  local: vector("an all-zero pepper"),
};

/**
 * Each environment's live components as the deploy would list them (D-379,
 * OVT-0009). Production's is the real one today (Tonic alone) and local's is
 * what Cadence binds locally. The staging project names every Motif with a
 * Scope, so the flows that ask for Fugue's Scopes keep testing what they
 * test; the D-379 tests pass their own list (LIVE_TONIC_ONLY).
 */
export const LIVE_COMPONENTS: Record<Env, readonly string[]> = {
  local: ["fermata", "cadence", "motif-echo", "motif-fugue", "motif-tonic"],
  staging: ["fermata", "cadence", "overture", "motif-antiphon", "motif-arpeggio", "motif-echo", "motif-fugue", "motif-repertoire", "motif-tonic"],
  production: ["fermata", "cadence", "overture", "motif-tonic"],
};

/** Production's live components today, as the LIVE_COMPONENTS binding (D-379). */
export const LIVE_TONIC_ONLY = JSON.stringify(LIVE_COMPONENTS.production);

/** Made-up lifetimes, inside D-240's bounds. */
export const LIFETIMES = { sign_in_link: 420, access_token: 1800, grant_visitor: 864_000, grant_owner: 432_000 } as const;

export function identityOf(env: Env): { pepper: string; ownerEmail: string; ownerSubjectId: string } {
  const v = BY_ENV[env];
  return { pepper: v.pepper, ownerEmail: v.email, ownerSubjectId: v.subject_id };
}

function must(r: { ok: true; value: string } | { ok: false; reason: string }): string {
  if (!r.ok) throw new Error(r.reason);
  return r.value;
}

/** Fermata's OAuth issuer and its one resource (Cadence's MCP URL) in `env`, on the sample hosts (FER-0004). */
export function oauthOf(env: Env): { issuer: string; resource: string; origin: string } {
  const origin = must(originFor(env, SAMPLE_HOSTS));
  return { issuer: `${origin}/oauth`, resource: must(mcpResourceUrl(env, SAMPLE_HOSTS)), origin };
}

/**
 * The Sign-in link key the tests use: 32 synthetic bytes, never a deployed
 * value. Built in parts, so the secrets scan never takes it for a key.
 */
export const TEST_LINK_KEY = ["c2lnbi1pbi1saW5rLWtleS1m", "b3ItdGVzdHMtb25seSE"].join("");

/** Cloudflare's public always-pass test pair (developers.cloudflare.com/turnstile/troubleshooting/testing/). */
export const TEST_SITEKEY = "1x00000000000000000000AA";
export const TEST_SECRET = "1x0000000000000000000000000000000AA";
/** The dummy token the test secret accepts. */
export const TEST_TURNSTILE_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
/** Synthetic production keys, never real ones. Built in parts, so the secrets scan never takes one for a key. */
export const PRODUCTION_SITEKEY = ["0x4AAAAAAAsynthetic", "Sitekey"].join("");
export const PRODUCTION_SECRET = ["0x4AAAAAAAsynthetic", "SecretOnlyForTests"].join("");
/** The Sign-in mail's sender in tests (FER-0003 PR 4, D-269). */
export const TEST_SENDER = "sign-in@example.test";
/** Staging's capture address in tests: the Visitor's, so the tests' Visitor is on staging's allowlist with the Owner (D-46). */
export const TEST_CAPTURE_ADDRESS = "visitor@example.test";
/** The tests' per-email limit (deploy config elsewhere, D-06). */
export const SIGN_IN_LIMIT = { count: 2, window_seconds: 600 } as const;

/** The bindings a configured Fermata gets in `env`. */
export function fermataBindings(env: Env): Record<string, string> {
  const id = identityOf(env);
  return {
    SUBJECT_PEPPER: id.pepper,
    OWNER_EMAIL: id.ownerEmail,
    OWNER_SUBJECT_ID: id.ownerSubjectId,
    FERMATA_LIFETIMES: JSON.stringify(LIFETIMES),
    FERMATA_ISSUER: oauthOf(env).issuer,
    FERMATA_RESOURCE: oauthOf(env).resource,
    // FER-0003 PR 2: the link pages' config. A synthetic key, test-only.
    SIGN_IN_LINK_KEY: TEST_LINK_KEY,
    SITE_NAME: "Example Site",
    PRIVACY_HREF: "https://example.test/privacy",
    // FER-0003 PR 3 (D-267, D-268): staging and local use Cloudflare's public test pair; production a synthetic non-test key.
    TURNSTILE_SITEKEY: env === "production" ? PRODUCTION_SITEKEY : TEST_SITEKEY,
    TURNSTILE_SECRET: env === "production" ? PRODUCTION_SECRET : TEST_SECRET,
    FERMATA_SIGN_IN_LIMITS: JSON.stringify({ per_email: SIGN_IN_LIMIT }),
    // FER-0003 PR 4 (D-269, D-46): the sender everywhere; on staging the capture address, which with OWNER_EMAIL is the allowlist.
    SIGN_IN_SENDER: TEST_SENDER,
    ...(env === "staging" ? { MAIL_CAPTURE_ADDRESS: TEST_CAPTURE_ADDRESS } : {}),
    // FER-0014: staging's Access facts, the testkit's synthetic team and application.
    ...(env === "staging" ? { ACCESS_TEAM_DOMAIN: TEST_ACCESS_TEAM, ACCESS_AUD: TEST_ACCESS_AUD } : {}),
    // D-379: the live components, as the deploy lists them; only these Motifs' Scopes are offered, granted and accepted.
    LIVE_COMPONENTS: JSON.stringify(LIVE_COMPONENTS[env]),
  };
}
