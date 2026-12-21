// The chat session cookie (OVT-0005 PR 1, D-84). Pure: its name, its
// attributes, and the shape of its value, `v1.<id>.<expiry>.<mac>`, where
// the id is 16 random bytes and the mac an HMAC-SHA-256 over
// `v1.<id>.<expiry>` (both base64url, no padding), the expiry whole Unix
// seconds. The shell signs and checks the mac; nothing here holds a key.
// `__Host-` binds it to this host over https with Path=/; SameSite=Strict
// keeps it off every cross-site request; it is never renewed, so a session
// ends at its expiry and Turnstile is asked for again.
//
// Both base64url parts must be canonical (FU-833): 16 bytes leave 4 unused
// bits in the id's last character and 32 bytes leave 2 in the mac's, and
// `atob` ignores them, so without the last-character class each mac had
// four spellings that verify. Only the spelling the Worker issued is read.

export const SESSION_COOKIE = "__Host-overture-chat";
const ID = /^[A-Za-z0-9_-]{21}[AQgw]$/;
const MAC = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const EXPIRY = /^[1-9][0-9]{0,11}$/;

export interface ChatSession {
  readonly id: string;
  readonly expiry: number;
  /** What the mac covers. */
  readonly signed: string;
  readonly mac: string;
}

/** What the mac covers for a session `id` ending at `expiry`. */
export function signedPart(id: string, expiry: number): string {
  return `v1.${id}.${expiry}`;
}

/** The Set-Cookie value for a session whose cookie value is `value`, living `maxAge` seconds. */
export function setCookie(value: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}

/** The session cookie a Cookie header carries, or null: exactly one of that name, well formed. */
export function sessionCookieOf(header: string | null): ChatSession | null {
  if (header === null) return null;
  const values = header
    .split(";")
    .map((p) => p.trim())
    .filter((p) => p.startsWith(`${SESSION_COOKIE}=`))
    .map((p) => p.slice(SESSION_COOKIE.length + 1));
  if (values.length !== 1) return null;
  const parts = (values[0] ?? "").split(".");
  if (parts.length !== 4) return null;
  const [version, id, expiry, mac] = parts as [string, string, string, string];
  if (version !== "v1" || !ID.test(id) || !EXPIRY.test(expiry) || !MAC.test(mac)) return null;
  return { id, expiry: Number(expiry), signed: signedPart(id, Number(expiry)), mac };
}

/** Whether a session ending at `expiry` is still live at `now` (both Unix seconds). */
export function sessionLive(expiry: number, now: number): boolean {
  return now < expiry;
}
