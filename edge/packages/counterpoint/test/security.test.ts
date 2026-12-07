// CTR-0003 security scenarios (D-35), in the Workers runtime: the Web Crypto
// and WASM loading a deployed Worker has.
import {
  BoundMotifs,
  type VerifiedClaims,
  authorizeCall,
  createVerifyingKeys,
  importSigningKey,
  motifForBinding,
  parseManifest,
  signClaims,
  verifyClaims,
} from "@polyphony/counterpoint";
import { OTHER_TEST_KEY, TEST_ISSUER, TEST_KEY, TEST_NOW, testClaims } from "@polyphony/testkit/claims";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ECHO, errorOf, keyEntry, signer, testKeys, value } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Changes one base64url character of a segment of signed claims. */
function flip(signed: string, segment: number): string {
  const parts = signed.split(".");
  const s = parts[segment] ?? "";
  const i = Math.floor(s.length / 2);
  parts[segment] = s.slice(0, i) + (s[i] === "A" ? "B" : "A") + s.slice(i + 1);
  return parts.join(".");
}

describe("security: a signature that verifies over a payload that fails a Counterpoint check", () => {
  it.each([
    ["for another Motif", testClaims({ audience: "tonic", scopes: ["tonic:read"] }), "WrongAudience"],
    ["expired", testClaims({ issued_at: TEST_NOW - 60, expires_at: TEST_NOW - 30 }), "Expired"],
    ["issued in the future", testClaims({ issued_at: TEST_NOW + 60, expires_at: TEST_NOW + 90 }), "IssuedInFuture"],
    ["from another issuer", testClaims({ issuer: "https://other.example.test/mcp" }), "WrongIssuer"],
  ])("returns an error and never claims (%s)", async (_, claims, want) => {
    const keys = await testKeys();
    const signed = value(await signClaims(claims, await signer(TEST_KEY, keys)));
    const r = await verifyClaims(signed, keys, "echo", TEST_NOW);
    expect(r.ok).toBe(false);
    expect("value" in r).toBe(false);
    expect(errorOf(r).type).toBe(want);
  });
});

describe("security: signed claims under the wrong key", () => {
  it("names a key the set doesn't hold: UnknownKey and no claims", async () => {
    const keys = await testKeys();
    const only = value(await createVerifyingKeys(TEST_ISSUER, [keyEntry(OTHER_TEST_KEY)]));
    const signed = value(await signClaims(testClaims(), await signer(TEST_KEY, keys)));
    expect(errorOf(await verifyClaims(signed, only, "echo", TEST_NOW))).toEqual({ type: "UnknownKey", detail: "test-1" });
  });

  it("is signed by another key in the set than its kid names: BadSignature", async () => {
    const keys = await testKeys();
    const byOther = value(await signClaims(testClaims(), await signer(OTHER_TEST_KEY, keys)));
    const relabelled = byOther.replace(".test-2.", ".test-1.");
    expect(errorOf(await verifyClaims(relabelled, keys, "echo", TEST_NOW)).type).toBe("BadSignature");
  });

  it("has one character changed in the payload or the signature: BadSignature or MalformedClaims", async () => {
    const keys = await testKeys();
    const signed = value(await signClaims(testClaims(), await signer(TEST_KEY, keys)));
    for (const segment of [2, 3]) {
      const t = errorOf(await verifyClaims(flip(signed, segment), keys, "echo", TEST_NOW)).type;
      expect(["BadSignature", "MalformedClaims"]).toContain(t);
    }
  });
});

describe("security: a Fermata forget request offered to verifyClaims", () => {
  it("is MalformedClaims, under its own tag or signed under the claims tag", async () => {
    const keys = await testKeys();
    const s = await signer(TEST_KEY, keys);
    const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
    const body = b64(new TextEncoder().encode(JSON.stringify({ forget: testClaims().subject })));
    for (const tag of ["forget-request-v1", "scope-claims-v1"]) {
      const input = `${tag}.test-1.${body}`;
      const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", s.cryptoKey, new TextEncoder().encode(input)));
      expect(errorOf(await verifyClaims(`${input}.${b64(sig)}`, keys, "echo", TEST_NOW)).type).toBe("MalformedClaims");
    }
  });
});

describe("security: malformed input from a TS caller", () => {
  const lone = "echo\uD800";
  it("gets an error value for a lone surrogate, which is refused and never replaced", async () => {
    const keys = await testKeys();
    expect(errorOf(motifForBinding("MOTIF_ECHO\uDC00")).type).toBe("MalformedInput");
    expect(errorOf(parseManifest(ECHO.replace("A tool.", `A tool.${lone}`))).type).toBe("MalformedInput");
    expect(errorOf(await verifyClaims("x", keys, lone, TEST_NOW)).type).toBe("MalformedInput");
    expect(errorOf(new BoundMotifs().route(lone)).type).toBe("MalformedInput");
  });

  it("gets an error value for wrong JS types, oversized and deep JSON, and the isolate keeps serving", async () => {
    const keys = await testKeys();
    expect(errorOf(motifForBinding(42 as unknown as string)).type).toBe("MalformedInput");
    expect(errorOf(await verifyClaims(null as unknown as string, keys, "echo", TEST_NOW)).type).toBe("MalformedInput");
    expect(errorOf(await verifyClaims("x", {} as never, "echo", TEST_NOW)).type).toBe("MalformedInput");
    expect(errorOf(parseManifest("[".repeat(60_000))).type).toBe("NestingTooDeep");
    expect(errorOf(parseManifest(" ".repeat(70_000))).type).toBe("ManifestTooLarge");
    expect(errorOf(await verifyClaims("x".repeat(1_000_000), keys, "echo", TEST_NOW)).type).toBe("ClaimsTooLarge");
    expect(value(motifForBinding("MOTIF_ECHO"))).toBe("echo");
  });

  it("is never logged", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
    const keys = await testKeys();
    await verifyClaims("scope-claims-v1.k.secret-ish.x", keys, "echo", TEST_NOW);
    parseManifest("{not json");
    motifForBinding("MOTIF_\uD800");
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it("is refused before copying when over the WASM limit, with the value WASM would give", async () => {
    const keys = await testKeys();
    // Multi-byte characters: the length is counted in UTF-8 bytes, as in Rust.
    const big = "é".repeat(40_000);
    expect(errorOf(parseManifest(big))).toEqual({ type: "ManifestTooLarge", detail: { len: 80_000 } });
    const claims = "é".repeat(3_000);
    expect(errorOf(await verifyClaims(claims, keys, "echo", TEST_NOW))).toEqual({ type: "ClaimsTooLarge", detail: { len: 6_000 } });
  });
});

describe("security: signing keys imported from a secret", () => {
  it("can't be exported: exportKey fails on the signing key and on every verifying key", async () => {
    const keys = await testKeys();
    const s = await signer(TEST_KEY, keys);
    await expect(crypto.subtle.exportKey("jwk", s.cryptoKey)).rejects.toThrow();
    await expect(crypto.subtle.exportKey("pkcs8", s.cryptoKey)).rejects.toThrow();
    for (const key of keys.cryptoKeys()) {
      await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
    }
  });

  it("is refused when its private key doesn't match the key the set holds under its kid", async () => {
    const keys = await testKeys();
    const mixed = { ...TEST_KEY.jwk, d: OTHER_TEST_KEY.jwk.d };
    expect(errorOf(await importSigningKey(mixed, "test-1", keys)).type).toBe("BadSignature");
    expect(errorOf(await importSigningKey(TEST_KEY.jwk, "test-2", keys)).type).toBe("BadSignature");
    expect(errorOf(await importSigningKey(TEST_KEY.jwk, "gone", keys)).type).toBe("UnknownKey");
    expect(errorOf(await importSigningKey({ kty: "OKP" }, "test-1", keys)).type).toBe("MalformedInput");
  });
});

describe("security: VerifiedClaims that verifyClaims didn't return", () => {
  it("are refused by authorizeCall, however they are shaped", async () => {
    const keys = await testKeys();
    const manifest = value(parseManifest(ECHO));
    const real = value(await verifyClaims(value(await signClaims(testClaims(), await signer(TEST_KEY, keys))), keys, "echo", TEST_NOW));
    const forged = Object.freeze({ claims: { ...real.claims, scopes: ["echo:read", "echo:write"] } }) as unknown as VerifiedClaims;
    const copied = { ...real } as VerifiedClaims;
    const proto = Object.create(Object.getPrototypeOf(real)) as VerifiedClaims;
    for (const fake of [forged, copied, proto]) {
      expect(errorOf(authorizeCall(manifest, "echo.write", fake)).type).toBe("MalformedInput");
      expect(errorOf(authorizeCall(manifest, "echo.say", fake)).type).toBe("MalformedInput");
    }
  });

  it("can't be re-used with other claims or a later time: authorizeCall uses only what verifyClaims checked", async () => {
    const keys = await testKeys();
    const manifest = value(parseManifest(ECHO));
    const verified = value(await verifyClaims(value(await signClaims(testClaims(), await signer(TEST_KEY, keys))), keys, "echo", TEST_NOW));
    expect(Object.isFrozen(verified)).toBe(true);
    expect(Object.isFrozen(verified.claims)).toBe(true);
    expect(value(authorizeCall(manifest, "echo.say", verified))).toBeNull();
    expect(errorOf(authorizeCall(manifest, "echo.write", verified))).toEqual({ type: "ScopeNotGranted", detail: "echo:write" });
    expect(errorOf(authorizeCall(manifest, "tonic.ask", verified))).toEqual({ type: "UnknownTool", detail: "tonic.ask" });
  });
});

describe("security: a Worker that imports the raw WASM bindings", () => {
  it("can't: the package exports only its checked API", async () => {
    const path = "@polyphony/counterpoint/wasm/counterpoint_wasm.js";
    await expect(import(/* @vite-ignore */ path)).rejects.toThrow();
  });
});
