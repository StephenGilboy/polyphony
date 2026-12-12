// What the sign-in form needs from config (FER-0003 PR 3, D-267, D-268):
// Turnstile's sitekey and secret, and the per-email limit. Pure. Production
// checks Turnstile strictly against its own host and refuses Cloudflare's
// public test keys; staging and local use the test pair and refuse a real
// key, so neither check ever meets the other's keys. A problem names the
// setting, never its value.
import { type SignInLimits, parseSignInLimits } from "./limits.ts";
import { type TurnstileCheck, isTestKey } from "./turnstile.ts";

export type SignInConfig = { readonly sitekey: string; readonly secret: string; readonly check: TurnstileCheck; readonly limits: SignInLimits };
export type SignInConfigRead = { readonly ok: true; readonly value: SignInConfig } | { readonly ok: false; readonly problems: readonly string[] };

const KEY = /^[0-9A-Za-z_-]{20,64}$/;

/** Reads the sign-in settings for `environment`, whose pages are served on `host`. */
export function readSignInConfig(env: Readonly<Record<string, unknown>>, environment: "local" | "staging" | "production", host: string): SignInConfigRead {
  const problems: string[] = [];
  const wantTest = environment !== "production";
  const key = (name: string): string | null => {
    const v = env[name];
    if (typeof v !== "string" || !KEY.test(v) || isTestKey(v) !== wantTest) {
      problems.push(name);
      return null;
    }
    return v;
  };
  const sitekey = key("TURNSTILE_SITEKEY");
  const secret = key("TURNSTILE_SECRET");
  const limits = parseSignInLimits(env["FERMATA_SIGN_IN_LIMITS"]);
  if (limits === null) problems.push("FERMATA_SIGN_IN_LIMITS");
  if (sitekey === null || secret === null || limits === null) return { ok: false, problems };
  const check: TurnstileCheck = wantTest ? { kind: "test-pair" } : { kind: "strict", hostname: host };
  return { ok: true, value: Object.freeze({ sitekey, secret, check, limits }) };
}
