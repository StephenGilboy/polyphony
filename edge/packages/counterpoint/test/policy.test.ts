// CTR-0005 in the Workers runtime: Counterpoint's access policy reached from
// TypeScript, every decision made in WASM. Security scenarios first (D-35).
import {
  authorizeCall,
  BoundMotifs,
  canPublish,
  chatModelScopes,
  checkHeldScopes,
  checkLiveScopes,
  claimsFor,
  grantableScopes,
  grantScopes,
  isOwner,
  isOwnerAgents,
  liveScopes,
  normaliseEmail,
  ownerAgentScopes,
  pageScopes,
  parseManifest,
  publicScopes,
  type ScopeRequest,
  type ScopeSet,
  signClaims,
  splitScopeRequest,
  subjectIdFromDigest,
  verifyClaims,
} from "@polyphony/counterpoint";
import { TEST_ISSUER, TEST_KEY, TEST_NOW, TEST_SUBJECT } from "@polyphony/testkit/claims";
import { describe, expect, expectTypeOf, it } from "vitest";
import { NO_TEXTS, callClaims, errorOf, manifestJson, received, signer, testKeys, value } from "./helpers";

// Synthetic SubjectIds, never anyone's.
const OWNER = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
const VISITOR = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";
const PUBLIC = ["antiphon:send", "arpeggio:read", "cadence:read", "echo:read", "fugue:read", "fugue:respond", "repertoire:join", "repertoire:read", "tonic:read"];
const FUGUE_TOOLS: [string, string][] = [
  ["fugue.ask", "fugue:read"],
  ["fugue.edit", "fugue:write"],
  ["fugue.reply", "fugue:respond"],
];
const FUGUE = manifestJson("fugue", FUGUE_TOOLS);

describe("security: scope escalation", () => {
  it("leaves a Private scope out for a Subject that is not the Owner, silently", () => {
    expect(value(grantScopes("arpeggio:read arpeggio:write fugue:write", VISITOR, OWNER))).toEqual(["arpeggio:read"]);
    expect(value(grantScopes("arpeggio:read arpeggio:write", "chat", OWNER))).toEqual(["arpeggio:read"]);
    expect(value(grantScopes("arpeggio:read arpeggio:write", OWNER, OWNER))).toEqual(["arpeggio:read", "arpeggio:write"]);
  });

  it("refuses or never grants a near spelling of a Private scope", () => {
    for (const near of ["ARPEGGIO:WRITE", "arpeggio:write ", " arpeggio:write", "arpeggio:*", "arpeggio：write", "аrpeggio:write", "arpeggio:writes"]) {
      const r = splitScopeRequest(near);
      if (r.ok) expect(value(grantScopes(near, OWNER, OWNER))).not.toContain("arpeggio:write");
      else expect(r.error.type).toBe("InvalidName");
    }
  });

  it("gives no Private scope when no Owner is configured, and never to the chat Subject", () => {
    expect(value(grantableScopes(OWNER, undefined))).toEqual(PUBLIC);
    expect(value(isOwner(OWNER, undefined))).toBe(false);
    expect(value(isOwner("chat", OWNER))).toBe(false);
    expect(value(grantableScopes("chat", OWNER))).toEqual(PUBLIC);
  });

  it("refuses an Owner value that is empty, malformed or chat, echoing none of it", () => {
    for (const bad of ["", "chat", "owner.marker@example.test", ` ${OWNER}`]) {
      expect(errorOf(grantableScopes(VISITOR, bad))).toEqual({ type: "InvalidOpaqueId", detail: { kind: "OwnerSubject", len: new TextEncoder().encode(bad).length } });
    }
  });

  it("refuses held Scopes beyond what the Subject may hold, naming the Scope", () => {
    expect(errorOf(checkHeldScopes("fugue:read fugue:write", VISITOR, OWNER))).toEqual({ type: "ScopesNotGrantable", detail: "fugue:write" });
    expect(value(checkHeldScopes("fugue:read fugue:write", OWNER, OWNER))).toBeNull();
  });
});

describe("live Motifs' Scopes (D-379, FU-746)", () => {
  it("narrows the Public scope set to the live Motifs: Tonic alone, or Echo and Tonic, each beside Cadence's own", () => {
    expect(value(liveScopes(PUBLIC.join(" "), ["tonic"]))).toEqual(["cadence:read", "tonic:read"]);
    expect(value(liveScopes(PUBLIC.join(" "), ["echo", "tonic"]))).toEqual(["cadence:read", "echo:read", "tonic:read"]);
    expect(value(liveScopes(PUBLIC.join(" "), []))).toEqual(["cadence:read"]);
    expect(value(liveScopes("", ["tonic"]))).toEqual([]);
    // Cadence's own Scopes are live wherever Cadence runs (D-433).
    expect(value(liveScopes("cadence:read echo:read", []))).toEqual(["cadence:read"]);
    expect(value(checkLiveScopes("cadence:read", []))).toBeNull();
  });

  it("refuses held Scopes of a Motif that isn't live, naming the first, and accepts live ones", () => {
    expect(errorOf(checkLiveScopes(PUBLIC.join(" "), ["tonic"]))).toEqual({ type: "ScopesNotGrantable", detail: "antiphon:send" });
    expect(errorOf(checkLiveScopes("tonic:read fugue:respond", ["tonic"]))).toEqual({ type: "ScopesNotGrantable", detail: "fugue:respond" });
    expect(value(checkLiveScopes("tonic:read tonic:write", ["tonic"]))).toBeNull();
  });

  it("refuses a malformed Motif id or list rather than skipping it", () => {
    expect(errorOf(liveScopes("tonic:read", ["Tonic"])).type).toBe("InvalidName");
    expect(errorOf(checkLiveScopes("tonic:read", ["motif-tonic"])).type).toBe("InvalidName");
    for (const b of [1, null, {}, "\ud800"] as unknown as string[]) {
      expect(errorOf(liveScopes("tonic:read", [b])).type).toBe("MalformedInput");
      expect(errorOf(checkLiveScopes("tonic:read", [b])).type).toBe("MalformedInput");
    }
    expect(errorOf(liveScopes("tonic:read", "tonic" as unknown as string[])).type).toBe("MalformedInput");
  });
});

describe("security: identity confusion", () => {
  it("refuses look-alike @, a second @, the Kelvin sign, a dotless i and any non-ASCII character", () => {
    for (const bad of ["owner＠example.test", "a@b@example.test", "Kelvin@example.test", "admın@example.test", "ownér@example.test", "owner​@example.test"]) {
      expect(errorOf(normaliseEmail(bad)).type, bad).toBe("InvalidEmail");
    }
  });

  it("never echoes a refused address", () => {
    const e = errorOf(normaliseEmail("zqxmarker\r\n@example.test"));
    expect(e.type).toBe("InvalidEmail");
    expect(JSON.stringify(e)).not.toContain("zqx");
  });

  it("refuses chat as the subject of a token-path call context", () => {
    const bound = new BoundMotifs();
    value(bound.acceptManifest("MOTIF_FUGUE", FUGUE));
    const ctx = { issuer: TEST_ISSUER, subject: "chat", grant: "grant-1", token_scopes: "fugue:write", request: "req-1" };
    expect(errorOf(bound.claimsForCall(ctx, "fugue.edit", TEST_NOW))).toEqual({ type: "InvalidOpaqueId", detail: { kind: "SubjectId", len: 4 } });
  });

  it("refuses a chat call context holding a Private scope or an unlisted Scope", () => {
    const bound = new BoundMotifs();
    value(bound.acceptManifest("MOTIF_FUGUE", FUGUE));
    for (const extra of ["fugue:write", "tonic:write"]) {
      const ctx = { issuer: TEST_ISSUER, grant: "grant-1", token_scopes: `fugue:read ${extra}`.split(" ").sort().join(" "), request: "req-1" };
      expect(errorOf(bound.chatClaimsForCall(ctx, "fugue.ask", TEST_NOW))).toEqual({ type: "ScopesNotGrantable", detail: extra });
    }
  });
});

describe("security: chat claims (code review round 1)", () => {
  it("refuses to sign claims whose Subject is chat and that hold a Scope beyond the Public scope set", async () => {
    const s = await signer(TEST_KEY, await testKeys());
    const chat = (scopes: string[]) => callClaims({ audience: "fugue", subject: "chat", scopes }, "fugue.ask");
    for (const extra of ["fugue:read_private", "fugue:write"]) {
      const r = await signClaims(chat(["fugue:read", extra].sort()), s);
      expect(r.ok).toBe(false);
      expect("value" in r).toBe(false);
      // Claims JSON that breaks a claims rule is MalformedClaims at the edge; Rust names the Scope.
      expect(errorOf(r)).toEqual({ type: "MalformedClaims", detail: "claims are not of the right shape" });
    }
    expect(typeof value(await signClaims(chat(["fugue:read", "fugue:respond"]), s))).toBe("string");
  });
});

describe("security: enumeration (D-196)", () => {
  it("answers a Tool behind a non-Public Scope as unknown, at Cadence and at the Motif", async () => {
    const bound = new BoundMotifs();
    value(bound.acceptManifest("MOTIF_FUGUE", FUGUE));
    const ctx = (token_scopes: string) => ({ issuer: TEST_ISSUER, subject: TEST_SUBJECT, grant: "grant-1", token_scopes, request: "req-1" });
    // The same answer as a Tool the manifest doesn't list, naming only the Tool asked for.
    expect(errorOf(bound.claimsForCall(ctx("fugue:read"), "fugue.gone", TEST_NOW))).toEqual({ type: "UnknownTool", detail: "fugue.gone" });
    expect(errorOf(bound.claimsForCall(ctx("fugue:read"), "fugue.edit", TEST_NOW))).toEqual({ type: "UnknownTool", detail: "fugue.edit" });
    expect(errorOf(bound.claimsForCall(ctx("fugue:read"), "fugue.reply", TEST_NOW))).toEqual({ type: "ScopeNotGranted", detail: "fugue:respond" });

    const keys = await testKeys();
    const claims = value(claimsFor(value(bound.claimsForCall(ctx("fugue:read"), "fugue.ask", TEST_NOW)), NO_TEXTS));
    const manifest = value(parseManifest(FUGUE));
    // Claims for that very Tool, with a Scope that doesn't allow it: the Motif answers as Cadence did.
    const asked = async (tool: string) => {
      const signed = value(await signClaims({ ...claims, call: { ...claims.call, tool } }, await signer(TEST_KEY, keys)));
      return errorOf(authorizeCall(manifest, received(tool), value(await verifyClaims(signed, keys, "fugue", TEST_NOW))));
    };
    expect(await asked("fugue.edit")).toEqual({ type: "UnknownTool", detail: "fugue.edit" });
    expect(await asked("fugue.reply")).toEqual({ type: "ScopeNotGranted", detail: "fugue:respond" });
  });
});

describe("security: oversized and malformed input", () => {
  it("refuses an oversized email or scope request by length, with the error Rust gives, before copying it in", () => {
    const longEmail = `${" ".repeat(400)}a@example.test`;
    const e = errorOf(normaliseEmail(longEmail));
    expect(e.type).toBe("EmailTooLong");
    expect(e).toEqual({ type: "EmailTooLong", detail: { len: longEmail.length } });
    const longScope = "fugue:read ".repeat(1000).trim();
    expect(errorOf(splitScopeRequest(longScope))).toEqual({ type: "ScopeRequestTooLarge", detail: { len: longScope.length } });
    const wide = "é".repeat(200);
    expect(errorOf(normaliseEmail(wide)).type).toBe("EmailTooLong");
  });

  it("gives MalformedInput for wrong types and lone surrogates", () => {
    const bad = [1, null, {}, ["fugue:read"], "\ud800"] as unknown as string[];
    for (const b of bad) {
      expect(errorOf(normaliseEmail(b)).type).toBe("MalformedInput");
      expect(errorOf(grantScopes(b, VISITOR, OWNER)).type).toBe("MalformedInput");
      expect(errorOf(grantableScopes(b, OWNER)).type).toBe("MalformedInput");
      expect(errorOf(isOwner(VISITOR, b)).type).toBe("MalformedInput");
      expect(errorOf(checkHeldScopes("fugue:read", b, OWNER)).type).toBe("MalformedInput");
    }
    for (const b of [1, null, {}, "\ud800"] as unknown as string[]) {
      expect(errorOf(splitScopeRequest(b)).type).toBe("MalformedInput");
    }
    expect(errorOf(subjectIdFromDigest("AAAA" as unknown as Uint8Array)).type).toBe("MalformedInput");
    expect(errorOf(subjectIdFromDigest(new Uint8Array(31)))).toEqual({ type: "InvalidOpaqueId", detail: { kind: "SubjectDigest", len: 31 } });
  });
});

describe("security: the Reach Page (FUG-0019, D-463; CAD-0014, D-429)", () => {
  const PREVIEW = "fugue:preview";
  const PAGES = [PREVIEW, "repertoire:confirmed", "repertoire:review"];
  const SHARED = manifestJson("fugue", [...FUGUE_TOOLS, ["fugue.shared_draft", PREVIEW]]);

  it("is granted to nobody, the Owner included, and held by no token or chat", () => {
    expect(value(pageScopes())).toEqual(PAGES);
    for (const who of [OWNER, VISITOR, "chat"]) {
      for (const page of PAGES) {
        expect(value(grantableScopes(who, OWNER))).not.toContain(page);
        expect(value(grantScopes(`fugue:read ${page}`, who, OWNER))).toEqual(["fugue:read"]);
        expect(errorOf(checkHeldScopes(page, who, OWNER))).toEqual({ type: "ScopesNotGrantable", detail: page });
      }
    }
  });

  it("lists its Tool for no Scope string, and refuses it in a token's and the chat's context", () => {
    const bound = new BoundMotifs();
    value(bound.acceptManifest("MOTIF_FUGUE", SHARED));
    expect(value(bound.visibleTools(`${PREVIEW} fugue:read`)).map((t) => t.name)).toEqual(["fugue.ask"]);
    const chat = { issuer: TEST_ISSUER, grant: "page", token_scopes: PREVIEW, request: "req-1" };
    const refused = { type: "ScopesNotGrantable", detail: PREVIEW };
    expect(errorOf(bound.chatClaimsForCall(chat, "fugue.shared_draft", TEST_NOW))).toEqual(refused);
    expect(errorOf(bound.claimsForCall({ ...chat, subject: OWNER }, "fugue.shared_draft", TEST_NOW))).toEqual(refused);
    // The Tool itself is an unknown one to the Owner's token.
    expect(errorOf(bound.claimsForCall({ ...chat, subject: OWNER, token_scopes: "fugue:write" }, "fugue.shared_draft", TEST_NOW)).type).toBe("UnknownTool");
  });
});

describe("the access policy", () => {
  it("gives the Public scope set and the chat model's set, both from WASM", () => {
    expect(value(publicScopes())).toEqual(PUBLIC);
    expect(value(chatModelScopes())).toEqual(["arpeggio:read", "cadence:read", "echo:read", "fugue:read", "repertoire:read", "tonic:read"]);
    expectTypeOf(publicScopes()).toEqualTypeOf<import("@polyphony/counterpoint").Result<ScopeSet>>();
  });

  it("grants the Owner every Private scope and a Visitor the Public ones", () => {
    expect(value(grantableScopes(VISITOR, OWNER))).toEqual(PUBLIC);
    expect(value(grantableScopes(OWNER, OWNER))).toHaveLength(20);
    expect(value(isOwner(OWNER, OWNER))).toBe(true);
  });

  it("gives the agents' set, knows it exactly and in any order, and says what can publish (FER-0017, FER-0026)", () => {
    expect(value(ownerAgentScopes())).toEqual(["fugue:read", "fugue:read_private", "fugue:write", "repertoire:propose", "repertoire:read", "repertoire:shelf", "tonic:read"]);
    expect(value(isOwnerAgents("tonic:read fugue:write repertoire:shelf fugue:read fugue:read_private repertoire:read repertoire:propose"))).toBe(true);
    for (const other of ["", "repertoire:read", "repertoire:propose repertoire:read repertoire:shelf", "fugue:read repertoire:propose repertoire:read repertoire:shelf tonic:read", "fugue:read fugue:read_private fugue:write repertoire:propose repertoire:read repertoire:shelf tonic:read repertoire:curate"]) {
      expect(value(isOwnerAgents(other)), other).toBe(false);
    }
    expect(value(canPublish(value(ownerAgentScopes()).join(" ")))).toBe(true);
    expect(value(canPublish("repertoire:propose repertoire:shelf"))).toBe(false);
    expect(value(canPublish("fugue:read antiphon:write"))).toBe(true);
    for (const bad of [undefined, 7, "repertoire:*"] as unknown as string[]) {
      expect(isOwnerAgents(bad).ok).toBe(false);
      expect(canPublish(bad).ok).toBe(false);
    }
  });

  it("splits offline_access out of a scope request and defaults an empty one to the Public scope set", () => {
    const r: ScopeRequest = value(splitScopeRequest("fugue:read offline_access"));
    expect(r).toEqual({ scopes: ["fugue:read"], offline_access: true, defaulted: false });
    for (const none of [undefined, "", "offline_access"]) {
      const d = value(splitScopeRequest(none));
      expect(d.scopes).toEqual(PUBLIC);
      expect(d.defaulted).toBe(true);
      expect(value(grantScopes(d.scopes.join(" "), OWNER, OWNER))).toEqual(PUBLIC);
    }
  });

  it("normalises an email by trimming and lower-casing, keeping plus tags and dots", () => {
    expect(value(normaliseEmail("  Visitor.Name+Tag@Example.TEST "))).toBe("visitor.name+tag@example.test");
  });

  it("turns a 32-byte digest from Web Crypto into a SubjectId", async () => {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("a test pepper, not a real one"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const email = value(normaliseEmail("Visitor@Example.test"));
    const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(email)));
    const id = value(subjectIdFromDigest(digest));
    expect(id).toMatch(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
    expect(value(subjectIdFromDigest(digest))).toBe(id);
    expect(value(subjectIdFromDigest(new Uint8Array(32)))).toBe("A".repeat(43));
  });

  it("issues claims for a chat call whose subject is chat", () => {
    const bound = new BoundMotifs();
    value(bound.acceptManifest("MOTIF_FUGUE", FUGUE));
    const claims = value(claimsFor(value(bound.chatClaimsForCall({ issuer: TEST_ISSUER, grant: "grant-1", token_scopes: "antiphon:send fugue:read fugue:respond", request: "req-1" }, "fugue.ask", TEST_NOW)), NO_TEXTS));
    expect(claims.subject).toBe("chat");
    expect(claims.scopes).toEqual(["fugue:read"]);
  });
});
