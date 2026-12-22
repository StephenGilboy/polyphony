// CTR-0003 acceptance, in the Workers runtime: Counterpoint's rules reached
// from TypeScript, every decision made in WASM.
import {
  BoundMotifs,
  type CounterpointError,
  type ScopeClaims,
  authorizeCall,
  createVerifyingKeys,
  lastUsedDue,
  motifForBinding,
  parseManifest,
  signClaims,
  verifyClaims,
  visibleTools,
} from "@polyphony/counterpoint";
import { TEST_ISSUER, TEST_KEY, TEST_NOW, TEST_SUBJECT, testClaims } from "@polyphony/testkit/claims";
import { describe, expect, expectTypeOf, it } from "vitest";
import { ECHO, errorOf, keyEntry, manifestJson, signer, testKeys, value } from "./helpers";

const TONIC = manifestJson("tonic", [["tonic.ask", "tonic:read"]]);

describe("a Motif's Tool manifest, parsed by Counterpoint", () => {
  it("comes back in Counterpoint's shape, or with Counterpoint's refusal", () => {
    const m = value(parseManifest(ECHO));
    expect(m.manifest.motif).toBe("echo");
    expect(m.manifest.tools.map((t) => t.name)).toEqual(["echo.say", "echo.write"]);
    expect(errorOf(parseManifest(manifestJson("echo", [["tonic.ask", "tonic:read"]])))).toEqual({
      type: "ToolOutsideMotif",
      detail: { tool: "tonic.ask", motif: "echo" },
    });
    expect(Object.isFrozen(m.manifest)).toBe(true);
  });
});

describe("visible Tools for a token's Scopes", () => {
  it("lists only the Tools whose Scope the OAuth scope string grants", () => {
    const tools = value(visibleTools([ECHO, TONIC], "echo:read tonic:read"));
    expect(tools.map((t) => t.name)).toEqual(["echo.say", "tonic.ask"]);
  });

  it("takes Scopes only as the OAuth scope string, judged by Counterpoint", () => {
    expect(errorOf(visibleTools([ECHO], "echo:read  tonic:read")).type).toBe("InvalidName");
    expect(errorOf(visibleTools([ECHO], ["echo:read"] as unknown as string)).type).toBe("MalformedInput");
  });
});

describe("a Motif binding's name", () => {
  it("maps to a Motif id by Counterpoint's rule", () => {
    expect(value(motifForBinding("MOTIF_ECHO"))).toBe("echo");
    expect(value(motifForBinding("MOTIF_ECHO_"))).toBe("echo_");
    expect(errorOf(motifForBinding("MOTIF_Echo")).type).toBe("InvalidName");
    expect(errorOf(motifForBinding("MOTIF_CADENCE"))).toEqual({ type: "ReservedMotif", detail: "cadence" });
  });
});

describe("last-used", () => {
  it("is due by Counterpoint's rule, with now passed through untouched", () => {
    expect(value(lastUsedDue(undefined, TEST_NOW))).toBe(true);
    expect(value(lastUsedDue(TEST_NOW - 59, TEST_NOW))).toBe(false);
    expect(value(lastUsedDue(TEST_NOW - 60, TEST_NOW))).toBe(true);
    expect(errorOf(lastUsedDue(undefined, TEST_NOW + 0.5)).type).toBe("TimeOutOfRange");
  });
});

describe("Bound Motifs at the Gateway", () => {
  const ctx = (token_scopes: string) => ({ issuer: TEST_ISSUER, subject: TEST_SUBJECT, grant: "grant-1", token_scopes, request: "req-1" });

  it("accept a manifest per binding, route a Tool by name and list what a token sees", () => {
    const bound = new BoundMotifs();
    expect(value(bound.acceptManifest("MOTIF_ECHO", ECHO))).toBeNull();
    expect(value(bound.acceptManifest("MOTIF_TONIC", TONIC))).toBeNull();
    expect(errorOf(bound.acceptManifest("MOTIF_ECHO", ECHO)).type).toBe("MotifAlreadyBound");
    expect(errorOf(bound.acceptManifest("MOTIF_ANTIPHON", ECHO)).type).toBe("ManifestMotifMismatch");
    const routed = value(bound.route("tonic.ask"));
    expect(routed.motif).toBe("tonic");
    expect(routed.tool.required_scope).toBe("tonic:read");
    expect(errorOf(bound.route("echo.gone"))).toEqual({ type: "UnknownTool", detail: "echo.gone" });
    expect(value(bound.visibleTools("echo:write")).map((t) => t.name)).toEqual(["echo.write"]);
  });

  it("say whether a Tool may write (D-404), by Counterpoint's rule", () => {
    const bound = new BoundMotifs();
    const hinted = JSON.parse(manifestJson("tonic", [["tonic.ask", "tonic:read"], ["tonic.look", "tonic:write"]])) as { tools: Record<string, unknown>[] };
    (hinted.tools[0] as Record<string, unknown>).annotations = { destructiveHint: true };
    (hinted.tools[1] as Record<string, unknown>).annotations = { readOnlyHint: true };
    value(bound.acceptManifest("MOTIF_ECHO", ECHO));
    value(bound.acceptManifest("MOTIF_TONIC", JSON.stringify(hinted)));
    expect(["echo.say", "echo.write", "tonic.ask", "tonic.look"].map((t) => value(bound.mayWrite(t)))).toEqual([false, true, true, false]);
    expect(errorOf(bound.mayWrite("echo.gone"))).toEqual({ type: "UnknownTool", detail: "echo.gone" });
    expect(errorOf(bound.mayWrite("Echo.say")).type).toBe("InvalidName");
    expect(errorOf(bound.mayWrite(1 as unknown as string)).type).toBe("MalformedInput");
  });

  it("issue claims for a call by Tool name, never with another Motif's Scopes", () => {
    const bound = new BoundMotifs();
    value(bound.acceptManifest("MOTIF_ECHO", ECHO));
    const claims = value(bound.claimsForCall(ctx("echo:read tonic:read"), "echo.say", TEST_NOW));
    expect(claims.audience).toBe("echo");
    expect(claims.scopes).toEqual(["echo:read"]);
    expect(claims.issued_at).toBe(TEST_NOW);
    expect(claims.expires_at).toBe(TEST_NOW + 30);
    expect(errorOf(bound.claimsForCall(ctx("tonic:read"), "echo.say", TEST_NOW))).toEqual({ type: "ScopeNotGranted", detail: "echo:read" });
  });
});

describe("signing and verifying claims with Web Crypto", () => {
  it("signs at Cadence and verifies at the Motif, then authorizes the call", async () => {
    const keys = await testKeys();
    const bound = new BoundMotifs();
    value(bound.acceptManifest("MOTIF_ECHO", ECHO));
    const claims = value(bound.claimsForCall(
      { issuer: TEST_ISSUER, subject: TEST_SUBJECT, grant: "grant-1", token_scopes: "echo:read", request: "req-1" },
      "echo.say",
      TEST_NOW,
    ));
    const signed = value(await signClaims(claims, await signer(TEST_KEY, keys)));
    expect(signed.startsWith("scope-claims-v1.test-1.")).toBe(true);
    const verified = value(await verifyClaims(signed, keys, "echo", TEST_NOW + 1));
    expect(verified.claims).toEqual(claims);
    expect(value(authorizeCall(value(parseManifest(ECHO)), "echo.say", verified))).toBeNull();
  });

  it("uses non-extractable Ed25519 CryptoKeys", async () => {
    const keys = await testKeys();
    const s = await signer(TEST_KEY, keys);
    expect(s.cryptoKey.extractable).toBe(false);
    expect(s.cryptoKey.algorithm.name).toBe("Ed25519");
    expect(s.cryptoKey.usages).toEqual(["sign"]);
    for (const k of keys.cryptoKeys()) {
      expect(k.extractable).toBe(false);
      expect(k.usages).toEqual(["verify"]);
    }
  });

  it("builds the WASM key set and the Web Crypto keys from the same bytes, refusing the whole set if WASM does", async () => {
    const entry = keyEntry(TEST_KEY);
    const keys = value(await createVerifyingKeys(TEST_ISSUER, [entry]));
    expect(keys.kids()).toEqual(["test-1"]);
    // The caller's array changing afterwards changes nothing.
    entry.publicKey.fill(0);
    const signed = value(await signClaims(testClaims(), await signer(TEST_KEY, keys)));
    expect(value(await verifyClaims(signed, keys, "echo", TEST_NOW)).claims.audience).toBe("echo");
    const identity = new Uint8Array(32);
    identity[0] = 1;
    expect(errorOf(await createVerifyingKeys(TEST_ISSUER, [{ kid: "edge", publicKey: identity }]))).toEqual({
      type: "WeakVerifyingKey",
      detail: "edge",
    });
    expect(errorOf(await createVerifyingKeys(TEST_ISSUER, [{ kid: "short", publicKey: new Uint8Array(31) }])).type).toBe("MalformedInput");
  });
});

describe("generated types", () => {
  it("type the wire values and the error union", () => {
    expectTypeOf<ScopeClaims["scopes"]>().toEqualTypeOf<string[]>();
    expectTypeOf<{ type: "MalformedInput" }>().toMatchTypeOf<CounterpointError>();
    expectTypeOf<{ type: "Internal" }>().toMatchTypeOf<CounterpointError>();
    expectTypeOf<{ type: "BadSignature" }>().toMatchTypeOf<CounterpointError>();
  });
});
