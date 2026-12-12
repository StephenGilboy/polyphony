// FER-0003 PR 3 (D-267, D-268): the pure rules behind the sign-in form's
// Turnstile check and its limits. The form itself, with a fake siteverify
// and the Rate Limiting binding, is test/oauth/sign-in.test.ts.
import { describe, expect, it } from "vitest";
import { readSignInConfig } from "../../src/domain/sign_in/config.ts";
import { ipGroup, parseSignInLimits } from "../../src/domain/sign_in/limits.ts";
import { TURNSTILE_ACTION, TURNSTILE_FIELD, TURNSTILE_GRANTS_ACTION, isTestKey, turnstilePassed, turnstileTokenOf } from "../../src/domain/sign_in/turnstile.ts";
import { PRODUCTION_SECRET, SIGN_IN_LIMIT, TEST_SECRET, TEST_SITEKEY, fermataBindings } from "../fixtures/config.ts";

const HOST = "auth.example.test";
const strict = { kind: "strict" as const, hostname: HOST };
const testPair = { kind: "test-pair" as const };

describe("security: given a siteverify answer (security 1)", () => {
  it("then production passes only success for its own hostname and the sign-in action", () => {
    expect(turnstilePassed({ success: true, hostname: HOST, action: "sign-in" }, strict)).toBe(true);
    for (const bad of [
      { success: false, hostname: HOST, action: "sign-in" },
      { success: "true", hostname: HOST, action: "sign-in" },
      { success: true, hostname: "other.example.test", action: "sign-in" },
      { success: true, hostname: HOST, action: "contact" },
      { success: true, hostname: HOST },
      { success: true, hostname: "example.com" },
      null,
      "success",
      [],
    ]) {
      expect(turnstilePassed(bad, strict), JSON.stringify(bad)).toBe(false);
    }
  });

  it("then the Grants form's check passes only the grants action, and neither form's answer passes the other's check (FER-0005)", () => {
    const grants = { ...strict, action: TURNSTILE_GRANTS_ACTION };
    expect(turnstilePassed({ success: true, hostname: HOST, action: TURNSTILE_GRANTS_ACTION }, grants)).toBe(true);
    expect(turnstilePassed({ success: true, hostname: HOST, action: TURNSTILE_ACTION }, grants)).toBe(false);
    expect(turnstilePassed({ success: true, hostname: HOST, action: TURNSTILE_GRANTS_ACTION }, strict)).toBe(false);
    expect(turnstilePassed({ success: true, hostname: HOST }, grants)).toBe(false);
    expect(turnstilePassed({ success: true, hostname: "other.example.test", action: TURNSTILE_GRANTS_ACTION }, grants)).toBe(false);
  });

  it("then staging's test pair passes only the documented test answer (example.com, no action)", () => {
    expect(turnstilePassed({ success: true, hostname: "example.com" }, testPair)).toBe(true);
    expect(turnstilePassed({ success: true, hostname: HOST, action: "sign-in" }, testPair)).toBe(false);
    expect(turnstilePassed({ success: true, hostname: "example.com", action: "sign-in" }, testPair)).toBe(false);
    expect(turnstilePassed({ success: false, hostname: "example.com", "error-codes": ["timeout-or-duplicate"] }, testPair)).toBe(false);
  });
});

describe("given a form's Turnstile token", () => {
  const form = (...values: string[]) => new URLSearchParams(values.map((v) => [TURNSTILE_FIELD, v]));
  it("then exactly one, up to 2,048 characters, is taken; a missing, empty, doubled or longer one never reaches siteverify", () => {
    expect(turnstileTokenOf(form("XXXX.DUMMY.TOKEN.XXXX"))).toBe("XXXX.DUMMY.TOKEN.XXXX");
    expect(turnstileTokenOf(form("a".repeat(2048)))).toHaveLength(2048);
    for (const bad of [form(), form(""), form("a", "b"), form("a".repeat(2049))]) expect(turnstileTokenOf(bad)).toBeNull();
  });
});

describe("given a Turnstile key", () => {
  it("then Cloudflare's public test sitekeys and secrets are known as test keys, and other keys aren't", () => {
    for (const k of ["1x00000000000000000000AA", "2x00000000000000000000AB", "1x00000000000000000000BB", "2x00000000000000000000BB", "3x00000000000000000000FF", "1x0000000000000000000000000000000AA", "2x0000000000000000000000000000000AA", "3x0000000000000000000000000000000AA"]) {
      expect(isTestKey(k), k).toBe(true);
    }
    for (const k of ["0x4AAAAAAABkMYinukE8nzY", "0x4AAAAAAABkMYinukE8nzYS9xxxxxxxxxxxxxx", "1x00000000000000000000A", ""]) expect(isTestKey(k), k).toBe(false);
  });
});

describe("given the sign-in limits config (D-268)", () => {
  it("then exactly a per-email count and window, each in its bounds, is read", () => {
    expect(parseSignInLimits('{"per_email":{"count":3,"window_seconds":900}}')).toEqual({ perEmail: { count: 3, windowSeconds: 900 } });
    for (const bad of [
      undefined,
      "",
      "{",
      "[]",
      '{"per_email":{"count":0,"window_seconds":900}}',
      '{"per_email":{"count":3,"window_seconds":30}}',
      '{"per_email":{"count":3.5,"window_seconds":900}}',
      '{"per_email":{"count":"3","window_seconds":900}}',
      '{"per_email":{"count":3,"window_seconds":900,"extra":1}}',
      '{"per_email":{"count":3,"window_seconds":900},"per_ip":{}}',
    ]) {
      expect(parseSignInLimits(bad), String(bad)).toBeNull();
    }
  });
});

describe("given a client IP", () => {
  it("then it counts in its IPv4 /24 or IPv6 /56, and a missing or malformed one in one shared group", () => {
    expect(ipGroup("192.0.2.44")).toBe("v4:192.0.2");
    expect(ipGroup("192.0.2.200")).toBe(ipGroup("192.0.2.1"));
    expect(ipGroup("::ffff:192.0.2.9")).toBe("v4:192.0.2");
    expect(ipGroup("::FFFF:192.0.2.9")).toBe("v4:192.0.2");
    expect(ipGroup("::ffff:192.0.2.300")).toBe("none");
    expect(ipGroup("192.0.3.1")).not.toBe(ipGroup("192.0.2.1"));
    expect(ipGroup("2001:db8:1:2ab::7")).toBe("v6:2001:0db8:0001:02");
    expect(ipGroup("2001:db8:1:2ff:ffff::1")).toBe(ipGroup("2001:DB8:1:200::"));
    expect(ipGroup("2001:db8:1:300::1")).not.toBe(ipGroup("2001:db8:1:200::1"));
    for (const bad of [null, "", "256.1.1.1", "1.2.3", "::1::2", "2001:db8::g", "1:2:3:4:5:6:7:8:9", "not an ip"]) expect(ipGroup(bad), String(bad)).toBe("none");
  });
});

describe("security: given the sign-in settings (D-267, security 10)", () => {
  const settings = (env: "staging" | "production") => fermataBindings(env);
  it("then staging reads the test pair and checks the test answer; production reads real keys and checks its host strictly", () => {
    const staging = readSignInConfig(settings("staging"), "staging", HOST);
    expect(staging.ok && staging.value.check).toEqual({ kind: "test-pair" });
    const production = readSignInConfig(settings("production"), "production", HOST);
    expect(production.ok && production.value.check).toEqual({ kind: "strict", hostname: HOST });
    expect(production.ok && production.value.limits).toEqual({ perEmail: { count: SIGN_IN_LIMIT.count, windowSeconds: SIGN_IN_LIMIT.window_seconds } });
  });

  it("then a test key in production, a real key on staging, or a missing setting is named, never shown", () => {
    const named = (env: Record<string, unknown>, where: "staging" | "production") => {
      const r = readSignInConfig(env, where, HOST);
      return r.ok ? [] : [...r.problems];
    };
    expect(named({ ...settings("production"), TURNSTILE_SECRET: TEST_SECRET }, "production")).toEqual(["TURNSTILE_SECRET"]);
    expect(named({ ...settings("production"), TURNSTILE_SITEKEY: TEST_SITEKEY }, "production")).toEqual(["TURNSTILE_SITEKEY"]);
    expect(named({ ...settings("staging"), TURNSTILE_SECRET: PRODUCTION_SECRET }, "staging")).toEqual(["TURNSTILE_SECRET"]);
    expect(named({ ...settings("staging"), TURNSTILE_SITEKEY: undefined, FERMATA_SIGN_IN_LIMITS: "{}" }, "staging")).toEqual(["TURNSTILE_SITEKEY", "FERMATA_SIGN_IN_LIMITS"]);
  });
});
