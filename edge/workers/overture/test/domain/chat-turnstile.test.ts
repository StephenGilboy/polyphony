// OVT-0005 security 3 and 4: the chat's Turnstile check. Production checks
// the hostname and the chat's action strictly; local and staging take only
// Cloudflare's test answer. Anything unexpected fails.
import { describe, expect, it } from "vitest";
import { CHAT_TURNSTILE_ACTION, isTestKey, sessionTokenOf, turnstilePassed } from "../../src/domain/chat/turnstile.ts";
import { REAL_SHAPED_SECRET, REAL_SHAPED_SITEKEY, TEST_SECRET, TEST_SITEKEY } from "../fixtures/chat.ts";

const strict = { kind: "strict", hostname: "example.net" } as const;

describe("given a siteverify answer in production", () => {
  it("then a success for this host and the chat's action passes", () => {
    expect(CHAT_TURNSTILE_ACTION).toBe("chat");
    expect(turnstilePassed({ success: true, hostname: "example.net", action: "chat" }, strict)).toBe(true);
  });

  it.each([
    ["another hostname", { success: true, hostname: "evil.example", action: "chat" }],
    ["a subdomain", { success: true, hostname: "www.example.net", action: "chat" }],
    ["another action", { success: true, hostname: "example.net", action: "sign-in" }],
    ["no action", { success: true, hostname: "example.net" }],
    ["the test answer", { success: true, hostname: "example.com" }],
    ["a failure", { success: false, hostname: "example.net", action: "chat" }],
    ["success as a string", { success: "true", hostname: "example.net", action: "chat" }],
    ["null", null],
    ["a string", "ok"],
  ])("security: then %s fails", (_label, answer) => {
    expect(turnstilePassed(answer, strict)).toBe(false);
  });
});

describe("given a siteverify answer on local or staging (the test pair)", () => {
  it("then only Cloudflare's test answer passes", () => {
    expect(turnstilePassed({ success: true, hostname: "example.com" }, { kind: "test-pair" })).toBe(true);
    expect(turnstilePassed({ success: true, hostname: "example.com", action: "" }, { kind: "test-pair" })).toBe(true);
    expect(turnstilePassed({ success: true, hostname: "example.com", action: "chat" }, { kind: "test-pair" })).toBe(false);
    expect(turnstilePassed({ success: true, hostname: "example.net" }, { kind: "test-pair" })).toBe(false);
    expect(turnstilePassed({ success: false, hostname: "example.com" }, { kind: "test-pair" })).toBe(false);
  });
});

describe("given Turnstile keys", () => {
  it("then Cloudflare's public test keys are known, and production-shaped keys aren't", () => {
    expect(isTestKey(TEST_SITEKEY)).toBe(true);
    expect(isTestKey(TEST_SECRET)).toBe(true);
    expect(isTestKey(REAL_SHAPED_SITEKEY)).toBe(false);
    expect(isTestKey(REAL_SHAPED_SECRET)).toBe(false);
  });
});

describe("given a session request's body", () => {
  it("then only an object holding exactly one token of 1 to 2,048 characters is read", () => {
    expect(sessionTokenOf({ turnstile: "t" })).toBe("t");
    expect(sessionTokenOf({ turnstile: "x".repeat(2048) })).toBe("x".repeat(2048));
    for (const body of [undefined, null, "t", ["t"], {}, { turnstile: "" }, { turnstile: "x".repeat(2049) }, { turnstile: 1 }, { turnstile: "t", other: 1 }, { token: "t" }]) expect(sessionTokenOf(body)).toBeNull();
  });
});
