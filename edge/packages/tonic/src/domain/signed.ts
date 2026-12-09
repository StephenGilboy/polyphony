// Tonic's signed records (TON-0002, D-48): what TON-0003 signs and writes,
// and what TON-0002's Worker reads and verifies. Pure: the shell signs and
// verifies with Web Crypto over the bytes these functions give (D-30).
//
// KV layout (keys from storage-keys.ts):
//   - `profile/current`: the pointer, JSON `{environment, version, kid, signature}`;
//   - `profile/version/<v>`: the canonical bytes as the value, and
//     `{kid, signature}` as that key's KV metadata, so the bytes and their
//     signature come back from one read and can't disagree.
//
// Both signing inputs start with their own label, so a version signature
// can never pass as a pointer signature or the reverse, and both bind the
// environment, so a staging signature can't serve production even if a key
// were ever shared. The reader builds them from its configured environment,
// never from the pointer's own field.
import { type Json, readJson } from "./json.ts";
import { type ProfileVersion, isProfileVersion } from "./profile.ts";

/** The largest stored version the reader looks at: the same bound the parser has (TON-0001). */
export { MAX_DOCUMENT_BYTES } from "./shape.ts";

/** The environments a signed record can be for: exactly these. */
export type SignedEnvironment = "local" | "staging" | "production";

export const VERSION_LABEL = "polyphony/tonic/version/v1";
export const POINTER_LABEL = "polyphony/tonic/current/v1";

/** The longest pointer text read: its four members need far less. */
export const MAX_POINTER_CHARS = 512;
/** An Ed25519 signature's length in bytes. */
export const SIGNATURE_BYTES = 64;

const KID_RE = /^[a-z0-9-]{1,32}$/;
const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function isSignedEnvironment(e: unknown): e is SignedEnvironment {
  return e === "local" || e === "staging" || e === "production";
}

/** Whether `kid` is a well-formed key id (`[a-z0-9-]{1,32}`). */
export function isKid(kid: unknown): kid is string {
  return typeof kid === "string" && KID_RE.test(kid);
}

function ascii(s: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(s);
}

/** What a version's signature covers: `polyphony/tonic/version/v1\n<environment>\n` then the canonical bytes. */
export function versionSigningInput(environment: SignedEnvironment, canonical: Uint8Array): Uint8Array<ArrayBuffer> {
  const head = ascii(`${VERSION_LABEL}\n${environment}\n`);
  const out = new Uint8Array(head.length + canonical.length);
  out.set(head, 0);
  out.set(canonical, head.length);
  return out;
}

/** What the current pointer's signature covers: `polyphony/tonic/current/v1\n<environment>\n<version>`. */
export function pointerSigningInput(environment: SignedEnvironment, version: ProfileVersion): Uint8Array<ArrayBuffer> {
  return ascii(`${POINTER_LABEL}\n${environment}\n${version}`);
}

/** Unpadded base64url of `bytes`. */
export function base64url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = Math.min(4, Math.ceil(((bytes.length - i) * 8) / 6));
    for (let k = 0; k < chars; k++) out += B64URL[(n >> (18 - 6 * k)) & 63];
  }
  return out;
}

/** Exactly `n` bytes from canonical unpadded base64url (its one spelling: unused bits zero), or undefined. */
export function bytesOfBase64url(s: string, n: number): Uint8Array<ArrayBuffer> | undefined {
  if (s.length !== Math.ceil((n * 8) / 6)) return undefined;
  const out = new Uint8Array(n + 1);
  let bits = 0;
  let acc = 0;
  let k = 0;
  for (const ch of s) {
    const v = B64URL.indexOf(ch);
    if (v < 0) return undefined;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[k++] = (acc >> bits) & 0xff;
    }
    acc &= (1 << bits) - 1;
  }
  if (k !== n || acc !== 0) return undefined;
  return out.slice(0, n);
}

export type Pointer = {
  readonly environment: SignedEnvironment;
  readonly version: ProfileVersion;
  readonly kid: string;
  readonly signature: Uint8Array<ArrayBuffer>;
};

export type VersionMeta = { readonly kid: string; readonly signature: Uint8Array<ArrayBuffer> };

/** Why a record is refused: a fixed rule word, never the value. */
export type RecordRule =
  | "wrong_type"
  | "too_large"
  | "malformed_json"
  | "too_deep"
  | "duplicate_key"
  | "forbidden_key"
  | "lone_surrogate"
  | "not_object"
  | "members"
  | "environment"
  | "version"
  | "kid"
  | "signature";

export type RecordRead<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly rule: RecordRule };

const POINTER_MEMBERS = ["environment", "kid", "signature", "version"];
const META_MEMBERS = ["kid", "signature"];

function exactly(keys: readonly string[], wanted: readonly string[]): boolean {
  return keys.length === wanted.length && [...keys].sort().every((k, i) => k === wanted[i]);
}

function signatureOf(v: unknown): Uint8Array<ArrayBuffer> | undefined {
  return typeof v === "string" ? bytesOfBase64url(v, SIGNATURE_BYTES) : undefined;
}

/**
 * The current pointer from its stored text: exactly `{environment, version,
 * kid, signature}`, read with the strict JSON reader (no duplicate or
 * prototype keys), each member checked. Nothing here says the signature is
 * good: the shell verifies it.
 */
export function parsePointer(text: unknown): RecordRead<Pointer> {
  if (typeof text !== "string") return { ok: false, rule: "wrong_type" };
  if (text.length > MAX_POINTER_CHARS) return { ok: false, rule: "too_large" };
  if (!text.isWellFormed()) return { ok: false, rule: "lone_surrogate" };
  const read = readJson(text, 2);
  if (!read.ok) return { ok: false, rule: read.error.rule };
  const v: Json = read.value;
  if (!(v instanceof Map)) return { ok: false, rule: "not_object" };
  if (!exactly([...v.keys()], POINTER_MEMBERS)) return { ok: false, rule: "members" };
  const environment = v.get("environment");
  if (!isSignedEnvironment(environment)) return { ok: false, rule: "environment" };
  const version = v.get("version");
  if (!isProfileVersion(version)) return { ok: false, rule: "version" };
  const kid = v.get("kid");
  if (!isKid(kid)) return { ok: false, rule: "kid" };
  const signature = signatureOf(v.get("signature"));
  if (signature === undefined) return { ok: false, rule: "signature" };
  return { ok: true, value: Object.freeze({ environment, version, kid, signature }) };
}

/** A version's KV metadata: exactly `{kid, signature}` on a plain object. */
export function parseVersionMeta(meta: unknown): RecordRead<VersionMeta> {
  if (meta === null || typeof meta !== "object" || Array.isArray(meta)) return { ok: false, rule: "not_object" };
  const proto: unknown = Object.getPrototypeOf(meta);
  if (proto !== Object.prototype && proto !== null) return { ok: false, rule: "not_object" };
  if (!exactly(Object.keys(meta), META_MEMBERS)) return { ok: false, rule: "members" };
  const { kid, signature: sig } = meta as Record<string, unknown>;
  if (!isKid(kid)) return { ok: false, rule: "kid" };
  const signature = signatureOf(sig);
  if (signature === undefined) return { ok: false, rule: "signature" };
  return { ok: true, value: Object.freeze({ kid, signature }) };
}

/** The pointer's stored text (TON-0003 writes it): members in a fixed order, the signature as base64url. */
export function pointerText(pointer: { environment: SignedEnvironment; version: ProfileVersion; kid: string; signature: Uint8Array }): string {
  return JSON.stringify({ environment: pointer.environment, version: pointer.version, kid: pointer.kid, signature: base64url(pointer.signature) });
}

/** A version's KV metadata (TON-0003 writes it). */
export function versionMeta(kid: string, signature: Uint8Array): { kid: string; signature: string } {
  return { kid, signature: base64url(signature) };
}
