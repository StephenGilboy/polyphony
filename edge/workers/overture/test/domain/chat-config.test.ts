// OVT-0005: Turnstile, the session key and the chat's bindings come from
// config and secrets; anything missing or malformed makes every chat route
// unavailable (by name, never by value). D-267: a test key outside local
// and staging, or a real key on staging, is refused.
import { describe, expect, it } from "vitest";
import { parseChatConfig } from "../../src/domain/chat/config.ts";
import { CHAT_SAMPLE, REAL_SHAPED_SECRET, REAL_SHAPED_SITEKEY, TEST_SECRET, TEST_SESSION_KEY } from "../fixtures/chat.ts";

const guard = { getByName: () => ({}) };
const limit = { limit: async () => ({ success: true }) };
const base = { POLYPHONY_ENVIRONMENT: "staging", CHAT: CHAT_SAMPLE, CHAT_TURNSTILE_SECRET: TEST_SECRET, OVERTURE_CHAT_SESSION_KEY: TEST_SESSION_KEY, CHAT_GUARD: guard, CHAT_IP_LIMIT: limit };
const production = { ...base, POLYPHONY_ENVIRONMENT: "production", CHAT: JSON.stringify({ turnstile_sitekey: REAL_SHAPED_SITEKEY, session_seconds: 1800 }), CHAT_TURNSTILE_SECRET: REAL_SHAPED_SECRET };
const parse = (env: Record<string, unknown>) => parseChatConfig(env, "https://example.net");
const keysOf = (env: Record<string, unknown>) => {
  const r = parse(env);
  return r.ok ? [] : r.keys;
};

describe("given the chat's config", () => {
  it("then staging with the test pair runs the test-pair check", () => {
    const r = parse(base);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.chat.check).toEqual({ kind: "test-pair" });
      expect(r.chat.sessionSeconds).toBe(1800);
      expect(r.chat.sessionKey.byteLength).toBeGreaterThanOrEqual(32);
    }
  });

  it("then production with real keys runs the strict check for the site's hostname", () => {
    const r = parse(production);
    expect(r.ok && r.chat.check).toEqual({ kind: "strict", hostname: "example.net" });
  });

  it.each(["POLYPHONY_ENVIRONMENT", "CHAT", "CHAT_TURNSTILE_SECRET", "OVERTURE_CHAT_SESSION_KEY", "CHAT_GUARD", "CHAT_IP_LIMIT"])("then without %s the chat is unavailable, naming it", (key) => {
    const env: Record<string, unknown> = { ...base };
    delete env[key];
    expect(keysOf(env)).toContain(key);
  });

  it.each([
    ["CHAT", "not json"],
    ["CHAT", JSON.stringify({ turnstile_sitekey: "1x00000000000000000000AA" })],
    ["CHAT", JSON.stringify({ turnstile_sitekey: "1x00000000000000000000AA", session_seconds: 59 })],
    ["CHAT", JSON.stringify({ turnstile_sitekey: "1x00000000000000000000AA", session_seconds: 86_401 })],
    ["CHAT", JSON.stringify({ turnstile_sitekey: "1x00000000000000000000AA", session_seconds: 1800.5 })],
    ["CHAT", JSON.stringify({ turnstile_sitekey: "1x00000000000000000000AA", session_seconds: 1800, extra: 1 })],
    ["OVERTURE_CHAT_SESSION_KEY", "too-short"],
    ["OVERTURE_CHAT_SESSION_KEY", `${TEST_SESSION_KEY}+/`],
    ["CHAT_GUARD", {}],
    ["CHAT_IP_LIMIT", { limit: 1 }],
    ["POLYPHONY_ENVIRONMENT", "dev"],
  ])("then a malformed %s makes the chat unavailable", (key, value) => {
    expect(keysOf({ ...base, [key]: value })).toContain(key);
  });

  it("security: then a Turnstile test key in production is refused (D-267)", () => {
    expect(keysOf({ ...production, CHAT: CHAT_SAMPLE })).toEqual(["CHAT"]);
    expect(keysOf({ ...production, CHAT_TURNSTILE_SECRET: TEST_SECRET })).toEqual(["CHAT_TURNSTILE_SECRET"]);
  });

  it("security: then a real key on staging or local is refused (D-267)", () => {
    for (const environment of ["staging", "local"]) {
      expect(keysOf({ ...production, POLYPHONY_ENVIRONMENT: environment })).toEqual(["CHAT", "CHAT_TURNSTILE_SECRET"]);
    }
  });

  it("then what it reports is key names, never values", () => {
    const r = parse({ ...base, OVERTURE_CHAT_SESSION_KEY: "short-secret-value" });
    expect(JSON.stringify(r)).not.toContain("short-secret-value");
  });
});
