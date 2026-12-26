// The chat's test config (OVT-0005, OVT-0007): Cloudflare's public Turnstile
// test pair and a made-up session key, bound by the Workers pool (never in
// wrangler.jsonc, which wires the chat's Durable Object, limits and services
// at every level), as the deploy would fill each environment. Nobody's real keys.

/** Cloudflare's always-passing test sitekey and secret (its testing page). */
export const TEST_SITEKEY = "1x00000000000000000000AA";
export const TEST_SECRET = "1x0000000000000000000000000000000AA";
/** Shaped like production's Turnstile keys, and not test keys; built in parts so no scanner reads them as real. */
export const REAL_SHAPED_SITEKEY = ["0x4AAAAAAA", "Cfixture00000000"].join("");
export const REAL_SHAPED_SECRET = ["0x4AAAAAAA", "Cfixture-secret-0000000000"].join("");
/** 35 made-up bytes (a readable phrase), base64url, built here so no scanner reads it as a real key. */
export const TEST_SESSION_KEY = btoa("session-key-for-overture-chat-tests").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Made-up limits and caps for tests only; the real numbers are the deploy variable's (D-06, OVT-0007). */
export const SAMPLE_LIMITS = { message_chars: 500, history_turns: 6, history_chars: 2000, tool_result_chars: 4000, tool_calls: 3, output_tokens: 256 };
export const SAMPLE_CAPS = { "glm-flash": { requests: 1000, tokens: 50_000_000 }, "qwen-27b": { requests: 1000, tokens: 50_000_000 }, "deepseek-flash": { requests: 1000, tokens: 50_000_000 }, "nemotron-super": { requests: 1000, tokens: 50_000_000 } };

/** CHAT for tests, with `over` replacing any of its parts. */
export function chatVar(sitekey: string = TEST_SITEKEY, over: Record<string, unknown> = {}): string {
  return JSON.stringify({ turnstile_sitekey: sitekey, session_seconds: 1800, limits: SAMPLE_LIMITS, caps: SAMPLE_CAPS, ...over });
}

export const CHAT_SAMPLE = chatVar();

/** What each project's Workers pool binds for the chat, as the deploy fills that level: CHAT and the secrets wrangler.jsonc doesn't hold. */
export function chatBindings(environment: "local" | "staging" | "production" = "local"): Record<string, string> {
  // Staging's Turnstile secret is the committed test secret, a var in wrangler.jsonc (D-267).
  if (environment === "staging") return { CHAT: chatVar(TEST_SITEKEY), OVERTURE_CHAT_SESSION_KEY: TEST_SESSION_KEY };
  if (environment === "production") return { CHAT: chatVar(REAL_SHAPED_SITEKEY), CHAT_TURNSTILE_SECRET: REAL_SHAPED_SECRET, OVERTURE_CHAT_SESSION_KEY: TEST_SESSION_KEY };
  return { CHAT: CHAT_SAMPLE, CHAT_TURNSTILE_SECRET: TEST_SECRET, OVERTURE_CHAT_SESSION_KEY: TEST_SESSION_KEY };
}
