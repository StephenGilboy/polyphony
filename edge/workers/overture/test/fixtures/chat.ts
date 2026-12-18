// The chat's test config (OVT-0005): Cloudflare's public Turnstile test pair
// and a made-up session key, bound by the Workers pool to the local project
// only (never in wrangler.jsonc), with the pool's own ChatGuard and limit. Nobody's real keys.

/** Cloudflare's always-passing test sitekey and secret (its testing page). */
export const TEST_SITEKEY = "1x00000000000000000000AA";
export const TEST_SECRET = "1x0000000000000000000000000000000AA";
/** Shaped like production's Turnstile keys, and not test keys; built in parts so no scanner reads them as real. */
export const REAL_SHAPED_SITEKEY = ["0x4AAAAAAA", "Cfixture00000000"].join("");
export const REAL_SHAPED_SECRET = ["0x4AAAAAAA", "Cfixture-secret-0000000000"].join("");
/** 35 made-up bytes (a readable phrase), base64url, built here so no scanner reads it as a real key. */
export const TEST_SESSION_KEY = btoa("session-key-for-overture-chat-tests").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const CHAT_SAMPLE = JSON.stringify({ turnstile_sitekey: TEST_SITEKEY, session_seconds: 1800 });

/** What the local project's Workers pool binds for the chat's tests: CHAT and the two secrets. */
export function chatBindings(): Record<string, string> {
  return { CHAT: CHAT_SAMPLE, CHAT_TURNSTILE_SECRET: TEST_SECRET, OVERTURE_CHAT_SESSION_KEY: TEST_SESSION_KEY };
}

/** The chat's Durable Object and limit in the local project's Workers pool, as OVT-0007 will declare them in wrangler.jsonc. */
export function chatMiniflare() {
  return {
    durableObjects: { CHAT_GUARD: { className: "ChatGuard", useSQLite: true } },
    ratelimits: { CHAT_IP_LIMIT: { namespace_id: "7033000", simple: { limit: 1000, period: 60 as const } } },
  };
}
