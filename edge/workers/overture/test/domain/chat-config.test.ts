// OVT-0005: Turnstile, the session key and the chat's bindings come from
// config and secrets; anything missing or malformed makes every chat route
// unavailable (by name, never by value). D-267: a test key outside local
// and staging, or a real key on staging, is refused.
import { describe, expect, it } from "vitest";
import { parseChatConfig } from "../../src/domain/chat/config.ts";
import { CHAT_SAMPLE, REAL_SHAPED_SECRET, REAL_SHAPED_SITEKEY, SAMPLE_CAPS, SAMPLE_LIMITS, TEST_SECRET, TEST_SESSION_KEY, chatVar } from "../fixtures/chat.ts";

const guard = { getByName: () => ({}) };
const limit = { limit: async () => ({ success: true }) };
const base = { POLYPHONY_ENVIRONMENT: "staging", CHAT: CHAT_SAMPLE, CHAT_TURNSTILE_SECRET: TEST_SECRET, OVERTURE_CHAT_SESSION_KEY: TEST_SESSION_KEY, CHAT_GUARD: guard, CHAT_IP_LIMIT: limit, CHAT_SESSION_LIMIT: limit };
const production = { ...base, POLYPHONY_ENVIRONMENT: "production", CHAT: chatVar(REAL_SHAPED_SITEKEY), CHAT_TURNSTILE_SECRET: REAL_SHAPED_SECRET };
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

  it.each(["POLYPHONY_ENVIRONMENT", "CHAT", "CHAT_TURNSTILE_SECRET", "OVERTURE_CHAT_SESSION_KEY", "CHAT_GUARD", "CHAT_IP_LIMIT", "CHAT_SESSION_LIMIT"])("then without %s the chat is unavailable, naming it", (key) => {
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
    ["CHAT", chatVar(undefined, { extra: 1 })],
    ["CHAT", chatVar(undefined, { session_seconds: 59 })],
    ["CHAT", chatVar(undefined, { limits: undefined })],
    ["CHAT", chatVar(undefined, { caps: undefined })],
    ["CHAT_SESSION_LIMIT", {}],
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

describe("given the chat's limits and caps in CHAT (OVT-0005 PR 2)", () => {
  it("then they are read into the config", () => {
    const r = parse(base);
    expect(r.ok && r.chat.limits).toEqual({ messageChars: 500, historyTurns: 6, historyChars: 2000, toolResultChars: 4000, toolCalls: 3, outputTokens: 256 });
    expect(r.ok && r.chat.caps["qwen-27b"]).toEqual({ requests: 1000, tokens: 50_000_000 });
  });

  it("then a parked model's cap is accepted and dropped, and CHAT without it is sound too (FU-829)", () => {
    const withParked = parse(base);
    expect(withParked.ok && Object.keys(withParked.chat.caps)).toEqual(["qwen-27b", "deepseek-flash"]);
    const without = parse({ ...base, CHAT: chatVar(undefined, { caps: { "qwen-27b": SAMPLE_CAPS["qwen-27b"], "deepseek-flash": SAMPLE_CAPS["deepseek-flash"] } }) });
    expect(without.ok && Object.keys(without.chat.caps)).toEqual(["qwen-27b", "deepseek-flash"]);
  });

  it.each([
    ["a limit missing", { limits: { ...SAMPLE_LIMITS, tool_calls: undefined } }],
    ["an extra limit", { limits: { ...SAMPLE_LIMITS, extra: 1 } }],
    ["a limit of zero characters", { limits: { ...SAMPLE_LIMITS, message_chars: 0 } }],
    ["a limit past its sound range", { limits: { ...SAMPLE_LIMITS, output_tokens: 1_000_000 } }],
    ["a fractional limit", { limits: { ...SAMPLE_LIMITS, history_turns: 2.5 } }],
    ["a limit as text", { limits: { ...SAMPLE_LIMITS, tool_calls: "3" } }],
    ["the default model without a cap", { caps: { ...SAMPLE_CAPS, "qwen-27b": undefined } }],
    ["the backup model without a cap", { caps: { ...SAMPLE_CAPS, "deepseek-flash": undefined } }],
    ["a parked model's cap out of range (FU-829)", { caps: { ...SAMPLE_CAPS, "nemotron-super": { requests: -1, tokens: 1 } } }],
    ["a cap for a model that isn't callable", { caps: { ...SAMPLE_CAPS, claude: { requests: 1, tokens: 1 } } }],
    ["a negative cap", { caps: { ...SAMPLE_CAPS, "qwen-27b": { requests: -1, tokens: 1 } } }],
    ["a cap without tokens", { caps: { ...SAMPLE_CAPS, "qwen-27b": { requests: 1 } } }],
  ])("security: then %s makes the chat unavailable, naming CHAT", (_label, over) => {
    expect(keysOf({ ...base, CHAT: chatVar(undefined, over) })).toEqual(["CHAT"]);
  });
});
