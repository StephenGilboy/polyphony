// The Owner's TOTP (FER-0007, RFC 6238): HMAC-SHA-1 over the 8-byte step,
// dynamic truncation (RFC 4226 §5.3), 6 digits. The secret is imported once
// as a non-extractable key and never leaves Web Crypto; codes are compared
// with workerd's timingSafeEqual after every candidate is computed, so the
// time taken says nothing about which step, if any, matched. Which steps
// are candidates, and what a match does, are Counterpoint's rules.

import { totpSource } from "../../domain/owner_grant/code.ts";
import { type D1Database, readLiveEnrolment } from "../storage/index.ts";
import { deployFingerprint, ownerTotpSealKeyFrom, unsealOwnerTotp } from "./sealed.ts";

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

/** The deploy's secret: its key and its fingerprint (D-374). */
interface DeploySecret {
  readonly key: CryptoKey;
  readonly fingerprint: string;
}

const deploys = new WeakMap<object, Promise<DeploySecret | null>>();

/** This env's OWNER_TOTP_SECRET, made once per env object; null when it is absent, malformed or under 128 bits (D-330, fails closed). */
function deploySecretFrom(env: Readonly<Record<string, unknown>>): Promise<DeploySecret | null> {
  let d = deploys.get(env);
  if (d === undefined) {
    const secret = env["OWNER_TOTP_SECRET"];
    const bytes = typeof secret === "string" ? decodeOwnerTotpSecret(secret) : null;
    d = bytes === null ? Promise.resolve(null) : Promise.all([totpKey(bytes), deployFingerprint(bytes)]).then(([key, fingerprint]) => Object.freeze({ key, fingerprint })).catch((): null => null);
    deploys.set(env, d);
  }
  return d;
}

/** The fingerprint of this env's deploy secret, or null when it is absent: what a new enrolment records it replaces (D-374 rule 4). */
export async function deployFingerprintFor(env: Readonly<Record<string, unknown>>): Promise<string | null> {
  return (await deploySecretFrom(env))?.fingerprint ?? null;
}

/**
 * Whether the Owner's codes are checked by an enrolment made on the Grants
 * page, and since when, or by the deploy secret: the Authenticator panel's
 * words. Counterpoint decides, as for the key; null when a read failed.
 */
export async function authenticatorSource(env: Readonly<Record<string, unknown>>, db: D1Database, owner: string): Promise<{ readonly kind: "deploy" } | { readonly kind: "stored"; readonly since: number } | null> {
  const [deploy, live] = await Promise.all([deploySecretFrom(env), readLiveEnrolment(db, owner)]);
  if (!live.ok) return null;
  const source = totpSource(deploy?.fingerprint, live.value?.replacesFp);
  return source === "Stored" && live.value !== null ? { kind: "stored", since: live.value.confirmedAt } : { kind: "deploy" };
}

/**
 * What checks the Owner's codes now (FER-0017): the key; none set up; or
 * not known for now, which a caller answers with "try again" and never as
 * none set up.
 */
export type OwnerTotp = { readonly kind: "Ready"; readonly key: CryptoKey } | { readonly kind: "None" } | { readonly kind: "Unavailable" };

const NONE: OwnerTotp = Object.freeze({ kind: "None" as const });
const UNAVAILABLE: OwnerTotp = Object.freeze({ kind: "Unavailable" as const });
const ready = (key: CryptoKey): OwnerTotp => Object.freeze({ kind: "Ready" as const, key });

/**
 * What checks the Owner's codes now (FER-0012, D-374). With no Live Authenticator enrolment it is the deploy's OWNER_TOTP_SECRET; a
 * Live one made over the deploy secret in force takes over; any other
 * deploy secret (the bootstrap reset) outranks it. Which one is
 * Counterpoint's decision, and so is that there is none (its Absent), after
 * a read that worked. A stored secret that doesn't open, or a failed read,
 * is Unavailable: it never falls back to the deploy secret. `owner` is the
 * configured Owner's SubjectId.
 */
export async function ownerTotpFor(env: Readonly<Record<string, unknown>>, db: D1Database, owner: string): Promise<OwnerTotp> {
  const [deploy, live] = await Promise.all([deploySecretFrom(env), readLiveEnrolment(db, owner)]);
  if (!live.ok) return UNAVAILABLE;
  const source = totpSource(deploy?.fingerprint, live.value?.replacesFp);
  if (source === "Absent") return NONE;
  if (source === "Deploy" && deploy !== null) return ready(deploy.key);
  if (source !== "Stored" || live.value === null) return UNAVAILABLE;
  const seal = await ownerTotpSealKeyFrom(env);
  if (seal === null) return UNAVAILABLE;
  const bytes = await unsealOwnerTotp(seal, live.value, { owner, enrolmentId: live.value.enrolmentId });
  if (bytes === null || bytes.length < MIN_SECRET_BYTES) return UNAVAILABLE;
  return totpKey(bytes).then(ready, () => UNAVAILABLE);
}

/** The key that checks the Owner's codes now, or null for none or not known: for the connections page, which offers no code step either way. */
export async function ownerTotpKeyFor(env: Readonly<Record<string, unknown>>, db: D1Database, owner: string): Promise<CryptoKey | null> {
  const totp = await ownerTotpFor(env, db, owner);
  return totp.kind === "Ready" ? totp.key : null;
}
