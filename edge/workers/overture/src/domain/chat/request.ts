// The gate every chat route runs first (OVT-0005 PR 1). Pure. A chat route
// takes only a same-origin POST of JSON over https, of a bounded size, so a
// cross-site form, a text/plain "simple request" or a flood of bytes is
// refused before anything is parsed, counted or sent anywhere.

export type GateRefusal = "method" | "origin" | "content-type" | "too-large";
export type Gate = { readonly ok: true } | { readonly ok: false; readonly refusal: GateRefusal };

/** The content types a chat route takes: JSON, with UTF-8 named or not. Compared whole, lower case. */
const JSON_TYPES = new Set(["application/json", "application/json; charset=utf-8", "application/json;charset=utf-8"]);

export interface GateInput {
  readonly method: string;
  readonly protocol: string;
  readonly origin: string | null;
  readonly contentType: string | null;
  readonly contentLength: string | null;
}

/** Whether a request may reach a chat route whose body is at most `maxBytes`; `siteOrigin` is the configured https origin. */
export function gate(input: GateInput, siteOrigin: string, maxBytes: number): Gate {
  if (input.method !== "POST") return { ok: false, refusal: "method" };
  if (input.protocol !== "https:" || input.origin === null || input.origin !== siteOrigin) return { ok: false, refusal: "origin" };
  if (input.contentType === null || !JSON_TYPES.has(input.contentType.trim().toLowerCase())) return { ok: false, refusal: "content-type" };
  if (input.contentLength !== null) {
    if (!/^[0-9]{1,15}$/.test(input.contentLength)) return { ok: false, refusal: "too-large" };
    if (Number(input.contentLength) > maxBytes) return { ok: false, refusal: "too-large" };
  }
  return { ok: true };
}

/** The bytes a session request may carry: one Turnstile token and its JSON. */
export const SESSION_BODY_MAX = 4096;

/**
 * The bytes a turn request may carry before its own limits apply: room for
 * the largest sound message and history (limits.ts, 72,000 code points) as
 * the page sends them, UTF-8 at up to 4 bytes a code point, with the JSON
 * around them. A body that escapes every character can be longer, and is
 * refused as too long.
 */
export const TURN_BODY_MAX = 512 * 1024;

/** A JSON body as text, or null when it isn't valid UTF-8 or valid JSON. */
export function parseJson(bytes: Uint8Array): unknown {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
