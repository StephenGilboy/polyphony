// CTR-0003 security scenarios (D-35), in the Workers runtime: the Web Crypto
// and WASM loading a deployed Worker has.
import {
  type AllowedCall,
  authorizeCall,
  BoundMotifs,
  claimsFor,
  CONTRACT_VERSION,
  createVerifyingKeys,
  importSigningKey,
  isVerifiedClaims,
  loggableKid,
  motifForBinding,
  parseManifest,
  signClaims,
  type VerifiedClaims,
  verifyClaims,
} from "@polyphony/counterpoint";
import { OTHER_TEST_KEY, TEST_ISSUER, TEST_KEY, TEST_NOW, namedCall, testClaims } from "@polyphony/testkit/claims";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as raw from "../wasm/counterpoint_wasm.js";
import { Live } from "../src/runtime";
import { NO_TEXTS, ECHO, attackerKey, callClaims, constructorsReachable, errorOf, keyEntry, manifestJson, reachable, received, signer, testKeys, value } from "./helpers";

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
    ["for another Motif", callClaims({ audience: "tonic", scopes: ["tonic:read"] }, "tonic.say"), "WrongAudience"],
    ["expired", callClaims({ issued_at: TEST_NOW - 60, expires_at: TEST_NOW - 30 }), "Expired"],
    ["issued in the future", callClaims({ issued_at: TEST_NOW + 60, expires_at: TEST_NOW + 90 }), "IssuedInFuture"],
    ["from another issuer", callClaims({ issuer: "https://other.example.test/mcp" }), "WrongIssuer"],
  ])("returns an error and never claims (%s)", async (_, claims, want) => {
    const keys = await testKeys();
    const signed = value(await signClaims(claims, await signer(TEST_KEY, keys)));
    const r = await verifyClaims(signed, keys, "echo", TEST_NOW);
    expect(r.ok).toBe(false);
    expect("value" in r).toBe(false);
    expect(errorOf(r).type).toBe(want);
  });
});

describe("security: claims issued for a read Tool, sent to a write Tool of the same Motif", () => {
  it("are refused, though the token held both Scopes, and hold only the read's (D-409)", async () => {
    const keys = await testKeys();
    const bound = new BoundMotifs();
    value(bound.acceptManifest("MOTIF_ECHO", ECHO));
    const ctx = { issuer: TEST_ISSUER, subject: testClaims().subject, grant: "grant-1", token_scopes: "echo:read echo:write", request: "req-1" };
    const claims = value(claimsFor(value(bound.claimsForCall(ctx, "echo.say", TEST_NOW)), NO_TEXTS));
    const verified = value(await verifyClaims(value(await signClaims(claims, await signer(TEST_KEY, keys))), keys, "echo", TEST_NOW));
    const manifest = value(parseManifest(ECHO));
    expect(value(authorizeCall(manifest, received("echo.say"), verified))).toBeNull();
    expect(verified.claims.scopes).toEqual(["echo:read"]);
    expect(errorOf(authorizeCall(manifest, received("echo.write"), verified))).toEqual({ type: "WrongCall" });
  });
});

describe("security: claims signed for one call (D-409)", () => {
  const manifest = () => value(parseManifest(ECHO));
  const full = received("echo.say", '{"text":"hé"}', '{"a":1}', "", "[]");
  const texts = { argsJson: '{"text":"hé"}', metaJson: '{"a":1}', requestState: "", inputResponsesJson: "[]" };
  async function verified(call: { sha256: string; tool: string }): Promise<VerifiedClaims> {
    const keys = await testKeys();
    const claims = { ...testClaims(), call };
    return value(await verifyClaims(value(await signClaims(claims, await signer(TEST_KEY, keys))), keys, "echo", TEST_NOW));
  }

  it("hash to the digest Rust pins, computed here with Web Crypto, and are accepted for that call", async () => {
    const call = await namedCall("echo.say", texts);
    expect(call.sha256).toBe("5b8088f53c878faedf2739dbcd2c824dc7b4adf1c9103a9a9717476ac2fd3cac");
    const v = await verified(call);
    expect(v.claims.call).toEqual(call);
    expect(value(authorizeCall(manifest(), full, v))).toBeNull();
    // null and undefined are the same absence over a service binding.
    const plain = await verified(await namedCall("echo.say", { argsJson: "{}" }));
    expect(value(authorizeCall(manifest(), received("echo.say", "{}", null, undefined, null), plain))).toBeNull();
  });

  it("are WrongCall, with no detail, for anything else the Motif may have received", async () => {
    const v = await verified(await namedCall("echo.say", texts));
    for (const other of [
      { ...full, argsJson: "{}" },
      { ...full, metaJson: undefined },
      { ...full, requestState: null },
      { ...full, inputResponsesJson: "" },
      { ...full, metaJson: "[]", inputResponsesJson: '{"a":1}' },
      // What can't be hashed as it is: not text, ill-formed, or too much.
      { ...full, argsJson: undefined },
      { ...full, metaJson: { a: 1 } },
      { ...full, requestState: "\ud800" },
      { ...full, requestState: "a".repeat(2 * 1024 * 1024) },
    ]) {
      expect(errorOf(authorizeCall(manifest(), other, v))).toEqual({ type: "WrongCall" });
    }
  });

  it("are WrongCall for an ill-formed text that encoding would turn into the signed one", async () => {
    const replaced = { ...texts, requestState: "\ufffd" };
    const v = await verified(await namedCall("echo.say", replaced));
    expect(value(authorizeCall(manifest(), { ...full, ...replaced }, v))).toBeNull();
    expect(errorOf(authorizeCall(manifest(), { ...full, requestState: "\ud800" }, v))).toEqual({ type: "WrongCall" });
  });

  it("can't be made without a call, and are refused in the old form that names none, though Cadence's key signed it", async () => {
    const keys = await testKeys();
    const s = await signer(TEST_KEY, keys);
    for (const none of [testClaims(), { ...testClaims(), call: undefined }, { ...testClaims(), call: null }]) {
      expect(errorOf(await signClaims(none as never, s)).type).toBe("MalformedClaims");
    }
    const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
    const body = testClaims();
    const input = `scope-claims-v1.${TEST_KEY.kid}.${b64(new TextEncoder().encode(JSON.stringify(body, Object.keys(body).sort())))}`;
    const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", s.cryptoKey, new TextEncoder().encode(input)));
    expect(errorOf(await verifyClaims(`${input}.${b64(signature)}`, keys, "echo", TEST_NOW))).toEqual({ type: "MalformedClaims", detail: "payload is not claims JSON" });
  });
});

describe("security: a call Cadence's checks allowed (D-409)", () => {
  const ctx = { issuer: TEST_ISSUER, subject: testClaims().subject, grant: "grant-1", token_scopes: "echo:read echo:write", request: "req-1" };
  const texts = { argsJson: '{"text":"hé"}', metaJson: '{"a":1}', requestState: "", inputResponsesJson: "[]" };
  function allowed(contract = CONTRACT_VERSION): AllowedCall {
    const bound = new BoundMotifs();
    value(bound.acceptManifest("MOTIF_ECHO", ECHO.replace(CONTRACT_VERSION, contract)));
    return value(bound.claimsForCall(ctx, "echo.say", TEST_NOW));
  }

  it("gives claims that name it to a Motif from 0.2.2 on; an older one isn't bound", () => {
    for (const contract of ["0.2.2", "0.2.10"]) {
      expect(value(claimsFor(allowed(contract), texts)).call).toEqual({ tool: "echo.say", sha256: "5b8088f53c878faedf2739dbcd2c824dc7b4adf1c9103a9a9717476ac2fd3cac" });
    }
    const bound = new BoundMotifs();
    expect(errorOf(bound.acceptManifest("MOTIF_ECHO", ECHO.replace(CONTRACT_VERSION, "0.2.1")))).toMatchObject({ type: "IncompatibleContract", detail: { theirs: "0.2.1" } });
    expect(errorOf(bound.claimsForCall(ctx, "echo.say", TEST_NOW)).type).toBe("UnknownTool");
  });

  it("can't be signed before its texts are known, and only the one Counterpoint gave gives claims", async () => {
    const s = await signer(TEST_KEY, await testKeys());
    const a = allowed();
    expect((await signClaims(a as never, s)).ok).toBe(false);
    for (const forged of [{ ...a }, Object.create(a), null, "x", { audience: "echo", tool: "echo.write", expires_at: TEST_NOW + 30 }]) {
      expect(errorOf(claimsFor(forged as never, texts))).toEqual({ type: "MalformedInput" });
    }
    expect(Object.isFrozen(a)).toBe(true);
  });

  it("is refused with texts that can't be hashed as they are", () => {
    const a = allowed();
    expect(errorOf(claimsFor(a, { ...texts, requestState: "\ud800" }))).toEqual({ type: "MalformedInput" });
    expect(errorOf(claimsFor(a, { ...texts, argsJson: undefined }))).toEqual({ type: "MalformedInput" });
    expect(errorOf(claimsFor(a, { ...texts, requestState: "a".repeat(2 * 1024 * 1024) })).type).toBe("CallTextsTooLarge");
    expect(errorOf(claimsFor(a, null as never))).toEqual({ type: "MalformedInput" });
  });
});

describe("security: signed claims under the wrong key", () => {
  it("names a key the set doesn't hold: UnknownKey and no claims", async () => {
    const keys = await testKeys();
    const only = value(await createVerifyingKeys(TEST_ISSUER, [keyEntry(OTHER_TEST_KEY)]));
    const signed = value(await signClaims(callClaims(), await signer(TEST_KEY, keys)));
    expect(errorOf(await verifyClaims(signed, only, "echo", TEST_NOW))).toEqual({ type: "UnknownKey", detail: "test-1" });
  });

  it("is signed by another key in the set than its kid names: BadSignature", async () => {
    const keys = await testKeys();
    const byOther = value(await signClaims(callClaims(), await signer(OTHER_TEST_KEY, keys)));
    const relabelled = byOther.replace(".test-2.", ".test-1.");
    expect(errorOf(await verifyClaims(relabelled, keys, "echo", TEST_NOW)).type).toBe("BadSignature");
  });

  it("has one character changed in the payload or the signature: BadSignature or MalformedClaims", async () => {
    const keys = await testKeys();
    const signed = value(await signClaims(callClaims(), await signer(TEST_KEY, keys)));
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
    const real = value(await verifyClaims(value(await signClaims(callClaims(), await signer(TEST_KEY, keys))), keys, "echo", TEST_NOW));
    const forged = Object.freeze({ claims: { ...real.claims, scopes: ["echo:read", "echo:write"] } }) as unknown as VerifiedClaims;
    const copied = { ...real } as VerifiedClaims;
    const proto = Object.create(Object.getPrototypeOf(real)) as VerifiedClaims;
    for (const fake of [forged, copied, proto]) {
      expect(errorOf(authorizeCall(manifest, received("echo.write"), fake)).type).toBe("MalformedInput");
      expect(errorOf(authorizeCall(manifest, received("echo.say"), fake)).type).toBe("MalformedInput");
    }
  });

  it("are refused by isVerifiedClaims, which accepts only what verifyClaims returned (what the shared logger keys on)", async () => {
    const keys = await testKeys();
    const real = value(await verifyClaims(value(await signClaims(callClaims(), await signer(TEST_KEY, keys))), keys, "echo", TEST_NOW));
    const forged = Object.freeze({ claims: real.claims }) as unknown as VerifiedClaims;
    const copied = { ...real } as VerifiedClaims;
    const proto = Object.create(real) as VerifiedClaims;
    expect(isVerifiedClaims(real)).toBe(true);
    for (const fake of [forged, copied, proto, real.claims, null, undefined, "claims", 1]) expect(isVerifiedClaims(fake)).toBe(false);
  });

  it("can't be re-used with other claims or a later time: authorizeCall uses only what verifyClaims checked", async () => {
    const keys = await testKeys();
    const manifest = value(parseManifest(ECHO));
    const verified = value(await verifyClaims(value(await signClaims(callClaims(), await signer(TEST_KEY, keys))), keys, "echo", TEST_NOW));
    expect(Object.isFrozen(verified)).toBe(true);
    expect(Object.isFrozen(verified.claims)).toBe(true);
    expect(value(authorizeCall(manifest, received("echo.say"), verified))).toBeNull();
    expect(errorOf(authorizeCall(manifest, received("echo.write"), verified))).toEqual({ type: "WrongCall" });
    const forWrite = value(await verifyClaims(value(await signClaims(callClaims({}, "echo.write"), await signer(TEST_KEY, keys))), keys, "echo", TEST_NOW));
    expect(errorOf(authorizeCall(manifest, received("echo.write"), forWrite))).toEqual({ type: "UnknownTool", detail: "echo.write" });
    expect(errorOf(authorizeCall(manifest, received("tonic.ask"), verified))).toEqual({ type: "UnknownTool", detail: "tonic.ask" });
  });
});

describe("security: a refusal's kid in a log", () => {
  it("keeps only a kid's shape, so a token, an address or a long value never passes as one", () => {
    expect(loggableKid("test-1")).toBe("test-1");
    expect(loggableKid("a".repeat(32))).toBe("a".repeat(32));
    for (const bad of ["", "a".repeat(33), "Test-1", "a_b", "a.b", "me@example.com", "A".repeat(43), " test-1", 1, null, undefined, {}]) {
      expect(loggableKid(bad)).toBeNull();
    }
  });
});

/** Copies every own property of `from` onto `to`, ignoring refusals (a frozen target). */
function overwrite(to: object, from: object): void {
  for (const key of Reflect.ownKeys(from)) {
    try {
      Reflect.defineProperty(to, key, { value: Reflect.get(from, key), writable: true, configurable: true });
      Reflect.set(to, key, Reflect.get(from, key));
    } catch {
      // A frozen object refuses; that is the point.
    }
  }
}

/** Puts every entry of the attacker's Maps into each Map reachable from `target`. */
function poisonMaps(target: object, attacker: object): void {
  const theirs = reachable(attacker).filter((v): v is Map<unknown, unknown> => v instanceof Map);
  for (const map of reachable(target)) {
    if (!(map instanceof Map)) continue;
    for (const m of theirs) for (const [k, v] of m) map.set(k, v);
  }
}

/** Object.create forgeries of `real`: bare, with the attacker's own properties, and with the real one's. */
function forgeries(real: object, attacker: object): object[] {
  const proto = Object.getPrototypeOf(real) as object;
  const withTheirs = Object.create(proto) as object;
  overwrite(withTheirs, attacker);
  const withReal = Object.create(proto) as object;
  overwrite(withReal, real);
  return [Object.create(proto) as object, withTheirs, withReal];
}

describe("security: an attacker who holds a key set, manifest or signer the package returned", () => {
  it("can't change a key set so that it trusts the attacker's key", async () => {
    const keys = await testKeys();
    const attacker = await attackerKey();
    const forged = value(await signClaims(callClaims(), attacker.signer));
    // Given claims signed by the attacker's key under the real set's kid,
    // when the attacker writes their own key into the real set's state,
    overwrite(keys, attacker.keys);
    poisonMaps(keys, attacker.keys);
    // then the real set still refuses them, and still accepts honest claims.
    expect(errorOf(await verifyClaims(forged, keys, "echo", TEST_NOW)).type).toBe("BadSignature");
    expect(errorOf(await importSigningKey(attacker.jwk, TEST_KEY.kid, keys)).type).toBe("BadSignature");
    const honest = value(await signClaims(callClaims(), await signer(TEST_KEY, keys)));
    expect(value(await verifyClaims(honest, keys, "echo", TEST_NOW)).claims.scopes).toEqual(testClaims().scopes);
  });

  it("can't change the key bytes after the set was made: the set keeps its own copy", async () => {
    const entry = keyEntry(TEST_KEY);
    const keys = value(await createVerifyingKeys(TEST_ISSUER, [entry]));
    entry.publicKey.set((await attackerKey()).publicKey);
    const honest = value(await signClaims(callClaims(), await signer(TEST_KEY, keys)));
    expect(value(await verifyClaims(honest, keys, "echo", TEST_NOW)).claims.subject).toBe(testClaims().subject);
  });

  it("can't forge a key set with Object.create: verifyClaims and importSigningKey refuse it", async () => {
    const keys = await testKeys();
    const attacker = await attackerKey();
    const forged = value(await signClaims(callClaims(), attacker.signer));
    const honest = value(await signClaims(callClaims(), await signer(TEST_KEY, keys)));
    for (const fake of forgeries(keys, attacker.keys) as never[]) {
      expect(errorOf(await verifyClaims(forged, fake, "echo", TEST_NOW)).type).toBe("MalformedInput");
      expect(errorOf(await verifyClaims(honest, fake, "echo", TEST_NOW)).type).toBe("MalformedInput");
      expect(errorOf(await importSigningKey(TEST_KEY.jwk, TEST_KEY.kid, fake)).type).toBe("MalformedInput");
    }
  });

  it("can't forge or change a parsed manifest so that a Tool needs a Scope the claims hold", async () => {
    const keys = await testKeys();
    const manifest = value(parseManifest(ECHO));
    const loose = value(parseManifest(manifestJson("echo", [["echo.write", "echo:read"]])));
    const verified = value(await verifyClaims(value(await signClaims(callClaims({}, "echo.write"), await signer(TEST_KEY, keys))), keys, "echo", TEST_NOW));
    for (const fake of forgeries(manifest, loose) as never[]) {
      expect(errorOf(authorizeCall(fake, received("echo.write"), verified)).type).toBe("MalformedInput");
    }
    overwrite(manifest, loose);
    expect(errorOf(authorizeCall(manifest, received("echo.write"), verified))).toEqual({ type: "UnknownTool", detail: "echo.write" });
    expect(value(authorizeCall(loose, received("echo.write"), verified))).toBeNull();
  });

  it("can't forge or change a signer so that it signs with another key", async () => {
    const keys = await testKeys();
    const real = await signer(TEST_KEY, keys);
    const attacker = await attackerKey();
    for (const fake of forgeries(real, attacker.signer) as never[]) {
      expect(errorOf(await signClaims(callClaims(), fake)).type).toBe("MalformedInput");
    }
    overwrite(real, attacker.signer);
    const signed = value(await signClaims(callClaims(), real));
    expect(value(await verifyClaims(signed, keys, "echo", TEST_NOW)).claims.subject).toBe(testClaims().subject);
  });

  it("gets an error value, never a throw, from BoundMotifs methods called on an Object.create forgery", () => {
    const fake = Object.create(BoundMotifs.prototype) as BoundMotifs;
    expect(errorOf(fake.acceptManifest("MOTIF_ECHO", ECHO)).type).toBe("MalformedInput");
    expect(errorOf(fake.visibleTools("echo:read")).type).toBe("MalformedInput");
    expect(errorOf(fake.route("echo.say")).type).toBe("MalformedInput");
    expect(errorOf(fake.claimsForCall({} as never, "echo.say", TEST_NOW)).type).toBe("MalformedInput");
  });

  it("reaches no raw WASM handle from anything the package returns", async () => {
    const keys = await testKeys();
    const s = await signer(TEST_KEY, keys);
    const manifest = value(parseManifest(ECHO));
    const verified = value(await verifyClaims(value(await signClaims(callClaims(), s)), keys, "echo", TEST_NOW));
    const bound = new BoundMotifs();
    value(bound.acceptManifest("MOTIF_ECHO", ECHO));
    const all = [keys, s, manifest, verified, bound].flatMap((root) => reachable(root));
    expect(all.length).toBeGreaterThan(5);
    const isRaw = (v: unknown) => v instanceof raw.Keys || v instanceof raw.Manifest || v instanceof raw.Bound || v instanceof Live;
    const hasPointer = (v: unknown) => v !== null && typeof v === "object" && "__wbg_ptr" in v;
    const leaked = all.filter((v) => isRaw(v) || hasPointer(v));
    const kinds = new Set(leaked.map((v) => (v as object).constructor?.name));
    expect(leaked.length, `raw: ${[...kinds].join(", ")}`).toBe(0);
  });
});

/** A raw handle that says yes to everything, as an attacker would build one. */
function yesHandle(claims: object) {
  const yes = JSON.stringify({ ok: true, value: claims });
  const nullYes = JSON.stringify({ ok: true, value: null });
  const handle = {
    check_signed_payload: () => yes,
    authorize: () => nullYes,
    status: () => JSON.stringify({ ok: true, value: { issuer: TEST_ISSUER, kids: [TEST_KEY.kid] } }),
    free: () => undefined,
  };
  return { get: () => handle };
}

describe("security: an attacker who calls every constructor reachable from what the package returns", () => {
  it("gets a throw or a value every function refuses: never a branded key set, manifest or signer", async () => {
    // Given everything the package hands a caller, and the attacker's own key,
    const keys = await testKeys();
    const real = await signer(TEST_KEY, keys);
    const manifest = value(parseManifest(ECHO));
    const verified = value(await verifyClaims(value(await signClaims(callClaims(), real)), keys, "echo", TEST_NOW));
    const bound = new BoundMotifs();
    value(bound.acceptManifest("MOTIF_ECHO", ECHO));
    const attacker = await attackerKey();
    const attackerVerify = attacker.keys.cryptoKeys()[0];
    const wide = callClaims({ scopes: ["echo:read", "echo:write"] });
    const forgedClaims = value(await signClaims(wide, attacker.signer));
    const honest = value(await signClaims(callClaims(), real));
    const fakeLive = yesHandle(wide);
    const attackerMap = new Map([[TEST_KEY.kid, { bytes: attacker.publicKey, cryptoKey: attackerVerify }]]);
    const argLists: unknown[][] = [
      [],
      [fakeLive, attackerMap],
      [fakeLive, new Map()],
      [value(parseManifest(ECHO)).manifest, fakeLive],
      [TEST_KEY.kid, attacker.signer.cryptoKey],
      [wide],
      [fakeLive],
    ];
    const ctors = constructorsReachable(keys, real, manifest, verified, bound);
    expect(ctors.length).toBeGreaterThan(0);
    // when they construct each one (directly, through a subclass, and with
    // another new.target) with the attacker's own arguments,
    const made: unknown[] = [];
    for (const C of ctors as (new (...a: unknown[]) => object)[]) {
      for (const args of argLists) {
        const ways = [
          () => Reflect.construct(C, args),
          () => Reflect.construct(C, args, function Other() {}),
          () => {
            class Sub extends C {
              constructor() {
                super(...args);
              }
            }
            return new Sub();
          },
        ];
        for (const make of ways) {
          try {
            made.push(make());
          } catch {
            // Refused: the constructor is not the attacker's to call.
          }
        }
      }
    }
    // then nothing they made is accepted anywhere a branded value is needed:
    // each call gives MalformedInput (never ok, never another error, never a throw).
    const outcome = async (call: () => unknown): Promise<string> => {
      try {
        const r = (await call()) as { ok: boolean; error?: { type: string } };
        return r.ok ? "accepted" : (r.error?.type ?? "?");
      } catch (e) {
        return `threw ${String(e)}`;
      }
    };
    const wrong: string[][] = [];
    for (const fake of made as never[]) {
      const got = [
        await outcome(() => verifyClaims(forgedClaims, fake, "echo", TEST_NOW)),
        await outcome(() => verifyClaims(honest, fake, "echo", TEST_NOW)),
        await outcome(() => importSigningKey(attacker.jwk, TEST_KEY.kid, fake)),
        await outcome(() => authorizeCall(fake, received("echo.write"), verified)),
        await outcome(() => authorizeCall(manifest, received("echo.write"), fake)),
        await outcome(() => signClaims(wide, fake)),
      ];
      if (got.some((g) => g !== "MalformedInput")) wrong.push(got);
    }
    expect(made.length).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
    // and the real values still work.
    expect(value(authorizeCall(manifest, received("echo.say"), verified))).toBeNull();
  });

  it("reaches no private state through a static method or a constructor", async () => {
    const keys = await testKeys();
    const s = await signer(TEST_KEY, keys);
    const manifest = value(parseManifest(ECHO));
    const all = [keys, s, manifest].flatMap((root) => reachable(root));
    for (const v of all) {
      expect(v instanceof Live).toBe(false);
      // A key set's private state holds the key-id map; a signer's, its kid with its key.
      expect(v instanceof Map).toBe(false);
      const o = v as { kid?: unknown; cryptoKey?: unknown } | null;
      if (o !== null && typeof o === "object" && o !== s) expect("kid" in o && "cryptoKey" in o).toBe(false);
    }
  });
});

describe("security: a parsed manifest", () => {
  it("is frozen all the way down", () => {
    const manifest = value(parseManifest(ECHO));
    expect(Object.isFrozen(manifest)).toBe(true);
    expect(Object.isFrozen(manifest.manifest)).toBe(true);
    expect(Object.isFrozen(manifest.manifest.tools)).toBe(true);
    expect(Object.isFrozen(manifest.manifest.tools[0])).toBe(true);
    expect(Object.isFrozen(manifest.manifest.tools[0]?.input_schema)).toBe(true);
  });
});

describe("security: a Worker that imports the raw WASM bindings", () => {
  it("can't: the package exports only its checked API", async () => {
    const path = "@polyphony/counterpoint/wasm/counterpoint_wasm.js";
    await expect(import(/* @vite-ignore */ path)).rejects.toThrow();
  });
});
