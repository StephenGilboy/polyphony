// The call rules and configuration every Motif shares, as pure functions.
import { OTHER_TEST_KEY, TEST_KEY, bytesOfHex } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import {
  INVALID_ARGUMENTS,
  MAX_ARGS_BYTES,
  NOT_FOUND,
  REFUSAL,
  argsObject,
  callShapeOk,
  authorizationRefusal,
  claimsRefusal,
  isListedTool,
  listedTools,
  maxArgsBytes,
  utf8Length,
} from "../src/domain/call.ts";
import { environmentOf, key32, parseIssuer, parseKeyConfig } from "../src/domain/config.ts";

const good = { kty: "OKP", crv: "Ed25519", kid: TEST_KEY.kid, x: TEST_KEY.jwk.x };
const other = { kty: "OKP", crv: "Ed25519", kid: OTHER_TEST_KEY.kid, x: OTHER_TEST_KEY.jwk.x };
const set = (...keys: unknown[]) => JSON.stringify({ keys });

describe("security: environmentOf (an allow-list of environments)", () => {
  const listed = ["local", "staging"];

  it("serves exactly what the Motif lists", () => {
    expect(environmentOf(listed, "local")).toBe("local");
    expect(environmentOf(listed, "staging")).toBe("staging");
    expect(environmentOf(["production"], "production")).toBe("production");
    expect(environmentOf(["production"], "staging")).toBeUndefined();
  });

  it.each([[undefined], [null], [[]], ["local"], [{ local: true }], [["preview"]]])("serves nothing when the Motif lists %j", (environments) => {
    for (const e of ["local", "staging", "production", "preview", undefined]) expect(environmentOf(environments, e)).toBeUndefined();
  });

  it.each([["production"], [undefined], [""], ["Production"], ["STAGING"], ["Local"], [" staging"], ["staging "], ["staging\n"], [null], [1]])(
    "refuses %j",
    (value) => {
      expect(environmentOf(listed, value)).toBeUndefined();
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
  it("is three strings with arguments within 64 KiB of UTF-8", () => {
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

describe("listedTools", () => {
  it("gives the names of what isn't quite a manifest, and never throws", () => {
    for (const m of [undefined, null, {}, { tools: null }, { tools: "x" }, { tools: { length: 1 } }]) expect(listedTools(m as never)).toEqual([]);
    expect(listedTools({ tools: [null, undefined, 1, {}, { name: 2 }, { name: "m.a" }] } as never)).toEqual(["m.a"]);
  });
});

describe("a Motif's own bounds on a Tool's arguments", () => {
  const bounds = { every: 10, tools: { "m.big": 1000 } };
  it("are the Tool's own, else the Motif's, else 64 KiB", () => {
    expect(maxArgsBytes(bounds, "m.big")).toBe(1000);
    expect(maxArgsBytes(bounds, "m.small")).toBe(10);
    expect(maxArgsBytes({ every: 10 }, "m.big")).toBe(10);
    expect(maxArgsBytes(undefined, "m.big")).toBe(MAX_ARGS_BYTES);
  });

  it("security: a name every object has, or none at all, gets the Motif's", () => {
    for (const tool of ["constructor", "__proto__", "toString", undefined, null, 1, ["m.big"]]) expect(maxArgsBytes(bounds, tool)).toBe(10);
  });

  it("reach the shape and the parsed object", () => {
    const args = `{"a":"${"é".repeat(8)}"}`;
    expect([callShapeOk("c", "t", args, 24), callShapeOk("c", "t", args, 23)]).toEqual([true, false]);
    expect([argsObject(args, 24), argsObject(args, 23)]).toEqual([{ a: "é".repeat(8) }, undefined]);
  });
});
