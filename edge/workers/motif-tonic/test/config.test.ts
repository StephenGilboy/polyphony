// The call rules and configuration every Motif shares (from the Motif
// template), as Tonic takes them (TON-0002): production served, a 4 KiB
// bound, the Unavailable answer and the frame. Pure domain functions.
import { OTHER_TEST_KEY, TEST_KEY, bytesOfHex } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import {
  INVALID_ARGUMENTS,
  MAX_ARGS_BYTES,
  NOT_FOUND,
  REFUSAL,
  UNAVAILABLE,
  argsObject,
  callShapeOk,
  authorizationRefusal,
  claimsRefusal,
  isListedTool,
  unavailableFor,
  utf8Length,
} from "../src/domain/call.ts";
import { environmentOf, key32, parseIssuer, parseKeyConfig, parseTonicFrame, serves } from "../src/domain/config.ts";
import { FRAME } from "./fixtures/config.ts";

const good = { kty: "OKP", crv: "Ed25519", kid: TEST_KEY.kid, x: TEST_KEY.jwk.x };
const other = { kty: "OKP", crv: "Ed25519", kid: OTHER_TEST_KEY.kid, x: OTHER_TEST_KEY.jwk.x };
const set = (...keys: unknown[]) => JSON.stringify({ keys });

describe("security: serves (an allow-list of environments)", () => {
  it("serves exactly local, staging and production (production is held from deploys, FU-401)", () => {
    expect(serves("local")).toBe(true);
    expect(serves("staging")).toBe(true);
    expect(serves("production")).toBe(true);
    expect(environmentOf("production")).toBe("production");
    expect(environmentOf("prod")).toBeUndefined();
  });

  it.each([["prod"], [undefined], [""], ["Production"], ["STAGING"], ["Local"], [" staging"], ["staging "], ["staging\n"], [null], [1]])(
    "refuses %j",
    (value) => {
      expect(serves(value)).toBe(false);
    },
  );
});

describe("parseKeyConfig: a JWK Set of Ed25519 public keys", () => {
  it("reads a good set into key ids and the 32 public key bytes", () => {
    const r = parseKeyConfig(set(good, other));
    expect(r).toEqual({
      ok: true,
      value: [
        { kid: TEST_KEY.kid, publicKey: bytesOfHex(TEST_KEY.publicKeyHex) },
        { kid: OTHER_TEST_KEY.kid, publicKey: bytesOfHex(OTHER_TEST_KEY.publicKeyHex) },
      ],
    });
  });

  it.each<[string, unknown, string]>([
    ["no value", undefined, "missing-keys"],
    ["an empty value", "", "missing-keys"],
    ["not JSON", "keys", "malformed-keys"],
    ["a bare list", JSON.stringify([good]), "malformed-keys"],
    ["another top-level member", JSON.stringify({ keys: [good], extra: 1 }), "malformed-keys"],
    ["an empty set", set(), "empty-key-set"],
    ["a key that isn't an object", set("x"), "malformed-keys"],
    ["an alg member", set({ ...good, alg: "EdDSA" }), "unexpected-member"],
    ["a use member", set({ ...good, use: "sig" }), "unexpected-member"],
    ["another key type", set({ ...good, kty: "EC" }), "not-ed25519"],
    ["X25519", set({ ...good, crv: "X25519" }), "not-ed25519"],
    ["Ed448", set({ ...good, crv: "Ed448" }), "not-ed25519"],
    ["no kid", set({ kty: "OKP", crv: "Ed25519", x: good.x }), "bad-kid"],
    ["an upper-case kid", set({ ...good, kid: "Test-1" }), "bad-kid"],
    ["a kid with a control character", set({ ...good, kid: "test\n1" }), "bad-kid"],
    ["a 33-character kid", set({ ...good, kid: "a".repeat(33) }), "bad-kid"],
    ["a 31-byte x", set({ ...good, x: good.x.slice(0, 41) }), "bad-public-key"],
    ["a padded x", set({ ...good, x: `${good.x}=` }), "bad-public-key"],
    ["a standard-base64 x", set({ ...good, x: good.x.replaceAll("_", "/") }), "bad-public-key"],
    ["a lone surrogate", `{"keys":[{"kty":"OKP","crv":"Ed25519","kid":"a","x":"\ud800"}]}`, "malformed-keys"],
  ])("refuses %s", (_name, text, problem) => {
    expect(parseKeyConfig(text)).toEqual({ ok: false, problem });
  });
});

describe("security: a verifying-key configuration holding a private key member", () => {
  it("is refused whole, whichever key holds it", () => {
    expect(parseKeyConfig(set(good, { ...other, d: OTHER_TEST_KEY.jwk.d }))).toEqual({ ok: false, problem: "private-key-member" });
    expect(parseKeyConfig(set({ ...good, d: TEST_KEY.jwk.d }))).toEqual({ ok: false, problem: "private-key-member" });
  });
});

describe("security: a verifying-key configuration that lists the same kid twice", () => {
  it("is refused whole, so a second key can't shadow the first", () => {
    expect(parseKeyConfig(set(good, { ...other, kid: good.kid }))).toEqual({ ok: false, problem: "duplicate-kid" });
  });
});

describe("key32 and parseIssuer", () => {
  it("decodes canonical unpadded base64url of 32 bytes only", () => {
    expect(key32(TEST_KEY.jwk.x)).toEqual(bytesOfHex(TEST_KEY.publicKeyHex));
    // The last character carries 4 unused bits, which must be zero.
    const last = TEST_KEY.jwk.x.at(-1) ?? "";
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const noncanonical = TEST_KEY.jwk.x.slice(0, 42) + (alphabet[alphabet.indexOf(last) + 1] ?? "");
    expect(key32(noncanonical)).toBeUndefined();
    expect(key32("")).toBeUndefined();
  });

  it("takes a non-empty issuer and refuses anything else by name", () => {
    expect(parseIssuer("https://cadence.example.test/mcp")).toEqual({ ok: true, value: "https://cadence.example.test/mcp" });
    expect(parseIssuer("")).toEqual({ ok: false, problem: "missing-issuer" });
    expect(parseIssuer(undefined)).toEqual({ ok: false, problem: "missing-issuer" });
  });
});

describe("the call's shape", () => {
  it("is three strings with arguments within 4 KiB of UTF-8", () => {
    expect(MAX_ARGS_BYTES).toBe(4096);
    expect(callShapeOk("c", "t", "{}")).toBe(true);
    expect(callShapeOk("c", "t", "a".repeat(MAX_ARGS_BYTES))).toBe(true);
    expect(callShapeOk("c", "t", "a".repeat(MAX_ARGS_BYTES + 1))).toBe(false);
    // 2 bytes each in UTF-8: half as many characters reach the bound.
    expect(callShapeOk("c", "t", "é".repeat(MAX_ARGS_BYTES / 2))).toBe(true);
    expect(callShapeOk("c", "t", "é".repeat(MAX_ARGS_BYTES / 2 + 1))).toBe(false);
    for (const bad of [undefined, null, 1, {}, ["x"]]) {
      expect(callShapeOk(bad, "t", "{}")).toBe(false);
      expect(callShapeOk("c", bad, "{}")).toBe(false);
      expect(callShapeOk("c", "t", bad)).toBe(false);
    }
  });

  it("counts UTF-8 bytes, a lone surrogate as three", () => {
    expect(utf8Length("aé€😀")).toBe(1 + 2 + 3 + 4);
    expect(utf8Length("\ud800")).toBe(3);
  });
});

describe("argsObject", () => {
  it("reads a JSON object", () => {
    expect(argsObject('{"a":1}')).toEqual({ a: 1 });
  });

  it.each([["[]"], ["null"], ["1"], ['"x"'], ["{"], [""], ['{"__proto__":{}}'], ['{"a":1,"__proto__":null}'], ["{\"a\":\"\ud800\"}"]])("refuses %j", (text) => {
    expect(argsObject(text)).toBeUndefined();
  });
});

describe("security: refusals are no oracle", () => {
  it("answers not_found only for a Tool the manifest doesn't list, once the claims are verified", () => {
    expect(authorizationRefusal({ type: "UnknownTool", detail: "x.y" }).result).toEqual(NOT_FOUND);
    expect(authorizationRefusal({ type: "InvalidName", detail: { kind: "ToolName", value: "x.Y" } }).result).toEqual(NOT_FOUND);
    expect(authorizationRefusal({ type: "InvalidName", detail: { kind: "KeyId", value: "X" } }).result).toEqual(REFUSAL);
    expect(claimsRefusal({ type: "UnknownTool", detail: "x.y" }).result).toEqual(REFUSAL);
  });

  it("answers every other refusal with the same fixed word, ScopeNotGranted included", () => {
    for (const error of [
      { type: "ScopeNotGranted", detail: "x:read" },
      { type: "BadSignature" },
      { type: "Expired" },
      { type: "WrongAudience", detail: { expected: "a", got: "b" } },
      { type: "MalformedInput" },
      { type: "Internal" },
    ] as const) {
      for (const a of [claimsRefusal(error), authorizationRefusal(error)]) {
        expect(a.result).toEqual(REFUSAL);
        expect(a.result).toEqual({ kind: "err", code: "internal", message: "refused" });
        expect(a.reason).toBe(error.type);
      }
    }
  });

  it("keeps an UnknownKey kid for the log only when it is a well-formed key id", () => {
    expect(claimsRefusal({ type: "UnknownKey", detail: "test-2" }).kid).toBe("test-2");
    expect(claimsRefusal({ type: "UnknownKey", detail: "<b>\n" }).kid).toBeNull();
    expect(claimsRefusal({ type: "BadSignature" }).kid).toBeNull();
  });

  it("has an invalid-arguments answer that names no field", () => {
    expect(INVALID_ARGUMENTS).toEqual({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
  });
});

describe("isListedTool", () => {
  const manifest = { motif: "m", contract: "0", tools: [{ name: "m.a", description: "", input_schema: {}, required_scope: "m:read" }] };
  it("names only the manifest's Tools", () => {
    expect(isListedTool(manifest, "m.a")).toBe(true);
    expect(isListedTool(manifest, "m.b")).toBe(false);
    expect(isListedTool(manifest, 1)).toBe(false);
  });
});

describe("the Unavailable answer", () => {
  it("is one fixed result whatever the reason, and keeps only a well-formed kid for the log", () => {
    expect(UNAVAILABLE).toEqual({ kind: "err", code: "unavailable", message: "unavailable" });
    expect(unavailableFor("pointer:signature", "publish-1")).toEqual({ result: UNAVAILABLE, outcome: "unavailable", reason: "pointer:signature", kid: "publish-1" });
    expect(unavailableFor("storage", null).result).toEqual(unavailableFor("parse:roles[0].title:too_long", null).result);
    expect(unavailableFor("version:unknown-kid", "<script>").kid).toBeNull();
  });
});

describe("parseTonicFrame (TONIC_FRAME)", () => {
  it("reads owner, about and source through TON-0001's parseFrame", () => {
    const r = parseTonicFrame(JSON.stringify(FRAME));
    expect(r.ok && r.value).toEqual(FRAME);
  });

  it.each<[string, unknown, string]>([
    ["no value", undefined, "missing-frame"],
    ["an empty value", "", "missing-frame"],
    ["not JSON", "{", "malformed-frame"],
    ["an array", "[]", "malformed-frame"],
    ["a missing member", JSON.stringify({ owner: FRAME.owner, about: FRAME.about }), "malformed-frame"],
    ["an extra member", JSON.stringify({ ...FRAME, licence: "x" }), "malformed-frame"],
    ["a __proto__ member", `{"owner":"a","about":"b","source":"https://x.example.org/","__proto__":{}}`, "malformed-frame"],
    ["an owner that isn't text", JSON.stringify({ ...FRAME, owner: 1 }), "frame:owner:wrong_type"],
    ["a lone surrogate", `{"owner":"\ud800","about":"b","source":"https://x.example.org/"}`, "malformed-frame"],
  ])("refuses %s, by name", (_what, text, problem) => {
    expect(parseTonicFrame(text)).toEqual({ ok: false, problem });
  });

  it("names the field and the rule parseFrame gives, never the value", () => {
    const r = parseTonicFrame(JSON.stringify({ ...FRAME, source: "http://secret-host.example.org/" }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problem.startsWith("frame:source:")).toBe(true);
    expect(r.problem).not.toContain("secret-host");
  });
});
