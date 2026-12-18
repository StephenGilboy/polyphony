// The Owner's stored TOTP secret, sealed (FER-0012, D-374; OWASP MFA:
// "store TOTP seeds encrypted … decrypt a seed only while verifying a code").
// OWNER_TOTP_KEY is 32 random bytes in base64url, its own Fermata secret,
// imported once per env as a non-extractable AES-256-GCM key. A secret is
// sealed with a fresh 12-byte IV and the Owner and the row's id as
// associated data, so a sealed blob opens only in its own row. Absent or
// malformed, there is no key, and a stored secret can't be opened: the
// caller fails closed.
//
// deployFingerprint names the deploy secret a Live enrolment replaced, so
// a newer deploy secret (the bootstrap reset) outranks it. It is SHA-256
// over a domain label and the secret's bytes: the deploy secret is at least
// 128 random bits, so the fingerprint confirms nothing a guess could reach.

const KEY = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const IV_BYTES = 12;
const FINGERPRINT_DOMAIN = "polyphony/owner-totp/deploy/v1\0";
const AAD_DOMAIN = "polyphony/owner-totp/sealed/v1\0";
const encoder = new TextEncoder();
const keys = new WeakMap<object, Promise<CryptoKey | null>>();

function fromBase64url(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function toBase64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** The seal key from this env's OWNER_TOTP_KEY, once per env object; null when it is absent or not 32 bytes of base64url. */
export function ownerTotpSealKeyFrom(env: Readonly<Record<string, unknown>>): Promise<CryptoKey | null> {
  let k = keys.get(env);
  if (k === undefined) {
    const text = env["OWNER_TOTP_KEY"];
    const bytes = typeof text === "string" && KEY.test(text) ? fromBase64url(text) : null;
    k = bytes === null ? Promise.resolve(null) : crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]).catch((): null => null);
    keys.set(env, k);
  }
  return k;
}

/** Whose secret a sealed blob holds: bound in as associated data. */
export interface SealedFor {
  readonly owner: string;
  readonly enrolmentId: string;
}

/** A sealed secret as migration 0013 stores it: base64url ciphertext with its tag, and the IV. */
export interface SealedSecret {
  readonly sealed: string;
  readonly iv: string;
}

const aadOf = (f: SealedFor) => encoder.encode(`${AAD_DOMAIN}${f.owner}\0${f.enrolmentId}`);

/** Seals `secret` for `f` under `key` with a fresh IV. */
export async function sealOwnerTotp(key: CryptoKey, secret: Uint8Array<ArrayBuffer>, f: SealedFor): Promise<SealedSecret> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aadOf(f) }, key, secret));
  return Object.freeze({ sealed: toBase64url(sealed), iv: toBase64url(iv) });
}

/** The secret's bytes, or null when it doesn't open under this key for this Owner and row. */
export async function unsealOwnerTotp(key: CryptoKey, s: SealedSecret, f: SealedFor): Promise<Uint8Array<ArrayBuffer> | null> {
  const sealed = fromBase64url(s.sealed);
  const iv = fromBase64url(s.iv);
  if (sealed === null || iv === null || iv.length !== IV_BYTES) return null;
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: aadOf(f) }, key, sealed));
  } catch {
    return null;
  }
}

/** The deploy secret's fingerprint: 64 lower-case hex. */
export async function deployFingerprint(secret: Uint8Array<ArrayBuffer>): Promise<string> {
  const label = encoder.encode(FINGERPRINT_DOMAIN);
  const input = new Uint8Array(label.length + secret.length);
  input.set(label);
  input.set(secret, label.length);
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", input)));
}
