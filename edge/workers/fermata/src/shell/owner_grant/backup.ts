// The backup code pepper and hash (FER-0008, D-36; threat model B9).
// OWNER_BACKUP_PEPPER is 32 random bytes in base64url, its own secret, so a
// leak of the Subject pepper or SIGN_IN_LINK_KEY tests no backup code. It
// is imported once per env as a non-extractable HMAC key. Absent or
// malformed, no backup code is ever found (fail closed): the guess still
// counts, so the answer is the same as a wrong code.
import { BACKUP_SET_SIZE } from "@polyphony/counterpoint";
import { backupCodeFrom } from "../../domain/owner_backup/set.ts";
import { keyedHash } from "../oauth/link.ts";
import { type D1Database, type Stored, anyBackupHashStored } from "../storage/index.ts";

const PEPPER = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const DOMAIN = "polyphony/owner-backup/v1\0";
const keys = new WeakMap<object, Promise<CryptoKey | null>>();

function bytesOf(base64url: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

/** The pepper as a key, once per env object; null when it is absent or not 32 bytes of base64url. */
export function ownerBackupKeyFrom(env: Readonly<Record<string, unknown>>): Promise<CryptoKey | null> {
  let k = keys.get(env);
  if (k === undefined) {
    const pepper = env["OWNER_BACKUP_PEPPER"];
    k =
      typeof pepper === "string" && PEPPER.test(pepper)
        ? crypto.subtle.importKey("raw", bytesOf(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]).catch((): null => null)
        : Promise.resolve(null);
    keys.set(env, k);
  }
  return k;
}

/** A normalised backup code's stored form: HMAC-SHA-256 under the pepper, domain-separated, as 64 lower-case hex. */
export function backupCodeHash(key: CryptoKey, normalised: string): Promise<string> {
  return keyedHash(key, `${DOMAIN}${normalised}`);
}

/** Draws n random bytes; tests pass their own. */
export type Draw = (n: number) => Uint8Array;

const randomBytes: Draw = (n) => crypto.getRandomValues(new Uint8Array(n));

/** Ten bytes a code: 80 bits (D-36). */
const CODE_BYTES = 10;

/** How many times a set is drawn before giving up: a stored or repeated code is about 2^-73 a set, so a second draw is already a sign of a broken source. */
const DRAWS = 3;

/** A drawn set: the codes as shown once, and their stored forms. */
export interface DrawnSet {
  readonly shown: readonly string[];
  readonly hashes: readonly string[];
}

/**
 * Draws a new set of BACKUP_SET_SIZE codes and hashes them. code_hash is
 * the key across every set (PR 2 code review note 3), so a set holding a
 * repeated code or one already stored is drawn again, up to DRAWS times;
 * then null. A failed read is a failure, never a set.
 */
export async function drawBackupSet(db: D1Database, key: CryptoKey, draw: Draw = randomBytes): Promise<Stored<DrawnSet | null>> {
  for (let i = 0; i < DRAWS; i++) {
    const codes = Array.from({ length: BACKUP_SET_SIZE }, () => backupCodeFrom(draw(CODE_BYTES)));
    if (codes.some((c) => c === null)) continue;
    const made = codes as { readonly normal: string; readonly shown: string }[];
    if (new Set(made.map((c) => c.normal)).size !== made.length) continue;
    const hashes = await Promise.all(made.map((c) => backupCodeHash(key, c.normal)));
    const taken = await anyBackupHashStored(db, hashes);
    if (!taken.ok) return taken;
    if (!taken.value) return { ok: true, value: Object.freeze({ shown: Object.freeze(made.map((c) => c.shown)), hashes: Object.freeze(hashes) }) };
  }
  return { ok: true, value: null };
}
