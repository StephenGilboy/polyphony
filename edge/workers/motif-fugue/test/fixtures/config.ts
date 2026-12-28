// Synthetic Fugue configuration for the Worker's tests (FUG-0003): a config,
// the index verifying key set (the testkit's other RFC 8032 key, never a
// real one) and two secrets that spell out what they are. Read by
// vitest.config.ts (Node) and by the Workers-pool tests; never by src/.
// FIXTURE_MARKER sits in the config text, so the bundle test can look for it.
import { OTHER_TEST_KEY } from "@polyphony/testkit/claims";

export const FIXTURE_MARKER = "fugue-worker-synthetic-test-fixture-FUG-0003";

/** The index signing key in these tests. */
export const INDEX_KEY = OTHER_TEST_KEY;

export const CONFIG = {
  notes: { note_max_chars: 280 },
  frame: {
    licence: {
      name: "Example Licence 1.0",
      url: "https://licence.example.org/1.0",
      notice: "Free to read and share; other uses need the Owner's permission.",
      requests: "Ask your agent to get in touch; reason: licence request.",
    },
    about: `Example Site (${FIXTURE_MARKER}), whose source code is public.`,
    source: "https://code.example.com/example-site",
  },
  readers: {
    response_max_chars: 600,
    display_name_max_chars: 40,
    featured_max_chars: 120,
    protected_names: ["Example Owner", "Example Site"],
    chat_subject: `${"C".repeat(42)}A`,
  },
  limits: {
    post_per_hour: 3,
    post_per_day: 7,
    total_per_hour: 5,
    total_per_day: 11,
    ip_per_hour: 13,
    ip_per_day: 17,
    tally_per_hour: 19,
    daily_stored_cap: 23,
  },
  moderation: {
    drop_set: ["S1", "S2", "S3", "S4", "S10"],
    spam_drop_at: 80,
    spam_collect_below: 30,
    on_topic_min: 60,
    constructive_min: 50,
    mute_after_drops: 3,
    daily_call_cap: 29,
    sorter_harassment_drops: true,
  },
  flood: { flood_on: 31, flood_off: 20 },
  // The Owner's SubjectId is OWNER_SUBJECT_ID, never FUGUE_CONFIG (FUG-0011).
  owner: { date_skew_secs: 300 },
  feed: { page_size: 3, cursor_lifetime_secs: 3600, cursor_future_skew_secs: 60, push_edits_default: false },
  retention: { held_days: 30, collected_days: 60, handled_days: 10, duplicate_key_hours: 24, drop_count_days: 7 },
};
export const CONFIG_TEXT = JSON.stringify(CONFIG);

/** The Owner's synthetic SubjectId: the OWNER_SUBJECT_ID binding (FUG-0011). */
export const OWNER_SUBJECT = `${"O".repeat(42)}A`;

/** The config text the shell loads: FUGUE_CONFIG with OWNER_SUBJECT_ID put in (for tests that call loadConfig themselves). */
export const LOADED_CONFIG_TEXT = JSON.stringify({ ...CONFIG, owner: { ...CONFIG.owner, subject: OWNER_SUBJECT } });

/** Unpadded base64url of 32 ASCII bytes. */
export function secret(ascii32: string): string {
  if (ascii32.length !== 32) throw new Error("a test secret is 32 ASCII bytes");
  return btoa(ascii32).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export const DUPLICATE_KEY_SECRET = secret("synthetic-fugue-worker-dupkey-01");
export const CURSOR_KEYS = { current: { kid: "k1", secret: secret("synthetic-fugue-worker-cursor-01") }, accepted: [] as { kid: string; secret: string }[] };
/** The same after a new key replaced it: cursors sealed with the old one are still accepted. */
export const REPLACED_CURSOR_KEYS = { current: { kid: "k2", secret: secret("synthetic-fugue-worker-cursor-02") }, accepted: [CURSOR_KEYS.current] };
/** Every secret string here, for the log and bundle checks. */
export const SECRETS = [DUPLICATE_KEY_SECRET, CURSOR_KEYS.current.secret, REPLACED_CURSOR_KEYS.current.secret];

/** A JWK Set of Ed25519 public keys. */
export function jwks(...keys: { kid: string; x: string }[]): string {
  return JSON.stringify({ keys: keys.map((k) => ({ kty: "OKP", crv: "Ed25519", kid: k.kid, x: k.x })) });
}

/** Fugue's own configuration bindings, as test config binds them. */
export function fugueBindings(): Record<string, string> {
  return {
    FUGUE_CONFIG: CONFIG_TEXT,
    OWNER_SUBJECT_ID: OWNER_SUBJECT,
    FUGUE_INDEX_VERIFYING_KEYS: jwks({ kid: INDEX_KEY.kid, x: INDEX_KEY.jwk.x }),
    FUGUE_DUPLICATE_KEY_SECRET: DUPLICATE_KEY_SECRET,
    FUGUE_CURSOR_KEYS: JSON.stringify(CURSOR_KEYS),
  };
}
