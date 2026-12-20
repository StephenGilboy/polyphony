// The Fugue Motif's configuration (from the Motif template, MOT-0001, with
// Fugue's own: FUG-0003). Pure. The keys a Motif trusts come only from here,
// never from a call (CTR-0003's review note); Counterpoint and fugue-core
// still judge the keys themselves when the shell builds the sets.
//
// Unlike the template, Fugue serves production too: it is held from every
// deploy by development/scripts/deploy/held.json until FU-360 provisions it,
// and a deployed Fugue without its configuration refuses every call.

/** The environments Fugue serves: exactly these. Anything else, a missing value included, refuses every call. */
export type Served = "local" | "staging" | "production";

export function serves(environment: unknown): environment is Served {
  return environment === "local" || environment === "staging" || environment === "production";
}

/** The environment a Post index must be signed for, or undefined. */
export function environmentOf(environment: unknown): Served | undefined {
  return serves(environment) ? environment : undefined;
}

export type KeyEntry = { readonly kid: string; readonly publicKey: Uint8Array };

/** What is wrong with the configuration, by name only: never its value. */
export type ConfigProblem =
  | "missing-issuer"
  | "missing-keys"
  | "malformed-keys"
  | "empty-key-set"
  | "private-key-member"
  | "unexpected-member"
  | "not-ed25519"
  | "bad-kid"
  | "duplicate-kid"
  | "bad-public-key"
  | "missing-fugue-config"
  | "missing-duplicate-key-secret"
  | "missing-cursor-keys"
  | "malformed-cursor-keys"
  | "missing-owner-subject"
  | "owner-subject-in-config"
  | "malformed-fugue-config";

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: ConfigProblem };

const KID_RE = /^[a-z0-9-]{1,32}$/;
const KEY_MEMBERS = new Set(["kty", "crv", "kid", "x"]);

/** The issuer the claims must name: a non-empty string (Counterpoint judges the rest). */
export function parseIssuer(value: unknown): Parsed<string> {
  return typeof value === "string" && value.length > 0 ? { ok: true, value } : { ok: false, problem: "missing-issuer" };
}

const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** 32 bytes from canonical unpadded base64url (43 characters, unused bits zero), or undefined. */
export function key32(x: string): Uint8Array | undefined {
  if (x.length !== 43) return undefined;
  const out = new Uint8Array(33);
  let bits = 0;
  let acc = 0;
  let n = 0;
  for (const ch of x) {
    const v = B64URL.indexOf(ch);
    if (v < 0) return undefined;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
    acc &= (1 << bits) - 1;
  }
  if (n !== 32 || acc !== 0) return undefined;
  return out.slice(0, 32);
}

/**
 * The verifying keys a JWK Set (RFC 7517 section 5, RFC 8037 OKP) of
 * Ed25519 public keys names: `{"keys":[{"kty":"OKP","crv":"Ed25519","kid":"...","x":"..."}]}`.
 * Refused whole when anything is off: a missing or empty set, any member
 * besides kty, crv, kid and x (a private `d` above all), another key type
 * or curve, a kid outside `[a-z0-9-]{1,32}`, the same kid twice, or an x
 * that isn't 32 bytes of base64url.
 */
export function parseKeyConfig(text: unknown): Parsed<KeyEntry[]> {
  if (typeof text !== "string" || text.length === 0) return { ok: false, problem: "missing-keys" };
  let set: unknown;
  try {
    set = text.isWellFormed() ? JSON.parse(text) : undefined;
  } catch {
    set = undefined;
  }
  if (set === null || typeof set !== "object" || Array.isArray(set)) return { ok: false, problem: "malformed-keys" };
  const members = Object.keys(set);
  if (members.length !== 1 || members[0] !== "keys") return { ok: false, problem: "malformed-keys" };
  const keys = (set as { keys: unknown }).keys;
  if (!Array.isArray(keys)) return { ok: false, problem: "malformed-keys" };
  if (keys.length === 0) return { ok: false, problem: "empty-key-set" };
  // A private member anywhere refuses the whole set before anything else is looked at.
  for (const k of keys) {
    if (k !== null && typeof k === "object" && Object.hasOwn(k, "d")) return { ok: false, problem: "private-key-member" };
  }
  const out: KeyEntry[] = [];
  const seen = new Set<string>();
  for (const k of keys as unknown[]) {
    if (k === null || typeof k !== "object" || Array.isArray(k)) return { ok: false, problem: "malformed-keys" };
    if (Object.keys(k).some((m) => !KEY_MEMBERS.has(m))) return { ok: false, problem: "unexpected-member" };
    const { kty, crv, kid, x } = k as Record<string, unknown>;
    if (kty !== "OKP" || crv !== "Ed25519") return { ok: false, problem: "not-ed25519" };
    if (typeof kid !== "string" || !KID_RE.test(kid)) return { ok: false, problem: "bad-kid" };
    if (seen.has(kid)) return { ok: false, problem: "duplicate-kid" };
    seen.add(kid);
    const publicKey = typeof x === "string" ? key32(x) : undefined;
    if (publicKey === undefined) return { ok: false, problem: "bad-public-key" };
    out.push({ kid, publicKey });
  }
  return { ok: true, value: out };
}

export type CursorKey = { readonly kid: string; readonly secret: string };
export type CursorKeys = { readonly current: CursorKey; readonly accepted: readonly CursorKey[] };

/** Fugue's config text (`FUGUE_CONFIG`): present; fugue-core checks the rest. */
export function parseFugueConfig(value: unknown): Parsed<string> {
  return typeof value === "string" && value.length > 0 ? { ok: true, value } : { ok: false, problem: "missing-fugue-config" };
}

/** The duplicate-key secret (`FUGUE_DUPLICATE_KEY_SECRET`): present; fugue-core checks the rest. */
export function parseDuplicateKeySecret(value: unknown): Parsed<string> {
  return typeof value === "string" && value.length > 0 ? { ok: true, value } : { ok: false, problem: "missing-duplicate-key-secret" };
}

/**
 * The Feed cursor keys (`FUGUE_CURSOR_KEYS`): `{"current":{"kid","secret"},"accepted":[...]}`.
 * Only its JSON shape is read here; fugue-core checks every member, the
 * kids and the secrets (and refuses bytes reused across the two secrets).
 */
export function parseCursorKeys(text: unknown): Parsed<CursorKeys> {
  if (typeof text !== "string" || text.length === 0) return { ok: false, problem: "missing-cursor-keys" };
  let value: unknown;
  try {
    value = text.isWellFormed() ? JSON.parse(text) : undefined;
  } catch {
    value = undefined;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, problem: "malformed-cursor-keys" };
  const { current, accepted } = value as { current?: unknown; accepted?: unknown };
  if (current === null || typeof current !== "object" || !Array.isArray(accepted)) return { ok: false, problem: "malformed-cursor-keys" };
  return { ok: true, value: value as CursorKeys };
}

/**
 * Whether readers' Responses are open (`FUGUE_RESPONSES`, FUG-0011, D-389):
 * only the exact text `open`. Anything else, a missing value included, is
 * closed, so a typo or a lost var never opens them.
 */
export function responsesOpen(value: unknown): boolean {
  return value === "open";
}

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Fugue's config text with the Owner's SubjectId put in from `OWNER_SUBJECT_ID`
 * (FUG-0011): the plain var every Motif takes it from, filled by the deploy
 * from {{owner-subject-id}}. A config that names `owner.subject` itself is
 * refused, so there is one source; fugue-core then checks the Subject and
 * every other member. Problems are named, never a value.
 */
export function withOwnerSubject(configText: string, subject: unknown): Parsed<string> {
  if (typeof subject !== "string" || subject.length === 0) return { ok: false, problem: "missing-owner-subject" };
  let value: unknown;
  try {
    value = configText.isWellFormed() ? JSON.parse(configText) : undefined;
  } catch {
    value = undefined;
  }
  if (!isObject(value) || Object.hasOwn(value, "__proto__")) return { ok: false, problem: "malformed-fugue-config" };
  const owner = Object.hasOwn(value, "owner") ? value["owner"] : {};
  if (!isObject(owner)) return { ok: false, problem: "malformed-fugue-config" };
  if (Object.hasOwn(owner, "subject")) return { ok: false, problem: "owner-subject-in-config" };
  return { ok: true, value: JSON.stringify({ ...value, owner: { ...owner, subject } }) };
}
