// The configuration every Motif shares (MOT-0001, KIT-0002). Pure. The keys
// a Motif trusts come only from here, never from a call (CTR-0003's review
// note); Counterpoint still judges the keys themselves when the shell builds
// the set.

const ENVIRONMENTS = ["local", "staging", "production"] as const;

/** An environment a Motif can say it serves. */
export type Served = (typeof ENVIRONMENTS)[number];

/** What a Motif says it serves: at least one, and there is no default (D-18). */
export type Environments = readonly [Served, ...Served[]];

/**
 * The environment the Worker runs in, when the Motif serves it. Anything
 * else is undefined and refuses every call: a missing or misspelt value, one
 * the Motif doesn't list, or a Motif that lists none.
 */
export function environmentOf(environments: unknown, environment: unknown): Served | undefined {
  if (!Array.isArray(environments)) return undefined;
  return ENVIRONMENTS.find((e) => e === environment && environments.includes(e));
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
  | "bad-public-key";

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
