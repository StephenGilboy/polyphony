// The backup code pepper and hash (FER-0008, D-36; threat model B9).
// OWNER_BACKUP_PEPPER is 32 random bytes in base64url, its own secret, so a
// leak of the Subject pepper or SIGN_IN_LINK_KEY tests no backup code. It
// is imported once per env as a non-extractable HMAC key. Absent or
// malformed, no backup code is ever found (fail closed): the guess still
// counts, so the answer is the same as a wrong code.
import { keyedHash } from "../oauth/link.ts";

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
