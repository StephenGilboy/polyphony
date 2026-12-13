// The Owner's TOTP (FER-0007, RFC 6238): HMAC-SHA-1 over the 8-byte step,
// dynamic truncation (RFC 4226 §5.3), 6 digits. The secret is imported once
// as a non-extractable key and never leaves Web Crypto; codes are compared
// with workerd's timingSafeEqual after every candidate is computed, so the
// time taken says nothing about which step, if any, matched. Which steps
// are candidates, and what a match does, are Counterpoint's rules.

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** RFC 4226 R6: at least 128 bits. */
const MIN_SECRET_BYTES = 16;
const DIGITS = 6;
const encoder = new TextEncoder();

/**
 * The secret's bytes from its base32 text (RFC 4648, upper or lower case,
 * trailing `=` padding allowed), or null for anything malformed or shorter
 * than 128 bits: an absent secret, so the Owner flow fails closed.
 */
export function decodeOwnerTotpSecret(text: string): Uint8Array<ArrayBuffer> | null {
  if (typeof text !== "string") return null;
  const body = text.replace(/=+$/, "").toUpperCase();
  if (body.length === 0 || !/^[A-Z2-7]+$/.test(body)) return null;
  const out: number[] = [];
  let bits = 0;
  let acc = 0;
  for (const ch of body) {
    acc = (acc << 5) | BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  // Leftover bits must be zero padding of fewer than 5 bits.
  if (bits >= 5 || (acc & ((1 << bits) - 1)) !== 0) return null;
  return out.length >= MIN_SECRET_BYTES ? Uint8Array.from(out) : null;
}

/** The secret as a non-extractable HMAC-SHA-1 signing key. */
export function totpKey(secret: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
}

/** The 6-digit code for `step`. */
export async function codeAt(key: CryptoKey, step: number): Promise<string> {
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setBigUint64(0, BigInt(step));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counter));
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = (((mac[offset] ?? 0) & 0x7f) << 24) | ((mac[offset + 1] ?? 0) << 16) | ((mac[offset + 2] ?? 0) << 8) | (mac[offset + 3] ?? 0);
  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

type Subtle = SubtleCrypto & { timingSafeEqual(a: ArrayBufferView, b: ArrayBufferView): boolean };

/**
 * The step among `steps` whose code equals `code`, or undefined. Every
 * step's code is computed and compared, whatever an earlier one gave.
 */
export async function matchStep(key: CryptoKey, code: string, steps: readonly number[]): Promise<number | undefined> {
  const raw = encoder.encode(code);
  const shaped = raw.length === DIGITS;
  // A code of another length is compared as zeros and can never match.
  const submitted = shaped ? raw : new Uint8Array(DIGITS);
  const codes = await Promise.all(steps.map((s) => codeAt(key, s)));
  let found: number | undefined;
  codes.forEach((c, i) => {
    const same = (crypto.subtle as Subtle).timingSafeEqual(encoder.encode(c), submitted) && shaped;
    if (same && found === undefined) found = steps[i];
  });
  return found;
}

const keys = new WeakMap<object, Promise<CryptoKey | null>>();

/**
 * The Owner's TOTP key from this env's OWNER_TOTP_SECRET, made once per env
 * object; null when it is absent, malformed or under 128 bits, so nothing
 * is held and a Private scope is refused as before (D-330, fails closed).
 */
export function ownerTotpKeyFrom(env: Readonly<Record<string, unknown>>): Promise<CryptoKey | null> {
  let k = keys.get(env);
  if (k === undefined) {
    const secret = env["OWNER_TOTP_SECRET"];
    const bytes = typeof secret === "string" ? decodeOwnerTotpSecret(secret) : null;
    k = bytes === null ? Promise.resolve(null) : totpKey(bytes).catch((): null => null);
    keys.set(env, k);
  }
  return k;
}
