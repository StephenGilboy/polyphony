// The chat's keys (OVT-0005 PR 1). Two HMAC-SHA-256 keys are derived from
// the one session-key secret with HKDF, labelled `cookie` and `ip`, so each
// key has one job: one signs session cookies, the other turns a network
// into a limit key no one can read an address back out of. Derived once
// per parsed config (one per env object) and kept for the isolate's life.

export interface ChatKeys {
  readonly cookie: CryptoKey;
  readonly ip: CryptoKey;
}

const cache = new WeakMap<Uint8Array<ArrayBuffer>, Promise<ChatKeys>>();
const INFO_PREFIX = "polyphony overture chat ";

async function derive(base: CryptoKey, label: string): Promise<CryptoKey> {
  const info = new TextEncoder().encode(INFO_PREFIX + label);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info }, base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign", "verify"]);
}

/** The chat's two keys for `secret`'s bytes. */
export function chatKeys(secret: Uint8Array<ArrayBuffer>): Promise<ChatKeys> {
  const known = cache.get(secret);
  if (known !== undefined) return known;
  const made = (async () => {
    const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
    return { cookie: await derive(base, "cookie"), ip: await derive(base, "ip") };
  })();
  made.catch(() => cache.delete(secret));
  cache.set(secret, made);
  return made;
}

export function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** The base64url HMAC of `text` under `key`. */
export async function mac(key: CryptoKey, text: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text))));
}

/** Whether `tag` is the HMAC of `text` under `key`, compared in constant time by Web Crypto. */
export async function macValid(key: CryptoKey, text: string, tag: string): Promise<boolean> {
  return crypto.subtle.verify("HMAC", key, fromBase64url(tag), new TextEncoder().encode(text));
}

/** The lower-case hex SHA-256 of `text`. */
export async function sha256Hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}
