// TON-0002: Tonic's signed records, the formats TON-0003 writes and the
// Worker verifies. Signing inputs pinned byte for byte, the two kinds kept
// apart, the pointer and version metadata readers' case tables, and a round
// trip through Web Crypto with a key made at test time (none is committed).
import { describe, expect, it } from "vitest";
import type { ProfileVersion } from "../src/domain/profile.ts";
import {
  MAX_POINTER_CHARS,
  base64url,
  bytesOfBase64url,
  parsePointer,
  parseVersionMeta,
  pointerSigningInput,
  pointerText,
  versionMeta,
  versionSigningInput,
} from "../src/domain/signed.ts";
import { VERSION } from "./helpers.ts";

const SIG = new Uint8Array(64).fill(7);
const SIG_TEXT = base64url(SIG);
const text = (b: Uint8Array): string => new TextDecoder().decode(b);

function pointer(over: Record<string, unknown> = {}): string {
  return JSON.stringify({ environment: "staging", version: VERSION, kid: "publish-1", signature: SIG_TEXT, ...over });
}

describe("the signing inputs", () => {
  it("a version's input is its label, the environment and the canonical bytes, byte for byte", () => {
    const bytes = new TextEncoder().encode('{"a":1}');
    expect(text(versionSigningInput("staging", bytes))).toBe('polyphony/tonic/version/v1\nstaging\n{"a":1}');
  });

  it("the pointer's input is its label, the environment and the version, byte for byte", () => {
    expect(text(pointerSigningInput("production", VERSION))).toBe(`polyphony/tonic/current/v1\nproduction\n${VERSION}`);
  });

  it("security: the two kinds never give the same bytes, and the environment changes both", () => {
    const asBytes = new TextEncoder().encode(VERSION);
    expect(text(versionSigningInput("staging", asBytes))).not.toBe(text(pointerSigningInput("staging", VERSION)));
    expect(text(versionSigningInput("staging", asBytes))).not.toBe(text(versionSigningInput("production", asBytes)));
    expect(text(pointerSigningInput("staging", VERSION))).not.toBe(text(pointerSigningInput("production", VERSION)));
  });
});

describe("parsePointer", () => {
  it("reads a well-formed pointer", () => {
    const r = parsePointer(pointer());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.environment).toBe("staging");
    expect(r.value.version).toBe(VERSION);
    expect(r.value.kid).toBe("publish-1");
    expect([...r.value.signature]).toEqual([...SIG]);
  });

  it("round-trips through pointerText", () => {
    const written = pointerText({ environment: "local", version: VERSION, kid: "k", signature: SIG });
    const r = parsePointer(written);
    expect(r.ok && r.value.environment).toBe("local");
  });

  it.each<[string, unknown, string]>([
    ["not a string", 42, "wrong_type"],
    ["too long", "x".repeat(MAX_POINTER_CHARS + 1), "too_large"],
    ["malformed JSON", "{", "malformed_json"],
    ["an array", "[]", "not_object"],
    ["a duplicate key", `{"environment":"staging","environment":"production","version":"${VERSION}","kid":"k","signature":"${SIG_TEXT}"}`, "duplicate_key"],
    ["a __proto__ key", `{"__proto__":{},"environment":"staging","version":"${VERSION}","kid":"k","signature":"${SIG_TEXT}"}`, "forbidden_key"],
    ["a missing member", JSON.stringify({ environment: "staging", version: VERSION, kid: "k" }), "members"],
    ["an extra member", pointer({ extra: 1 }), "members"],
    ["another environment", pointer({ environment: "dev" }), "environment"],
    ["a malformed version", pointer({ version: "abc" }), "version"],
    ["an upper-case kid", pointer({ kid: "Publish" }), "kid"],
    ["a kid of 33 characters", pointer({ kid: "k".repeat(33) }), "kid"],
    ["a short signature", pointer({ signature: SIG_TEXT.slice(1) }), "signature"],
    ["a padded signature", pointer({ signature: `${SIG_TEXT}==` }), "signature"],
    ["a non-canonical signature (unused bits set)", pointer({ signature: `${SIG_TEXT.slice(0, -1)}x` }), "signature"],
    ["a standard-base64 signature", pointer({ signature: SIG_TEXT.replace(/./, "+") }), "signature"],
  ])("refuses %s", (_what, input, rule) => {
    expect(parsePointer(input)).toEqual({ ok: false, rule });
  });
});

describe("parseVersionMeta", () => {
  it("reads {kid, signature} and round-trips through versionMeta", () => {
    const r = parseVersionMeta(versionMeta("publish-1", SIG));
    expect(r.ok && r.value.kid).toBe("publish-1");
  });

  it.each<[string, unknown, string]>([
    ["null (no metadata)", null, "not_object"],
    ["an array", [], "not_object"],
    ["a class instance", new Date(0), "not_object"],
    ["a missing signature", { kid: "k" }, "members"],
    ["an extra member", { kid: "k", signature: SIG_TEXT, version: VERSION }, "members"],
    ["a malformed kid", { kid: "K K", signature: SIG_TEXT }, "kid"],
    ["a non-string signature", { kid: "k", signature: 1 }, "signature"],
  ])("refuses %s", (_what, input, rule) => {
    expect(parseVersionMeta(input)).toEqual({ ok: false, rule });
  });
});

describe("base64url", () => {
  it("decodes only its one canonical spelling", () => {
    expect(bytesOfBase64url(base64url(SIG), 64)).toEqual(SIG);
    expect(bytesOfBase64url("AA", 1)).toEqual(new Uint8Array([0]));
    expect(bytesOfBase64url("AB", 1)).toBeUndefined();
  });
});

describe("a round trip through Web Crypto", () => {
  it("a signature over each input verifies, and not over the other kind's input", async () => {
    const pair = (await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"])) as CryptoKeyPair;
    const bytes = new TextEncoder().encode('{"schema":1}');
    const vIn = versionSigningInput("staging", bytes);
    const pIn = pointerSigningInput("staging", VERSION as ProfileVersion);
    const vSig = new Uint8Array(await crypto.subtle.sign("Ed25519", pair.privateKey, vIn));
    const pSig = new Uint8Array(await crypto.subtle.sign("Ed25519", pair.privateKey, pIn));
    expect(await crypto.subtle.verify("Ed25519", pair.publicKey, vSig, vIn)).toBe(true);
    expect(await crypto.subtle.verify("Ed25519", pair.publicKey, pSig, pIn)).toBe(true);
    expect(await crypto.subtle.verify("Ed25519", pair.publicKey, vSig, pIn)).toBe(false);
    expect(await crypto.subtle.verify("Ed25519", pair.publicKey, pSig, vIn)).toBe(false);
    const written = parsePointer(pointerText({ environment: "staging", version: VERSION, kid: "k", signature: pSig }));
    expect(written.ok && (await crypto.subtle.verify("Ed25519", pair.publicKey, written.value.signature, pIn))).toBe(true);
  });
});
