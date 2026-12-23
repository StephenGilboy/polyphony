// Synthetic fixtures for @polyphony/fugue's tests (FUG-0002): a config, two
// Posts and a Post index for them, test keys and sender wires. Every value
// here is made up for tests, and none may reach a production bundle:
// `FIXTURE_MARKER` sits in the config text and the key secrets are ASCII
// that spells out what they are, so the bundle test can look for both.
// Imported by the Workers-pool tests, by the Node entry run, and by the
// poisoned fixture Worker; never by src/. Post indexes are signed
// (FUG-0003) with the testkit's RFC 8032 test keys, through Web Crypto.
import { OTHER_TEST_KEY, TEST_KEY, type TestKey, bytesOfHex } from "@polyphony/testkit/claims";
export const FIXTURE_MARKER = "fugue-synthetic-test-fixture-FUG-0002";

/** Fixed time for every test: a Unix second. */
export const NOW = 1_800_000_000;

/** 43-character keyed hashes: 42 letters and a final `A`. */
export function hash43(c: string): string {
  return `${c.repeat(42)}A`;
}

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
    chat_subject: hash43("C"),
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
  owner: { subject: `${"O".repeat(42)}A`, date_skew_secs: 300 },
  feed: { page_size: 3, cursor_lifetime_secs: 3600, cursor_future_skew_secs: 60, push_edits_default: false },
  retention: { held_days: 30, collected_days: 60, handled_days: 10, duplicate_key_hours: 24, drop_count_days: 7 },
};
export const CONFIG_TEXT = JSON.stringify(CONFIG);

export function postText(slug: string, revision: number): string {
  return JSON.stringify({
    slug,
    title: "A first post",
    summary: "What this site is for.",
    tags: ["writing"],
    published: "2027-01-01T10:00:00Z",
    updated: "2027-01-02T09:30:00Z",
    revision,
    blocks: [
      { kind: "text", text: "Some *plain* words." },
      { kind: "prompt", id: "what_next", question: "What should the next post be about?" },
      {
        kind: "poll",
        id: "favourite",
        question: "Which part was most useful?",
        choices: [
          { id: "intro", label: "The introduction" },
          { id: "code", label: "The code" },
        ],
      },
    ],
  });
}

export const FIRST_POST = postText("first-post", 2);
export const SECOND_POST = postText("second-post", 1);

/** The core's content hash: SHA-256, lowercase hex. */
export async function contentHash(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function listed(text: string, slug: string, revision: number): Promise<Record<string, unknown>> {
  return { slug, version: await contentHash(text), revision, feed_revision: revision, feed_at: "2027-01-02T09:30:00Z" };
}

export function indexText(environment: string, generation: number, posts: unknown[], unpublished: unknown[] = []): string {
  return JSON.stringify({ environment, generation, posts, unpublished });
}

/** The staging index listing `first-post` (revision 2) and `second-post`. */
export async function stagingIndexText(): Promise<string> {
  return indexText("staging", 3, [await listed(FIRST_POST, "first-post", 2), await listed(SECOND_POST, "second-post", 1)]);
}

/** The next index: `first-post` unpublished, `second-post` still listed. */
export async function unpublishedIndexText(): Promise<string> {
  return indexText(
    "staging",
    4,
    [await listed(SECOND_POST, "second-post", 1)],
    [{ slug: "first-post", revision: 2, feed_revision: 2, feed_at: "2027-01-02T09:30:00Z" }],
  );
}

/** Unpadded base64url of 32 ASCII bytes. */
export function secret(ascii32: string): string {
  if (ascii32.length !== 32) throw new Error("a test secret is 32 ASCII bytes");
  return btoa(ascii32).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export const DUPLICATE_KEY_SECRET = secret("synthetic-fugue-duplicate-key-01");
export const CURSOR_KEYS = {
  current: { kid: "k2", secret: secret("synthetic-fugue-cursor-key-k2-01") },
  accepted: [{ kid: "k1", secret: secret("synthetic-fugue-cursor-key-k1-01") }],
};
/** Every secret string here, for the walks that look for one. */
export const SECRETS = [DUPLICATE_KEY_SECRET, CURSOR_KEYS.current.secret, ...CURSOR_KEYS.accepted.map((k) => k.secret)];

export const VERIFIED_SENDER = { subject: hash43("V") };
export const CHAT_SENDER = { subject: hash43("C"), session: hash43("S"), ip: hash43("I") };
export const VERIFIED_KEY = `v1:verified:${hash43("V")}`;
export const OTHER_KEY = `v1:chat:${hash43("S")}`;

export function responseText(text: string): string {
  return JSON.stringify({ post: "first-post", kind: "thought", text, feature_consent: true });
}

export const OPEN_FACTS = { muted: false, drops_in_window: 0, model_calls_today: 0, flood: { on: false, alert_sent: false } };
export const MUTED_FACTS = { ...OPEN_FACTS, muted: true };
export const SAFE = JSON.stringify({ safe: true });
export const CONSTRUCTIVE = JSON.stringify({ spam: 1, on_topic: 90, constructive: 90, summary: "A reader writes about the post." });

export function row(text: string): string {
  return JSON.stringify({ disposition: "collected", consent: "person_confirmed", kind: "thought", text });
}

export const NO_ANSWERS = { polls: {}, reactions: { verified: {}, web: {} }, featured: [] as string[] };

export function noteEntry(seq: number): { seq: number; feed_time: number; item: { kind: "note"; id: string } } {
  return { seq, feed_time: 1_700_000_000 + seq, item: { kind: "note", id: `n${seq}` } };
}

export const NOTE_TEXT = JSON.stringify({ published: "2027-01-03T08:00:00Z", blocks: [{ kind: "text", text: "Short *and* sweet." }] });

// ------------------------------------------------- signed Post indexes

/** The index signing key in these tests, and a key in no index key set. */
export const INDEX_KEY: TestKey = OTHER_TEST_KEY;
export const STRANGER_KEY: TestKey = TEST_KEY;
/** The index verifying keys the tests configure: `INDEX_KEY` under its kid. */
export const INDEX_KEYS = [{ kid: INDEX_KEY.kid, publicKey: bytesOfHex(INDEX_KEY.publicKeyHex) }];

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** `indexJson` signed as `fugue-post-index-v1.<kid>.<payload>.<signature>` with `key`, labelled `kid`. */
export async function signIndex(indexJson: string, key: TestKey = INDEX_KEY, kid: string = key.kid, tag = "fugue-post-index-v1"): Promise<string> {
  const input = `${tag}.${kid}.${b64url(new TextEncoder().encode(indexJson))}`;
  const k = await crypto.subtle.importKey("jwk", key.jwk, "Ed25519", false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", k, new TextEncoder().encode(input)));
  return `${input}.${b64url(sig)}`;
}

/** The staging index, signed. */
export async function signedStagingIndex(): Promise<string> {
  return signIndex(await stagingIndexText());
}

/** The next index (`first-post` unpublished), signed. */
export async function signedUnpublishedIndex(): Promise<string> {
  return signIndex(await unpublishedIndexText());
}

/** A `notes` row for `NOTE_TEXT` (or `body`) under `id`, published, with its true hash. */
export async function noteRow(id: string, body: string = NOTE_TEXT, published = true): Promise<{ id: string; body: string; body_sha256: string; published: boolean }> {
  return { id, body, body_sha256: await contentHash(body), published };
}
