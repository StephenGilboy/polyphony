// The chat's config (OVT-0005 PR 1, limits and caps PR 2). Pure. The chat
// runs only when all of it is there and sound: the CHAT deploy variable (the
// widget's sitekey, the session's length, the limits and each callable
// model's daily cap, limits.ts), the two secrets (Turnstile's secret and the
// session key) and the bindings it needs. Anything missing or malformed
// makes every chat route answer `unavailable`; the pages don't depend on
// any of it. D-267: Cloudflare's public test keys pass anyone's Turnstile,
// so production refuses them, and staging and local take only them (the
// test pair), so the two checks never meet the wrong keys.
import { type Caps, type ChatLimits, parseCaps, parseLimits } from "./limits.ts";
import { type TurnstileCheck, isTestKey } from "./turnstile.ts";

export const CHAT_CONFIG_KEYS = ["POLYPHONY_ENVIRONMENT", "CHAT", "CHAT_TURNSTILE_SECRET", "OVERTURE_CHAT_SESSION_KEY", "CHAT_GUARD", "CHAT_IP_LIMIT", "CHAT_SESSION_LIMIT"] as const;
export type ChatConfigKey = (typeof CHAT_CONFIG_KEYS)[number];

export interface ChatConfig {
  readonly sitekey: string;
  readonly secret: string;
  /** The session key's bytes, at least 32; the shell derives one key per job from it. */
  readonly sessionKey: Uint8Array<ArrayBuffer>;
  readonly sessionSeconds: number;
  readonly check: TurnstileCheck;
  readonly limits: ChatLimits;
  readonly caps: Caps;
}

export type ChatConfigResult = { readonly ok: true; readonly chat: ChatConfig } | { readonly ok: false; readonly keys: readonly ChatConfigKey[] };

/** Sound bounds for a session's length, in seconds: a minute to a day. The deploy variable sets the length, and the deploy checks it against these (OVT-0007). */
export const SESSION_SECONDS = { min: 60, max: 86_400 } as const;
const KEY_TEXT = /^[A-Za-z0-9_-]{43,128}$/;
const SITEKEY = /^[0-9A-Za-z_-]{1,64}$/;

function base64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

function chatVar(v: unknown): { sitekey: string; sessionSeconds: number; limits: ChatLimits; caps: Caps } | null {
  if (typeof v !== "string") return null;
  let j: unknown;
  try {
    j = JSON.parse(v);
  } catch {
    return null;
  }
  if (j === null || typeof j !== "object" || Array.isArray(j)) return null;
  const o = j as Record<string, unknown>;
  const keys = Object.keys(o).sort();
  if (keys.join(",") !== "caps,limits,session_seconds,turnstile_sitekey") return null;
  const sitekey = o["turnstile_sitekey"];
  const seconds = o["session_seconds"];
  if (typeof sitekey !== "string" || !SITEKEY.test(sitekey)) return null;
  if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < SESSION_SECONDS.min || seconds > SESSION_SECONDS.max) return null;
  const limits = parseLimits(o["limits"]);
  const caps = parseCaps(o["caps"]);
  if (limits === null || caps === null) return null;
  return { sitekey, sessionSeconds: seconds, limits, caps };
}

function binding(v: unknown, method: string): boolean {
  return v !== null && typeof v === "object" && typeof (v as Record<string, unknown>)[method] === "function";
}

/** The chat's config from the Worker's env, for a site at `siteOrigin`, or the names (never the values) of what is wrong. */
export function parseChatConfig(env: Readonly<Record<string, unknown>>, siteOrigin: string): ChatConfigResult {
  const problems: ChatConfigKey[] = [];
  const environment = env["POLYPHONY_ENVIRONMENT"];
  if (environment !== "local" && environment !== "staging" && environment !== "production") problems.push("POLYPHONY_ENVIRONMENT");
  const testPair = environment !== "production";
  const v = chatVar(env["CHAT"]);
  // D-267: the sitekey must match the environment's kind of key.
  if (v === null || isTestKey(v.sitekey) !== testPair) problems.push("CHAT");
  const secret = env["CHAT_TURNSTILE_SECRET"];
  if (typeof secret !== "string" || secret.length < 1 || secret.length > 128 || isTestKey(secret) !== testPair) problems.push("CHAT_TURNSTILE_SECRET");
  const key = env["OVERTURE_CHAT_SESSION_KEY"];
  if (typeof key !== "string" || !KEY_TEXT.test(key)) problems.push("OVERTURE_CHAT_SESSION_KEY");
  if (!binding(env["CHAT_GUARD"], "getByName")) problems.push("CHAT_GUARD");
  if (!binding(env["CHAT_IP_LIMIT"], "limit")) problems.push("CHAT_IP_LIMIT");
  if (!binding(env["CHAT_SESSION_LIMIT"], "limit")) problems.push("CHAT_SESSION_LIMIT");
  if (problems.length > 0 || v === null || typeof secret !== "string" || typeof key !== "string") return { ok: false, keys: problems };
  const check: TurnstileCheck = testPair ? { kind: "test-pair" } : { kind: "strict", hostname: new URL(siteOrigin).hostname };
  return { ok: true, chat: { sitekey: v.sitekey, secret, sessionKey: base64url(key), sessionSeconds: v.sessionSeconds, check, limits: v.limits, caps: v.caps } };
}
