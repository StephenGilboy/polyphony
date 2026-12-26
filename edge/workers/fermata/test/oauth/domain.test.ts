// FER-0004's pure rules (src/domain/oauth/), in the Workers runtime because
// Counterpoint's WASM runs there. Every decision is Counterpoint's; these
// check Fermata hands it the right things and keeps what it says.
import { publicScopes } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import {
  OAUTH_PATHS,
  RECORD_GRACE_SECONDS,
  authorizationServerOptions,
  clientIdFits,
  clientLabel,
  codeExchange,
  decideAuthorization,
  endEntry,
  grantNamed,
  grantProps,
  livePublicScopes,
  readTokenProps,
  releasableScopes,
  refresh,
  retiredByRefresh,
  tokenAnswer,
  tokenScopes,
} from "../../src/domain/oauth/index.ts";
import { MAX_CHARS, visibleName } from "../../src/domain/audit/audit.ts";
import { LIFETIMES, identityOf, oauthOf } from "../fixtures/config.ts";

/** Every Motif with a Scope, for the rules D-379 leaves alone: nothing is narrowed. */
const ALL_LIVE = ["antiphon", "arpeggio", "echo", "fugue", "repertoire", "tonic"] as const;
/** Production today (D-379): Tonic alone. */
const TONIC_ONLY = ["tonic"] as const;
/** Staging today: Echo and Tonic. */
const ECHO_TONIC = ["echo", "tonic"] as const;

const owner = identityOf("staging").ownerSubjectId;
const visitor = { subjectId: "FixtureVisitor".padEnd(43, "A"), kind: "Visitor" as const };
const ownerSubject = { subjectId: owner, kind: "Owner" as const };
const PUBLIC = (() => {
  const p = publicScopes();
  if (!p.ok) throw new Error("no public scopes");
  return p.value;
})();
const CLIENT = { id: "client-fixture-1", label: "Fixture Client" };
const NOW = 1_800_000_000;

describe("authorizationServerOptions", () => {
  it("names the issuer, the one resource, the three endpoints under /oauth, CIMD on and the Public scope set plus offline_access", () => {
    const { issuer, resource } = oauthOf("staging");
    const r = authorizationServerOptions({ issuer, resource, lifetimes: LIFETIMES, liveMotifs: ALL_LIVE });
    if (!r.ok) throw new Error("options refused");
    const o = r.value;
    expect(o.issuer).toBe(issuer);
    expect(o.resources).toEqual([resource]);
    expect([o.authorizeEndpoint, o.tokenEndpoint, o.clientRegistrationEndpoint]).toEqual([
      `${new URL(issuer).origin}${OAUTH_PATHS.authorize}`,
      `${new URL(issuer).origin}${OAUTH_PATHS.token}`,
      `${new URL(issuer).origin}${OAUTH_PATHS.register}`,
    ]);
    expect(o.scopesSupported).toEqual([...PUBLIC, "offline_access"]);
    expect(o.clientIdMetadataDocumentEnabled).toBe(true);
    expect(o.accessTokenTTL).toBe(LIFETIMES.access_token);
    expect(o.refreshTokenIdleTTL).toBeUndefined();
    expect(o.allowTokenExchangeGrant).toBe(false);
    expect(OAUTH_PATHS.metadata).toBe("/.well-known/oauth-authorization-server/oauth");
  });
});

describe("security: redirects to an app's own scheme (FER-0014)", () => {
  it("are refused, which the box on the consent and Owner code pages depends on: it sees only a host, and cursor://some.host/ goes to a program on this device", () => {
    const { issuer, resource } = oauthOf("staging");
    const r = authorizationServerOptions({ issuer, resource, lifetimes: LIFETIMES, liveMotifs: ALL_LIVE });
    if (!r.ok) throw new Error("options refused");
    // Before turning this on, give clientIdentity (src/domain/oauth/client_identity.ts) the redirect's scheme too.
    expect(r.value.allowPrivateUseRedirectUris).toBe(false);
  });
});

describe("the record grace", () => {
  it("is six hours, far above the library's 60 s refresh_token_expired floor, so a late refresh reaches Fermata's callback", () => {
    expect(RECORD_GRACE_SECONDS).toBe(6 * 60 * 60);
    expect(RECORD_GRACE_SECONDS).toBeGreaterThanOrEqual(10 * 60);
  });
});

describe("decideAuthorization", () => {
  it("gives a Visitor asking for nothing the Public scope set", () => {
    expect(decideAuthorization(visitor, undefined, owner, ALL_LIVE, "asked")).toEqual({ kind: "Complete", scopes: PUBLIC });
  });

  it("gives a Visitor asking for a Private scope only what grant_scopes allows", () => {
    expect(decideAuthorization(visitor, "fugue:read fugue:write", owner, ALL_LIVE, "asked")).toEqual({ kind: "Complete", scopes: ["fugue:read"] });
  });

  it("accepts offline_access without granting it as a Scope", () => {
    expect(decideAuthorization(visitor, "echo:read offline_access", owner, ALL_LIVE, "asked")).toEqual({ kind: "Complete", scopes: ["echo:read"] });
  });

  it("holds an Owner request that would grant a Private scope (FER-0007), and completes a Public one", () => {
    expect(decideAuthorization(ownerSubject, "fugue:write", owner, ALL_LIVE, "asked")).toEqual({ kind: "Held", scopes: ["fugue:write"] });
    expect(decideAuthorization(ownerSubject, "fugue:read", owner, ALL_LIVE, "asked")).toEqual({ kind: "Complete", scopes: ["fugue:read"] });
  });

  it("refuses a malformed scope request, and one that would grant nothing, with invalid_scope", () => {
    expect(decideAuthorization(visitor, "fugue:*", owner, ALL_LIVE, "asked")).toEqual({ kind: "Refused", error: "invalid_scope" });
    expect(decideAuthorization(visitor, "nosuch:thing", owner, ALL_LIVE, "asked")).toEqual({ kind: "Refused", error: "invalid_scope" });
  });
});

describe("security: the Owner gives an app the agents' Scopes in place of what it asked for (FER-0017, FER-0025)", () => {
  const AGENTS = ["fugue:read", "repertoire:propose", "repertoire:read", "repertoire:shelf", "tonic:read"];
  const REFUSED = { kind: "Refused", error: "invalid_scope" };
  const requests = [undefined, "", "repertoire:read", AGENTS.join(" "), "repertoire:curate fugue:write tonic:read", "tonic:read offline_access"];

  it("holds exactly the five for the Owner's code, whatever the app asked for", () => {
    for (const asked of requests) expect(decideAuthorization(ownerSubject, asked, owner, ALL_LIVE, "agents"), asked).toEqual({ kind: "Held", scopes: AGENTS });
  });

  it("refuses a Visitor's, also one whose Subject says it is the Owner", () => {
    for (const asked of requests) {
      expect(decideAuthorization(visitor, asked, owner, ALL_LIVE, "agents"), asked).toEqual(REFUSED);
      expect(decideAuthorization({ ...visitor, kind: "Owner" }, asked, owner, ALL_LIVE, "agents"), asked).toEqual(REFUSED);
    }
  });

  it.each(["fugue", "repertoire", "tonic"])("refuses it while %s isn't live, and never gives part of it", (gone) => {
    const live = ALL_LIVE.filter((m) => m !== gone);
    for (const asked of [...requests, "echo:read"]) expect(decideAuthorization(ownerSubject, asked, owner, live, "agents"), asked).toEqual(REFUSED);
    expect(decideAuthorization(ownerSubject, undefined, owner, [], "agents")).toEqual(REFUSED);
  });

  it("refuses it for a request that is Refused by itself: malformed, or granting nothing", () => {
    for (const asked of ["fugue:*", "nosuch:thing", "cadence:admin"]) {
      expect(decideAuthorization(ownerSubject, asked, owner, ALL_LIVE, "agents"), asked).toEqual(REFUSED);
      expect(decideAuthorization(ownerSubject, asked, owner, ALL_LIVE, "asked"), asked).toEqual(REFUSED);
    }
  });

  it("refuses a choice it doesn't know, and one left out", () => {
    for (const choice of [undefined, "", "Agents", "both"]) expect(decideAuthorization(ownerSubject, undefined, owner, ALL_LIVE, choice as "asked"), choice).toEqual(REFUSED);
  });

  it("changes nothing for what the app asked for", () => {
    expect(decideAuthorization(ownerSubject, AGENTS.join(" "), owner, ALL_LIVE, "asked")).toEqual({ kind: "Held", scopes: AGENTS });
    expect(decideAuthorization(ownerSubject, "repertoire:read", owner, ALL_LIVE, "asked")).toEqual({ kind: "Complete", scopes: ["repertoire:read"] });
    expect(decideAuthorization(visitor, AGENTS.join(" "), owner, ALL_LIVE, "asked")).toEqual({ kind: "Complete", scopes: ["fugue:read", "repertoire:read", "tonic:read"] });
  });

  it("answers a token the Grant's Scopes only when the Grant is exactly the five", () => {
    expect(tokenScopes(AGENTS.join(" "))).toEqual(AGENTS);
    for (const other of ["", "repertoire:read", "repertoire:propose repertoire:read repertoire:shelf", `${AGENTS.join(" ")} repertoire:curate`, "fugue:read", "repertoire:*"]) expect(tokenScopes(other), other).toBeNull();
  });
});

describe("only live Motifs' Scopes (D-379, FU-746)", () => {
  const { issuer, resource } = oauthOf("production");
  const optionsFor = (liveMotifs: readonly string[]) => {
    const r = authorizationServerOptions({ issuer, resource, lifetimes: LIFETIMES, liveMotifs });
    if (!r.ok) throw new Error("options refused");
    return r.value.scopesSupported;
  };

  it("Given production with Tonic alone live, when the metadata is built, then it offers tonic:read, Cadence's own cadence:read (D-433) and offline_access only", () => {
    expect(optionsFor(TONIC_ONLY)).toEqual(["cadence:read", "tonic:read", "offline_access"]);
    expect(livePublicScopes(TONIC_ONLY)).toEqual({ ok: true, value: ["cadence:read", "tonic:read"] });
  });

  it("Given staging with Echo and Tonic live, when the metadata is built, then it offers their Public Scopes and Cadence's own", () => {
    expect(optionsFor(ECHO_TONIC)).toEqual(["cadence:read", "echo:read", "tonic:read", "offline_access"]);
  });

  it("Given a Visitor asking for no Scope on production, when authorized, then the Grant holds cadence:read and tonic:read only, never antiphon:send or fugue:respond", () => {
    expect(decideAuthorization(visitor, undefined, owner, TONIC_ONLY, "asked")).toEqual({ kind: "Complete", scopes: ["cadence:read", "tonic:read"] });
  });

  it("Given a Visitor naming a Scope of a Motif that isn't live, when authorized, then it is left out, and a request naming only such Scopes is refused invalid_scope", () => {
    expect(decideAuthorization(visitor, "tonic:read antiphon:send", owner, TONIC_ONLY, "asked")).toEqual({ kind: "Complete", scopes: ["tonic:read"] });
    expect(decideAuthorization(visitor, "fugue:read fugue:respond", owner, TONIC_ONLY, "asked")).toEqual({ kind: "Refused", error: "invalid_scope" });
    // With no Motif live, only Cadence's own Scope is left to grant (D-433).
    expect(decideAuthorization(visitor, undefined, owner, [], "asked")).toEqual({ kind: "Complete", scopes: ["cadence:read"] });
  });

  it("Given the Owner asking for Private Scopes, when authorized, then only the live Motif's are held for the TOTP step", () => {
    expect(decideAuthorization(ownerSubject, "tonic:write fugue:write antiphon:write", owner, TONIC_ONLY, "asked")).toEqual({ kind: "Held", scopes: ["tonic:write"] });
    expect(decideAuthorization(ownerSubject, "fugue:write", owner, TONIC_ONLY, "asked")).toEqual({ kind: "Refused", error: "invalid_scope" });
  });

  it("security: Given a Visitor naming cadence:read_private, when authorized, then it is left out, and the Owner naming it is held for the TOTP step (CAD-0008)", () => {
    expect(decideAuthorization(visitor, "cadence:read cadence:read_private", owner, TONIC_ONLY, "asked")).toEqual({ kind: "Complete", scopes: ["cadence:read"] });
    expect(decideAuthorization(visitor, "cadence:read_private", owner, TONIC_ONLY, "asked")).toEqual({ kind: "Refused", error: "invalid_scope" });
    expect(decideAuthorization(ownerSubject, "cadence:read cadence:read_private", owner, TONIC_ONLY, "asked")).toEqual({ kind: "Held", scopes: ["cadence:read", "cadence:read_private"] });
  });

  it("Given a Grant made when every Public Scope was granted, when its token is checked, then it is refused, and one holding only live Scopes is answered", () => {
    const pub = PUBLIC.join(" ");
    const ex = codeExchange(grantProps(visitor, PUBLIC, CLIENT, 0), "grantFixture2", NOW, LIFETIMES);
    if (!ex.ok) throw new Error("refused");
    const named = { subjectId: visitor.subjectId, grantId: "grantFixture2" };
    const validated = { userId: visitor.subjectId, props: ex.value.newProps, scope: [...PUBLIC], expiresAt: NOW + 1800 };
    expect(tokenAnswer(validated, named, false, owner, TONIC_ONLY)).toEqual({ ok: false });
    expect(tokenAnswer(validated, named, false, owner, ECHO_TONIC)).toEqual({ ok: false });
    expect(tokenAnswer(validated, named, false, owner, ALL_LIVE)).toEqual({ ok: true, subjectId: visitor.subjectId, grantId: "grantFixture2", scopes: pub, expiresAt: NOW + 1800 });
    const narrow = { ...validated, scope: ["tonic:read"] };
    expect(tokenAnswer(narrow, named, false, owner, TONIC_ONLY)).toEqual({ ok: true, subjectId: visitor.subjectId, grantId: "grantFixture2", scopes: "tonic:read", expiresAt: NOW + 1800 });
  });

  it("Given a held Owner Grant holding a Scope of a Motif that isn't live, when it would be released, then nothing is released", () => {
    expect(releasableScopes(owner, "tonic:write", owner, TONIC_ONLY)).toEqual(["tonic:write"]);
    expect(releasableScopes(owner, "tonic:write fugue:write", owner, TONIC_ONLY)).toBeNull();
    expect(releasableScopes(owner, "tonic:write fugue:write", owner, ALL_LIVE)).toEqual(["tonic:write", "fugue:write"]);
  });
});

describe("Grant and token props", () => {
  it("hold the SubjectId, its kind, the Scopes and the client, never an email, frozen", () => {
    const p = grantProps(visitor, ["echo:read", "fugue:read"], CLIENT, 0);
    expect(p).toEqual({ subjectId: visitor.subjectId, kind: "Visitor", scopes: "echo:read fugue:read", client: CLIENT, lockdownMark: 0 });
    expect(Object.isFrozen(p)).toBe(true);
    expect(JSON.stringify(p)).not.toMatch(/@/);
  });

  it("at the code exchange fix the Grant's expiry from Counterpoint, cut the Access token to it and keep the record a grace longer", () => {
    const p = grantProps(visitor, ["echo:read"], CLIENT, 0);
    const r = codeExchange(p, "grant-fixture-1", NOW, LIFETIMES);
    if (!r.ok) throw new Error("refused");
    expect(r.value.expiresAt).toBe(NOW + LIFETIMES.grant_visitor);
    expect(r.value.accessTokenTTL).toBe(LIFETIMES.access_token);
    expect(r.value.refreshTokenTTL).toBe(LIFETIMES.grant_visitor + RECORD_GRACE_SECONDS);
    expect(r.value.newProps).toEqual({ ...p, grantId: "grant-fixture-1", expiresAt: NOW + LIFETIMES.grant_visitor });
    const o = codeExchange(grantProps(ownerSubject, ["echo:read"], CLIENT, 0), "grant-fixture-2", NOW, LIFETIMES);
    expect(o.ok && o.value.expiresAt).toBe(NOW + LIFETIMES.grant_owner);
  });

  it("refuses props that aren't Fermata's", () => {
    for (const bad of [null, {}, { subjectId: "x" }, { ...grantProps(visitor, ["echo:read"], CLIENT, 0), kind: "Chat" }]) {
      expect(codeExchange(bad, "grant-fixture-1", NOW, LIFETIMES).ok).toBe(false);
      expect(readTokenProps(bad)).toBeNull();
    }
  });

  it("at refresh give the Access token Counterpoint's life, never past the Grant, and Expired once the Grant is", () => {
    const ex = codeExchange(grantProps(visitor, ["echo:read"], CLIENT, 0), "grant-fixture-1", NOW, LIFETIMES);
    if (!ex.ok) throw new Error("refused");
    const props = ex.value.newProps;
    expect(refresh(props, NOW + 10, LIFETIMES)).toEqual({ kind: "Refresh", accessTokenTTL: LIFETIMES.access_token });
    expect(refresh(props, props.expiresAt - 600, LIFETIMES)).toEqual({ kind: "Refresh", accessTokenTTL: 600 });
    expect(refresh(props, props.expiresAt - 59, LIFETIMES)).toEqual({ kind: "Expired" });
    expect(refresh(props, props.expiresAt + 1, LIFETIMES)).toEqual({ kind: "Expired" });
    expect(refresh({ nope: true }, NOW, LIFETIMES)).toEqual({ kind: "Invalid" });
  });
});

describe("grantNamed", () => {
  const sid = visitor.subjectId;
  it("reads the SubjectId and Grant id prefix of a code or token", () => {
    expect(grantNamed(`${sid}:AbCd_-12:secret`)).toEqual({ subjectId: sid, grantId: "AbCd_-12" });
  });
  it.each([[""], ["a:b:c"], [`${sid}:grant`], [`${sid}:gr ant:s`], [`${sid}:${"g".repeat(65)}:s`], [`${sid}::s`], [`${sid}:g:s:t`], [42]])("refuses %j", (t) => {
    expect(grantNamed(t)).toBeNull();
  });
});

describe("tokenAnswer", () => {
  const ex = codeExchange(grantProps(visitor, ["echo:read"], CLIENT, 0), "grantFixture1", NOW, LIFETIMES);
  if (!ex.ok) throw new Error("refused");
  const props = ex.value.newProps;
  const validated = { userId: visitor.subjectId, props, scope: ["echo:read"], audience: oauthOf("staging").resource, expiresAt: NOW + 1800, clientId: CLIENT.id };
  const named = { subjectId: visitor.subjectId, grantId: "grantFixture1" };

  it("answers the SubjectId, Grant id, Scopes and expiry of a good token", () => {
    expect(tokenAnswer(validated, named, false, owner, ALL_LIVE)).toEqual({ ok: true, subjectId: visitor.subjectId, grantId: "grantFixture1", scopes: "echo:read", expiresAt: NOW + 1800 });
  });

  it("gives one refusal for an ended Grant, a mismatched prefix or Subject, bad props, no token, or Scopes the Subject may not hold", () => {
    const refusals = [
      tokenAnswer(validated, named, true, owner, ALL_LIVE),
      tokenAnswer(null, named, false, owner, ALL_LIVE),
      tokenAnswer(validated, null, false, owner, ALL_LIVE),
      tokenAnswer(validated, { ...named, grantId: "other" }, false, owner, ALL_LIVE),
      tokenAnswer(validated, { ...named, subjectId: "Other".padEnd(43, "A") }, false, owner, ALL_LIVE),
      tokenAnswer({ ...validated, userId: "Other".padEnd(43, "A") }, named, false, owner, ALL_LIVE),
      tokenAnswer({ ...validated, props: { ...props, grantId: "other" } }, named, false, owner, ALL_LIVE),
      tokenAnswer({ ...validated, props: {} }, named, false, owner, ALL_LIVE),
      tokenAnswer({ ...validated, scope: ["fugue:write"] }, named, false, owner, ALL_LIVE),
    ];
    for (const r of refusals) expect(r).toEqual({ ok: false });
  });
});

describe("endEntry: an end entry only on proof, once", () => {
  const live = { granted: true, ended: false };
  it.each([
    ["second_redemption", "revoked"],
    ["code_replayed", "revoked"],
    ["client_mismatch", "revoked"],
    ["refresh_revoked", "revoked"],
    ["refresh_reused", "revoked"],
    ["expired", "expired"],
    ["subject_revoked", "revoked"],
    ["owner_revoked", "revoked_by_owner"],
    ["scope_not_live", "revoked"],
  ] as const)("%s on a live Grant writes %s", (proof, want) => {
    expect(endEntry(proof, live)).toBe(want);
  });
  it("writes nothing without proof (a missing record is none), for a Grant never granted, or one already ended", () => {
    expect(endEntry(null, live)).toBeNull();
    expect(endEntry("code_replayed", { granted: false, ended: false })).toBeNull();
    expect(endEntry("expired", { granted: true, ended: true })).toBeNull();
  });
});

describe("clients", () => {
  it("carries a plain name as its Client label, as given", () => {
    expect(clientLabel("Fixture Client <b>")).toEqual({ ok: true, value: "Fixture Client <b>" });
  });
  it.each([[undefined], [""], ["a‮b"], ["a​b"], ["a\u0000b"], ["x".repeat(MAX_CHARS.client_name + 1)], [7]])("refuses %j as a Client label", (n) => {
    expect(clientLabel(n)).toEqual({ ok: false });
  });
  it.each([
    ["a space", " "],
    ["no-break spaces", "\u00a0\u00a0"],
    ["an ideographic space", "\u3000"],
    ["a line separator", "\u2028"],
    ["the empty Braille cell", "\u2800"],
    ["the Khmer inherent vowels", "\u17b4\u17b5"],
    ["tag characters", "\u{e0020}\u{e0041}"],
    ["a supplementary variation selector", "\u{e0100}"],
    ["the null notehead", "\u{1d159}"],
    ["the blank hieroglyphs", "\u{13441}\u{13442}"],
    ["a combining mark with no letter", "\u034f\u0301"],
    ["a private-use character", "\ue000"],
    ["the object replacement character", "\ufffc"],
    ["an object replacement character between spaces", " \ufffc\u3000"],
    ["a mix of them", " \u2800\u3000 "],
  ])("security: refuses a name that would look blank on the page: %s", (_, n) => {
    expect(clientLabel(n)).toEqual({ ok: false });
  });
  it("security: a Hangul filler is nothing to see by this rule alone, not only because the Audit log refuses it", () => {
    for (const filler of ["\u115f", "\u1160", "\u3164", "\uffa0"]) expect(visibleName(filler)).toBe(false);
  });
  it.each(["Fixture\u2028Client", "Fixture\u2029Client", "Fixture Client\u2028", "Fixture\nClient", "Fixture\r\nClient", "Fixture\u0085Client"])("security: refuses a name that could be shown on more than one line: %j", (n) => {
    expect(clientLabel(n)).toEqual({ ok: false });
  });
  it.each(["C", "7", "?", "→", "🎹", "名", "ا", "हि", " Padded Client ", "Fixture\u00a0Client", "𓂀", "app.example.test"])("keeps a name a person can see, exactly as given: %j", (n) => {
    expect(clientLabel(n)).toEqual({ ok: true, value: n });
  });
  it("fits a client id the Audit log can hold, and no longer", () => {
    expect(clientIdFits("c".repeat(MAX_CHARS.client_id))).toBe(true);
    expect(clientIdFits("c".repeat(MAX_CHARS.client_id + 1))).toBe(false);
    expect(clientIdFits("")).toBe(false);
  });
});

describe("retiredByRefresh: the refresh token ids a rotation retires, and when (FU-725, FU-734, FU-944, D-357)", () => {
  const [a, b, c] = ["a".repeat(64), "b".repeat(64), "c".repeat(64)];
  it("presenting the current token retires the previous one, before the rotation", () => {
    expect(retiredByRefresh({ current: b, previous: a }, b)).toEqual({ first: [a], last: [] });
  });
  it("presenting the previous one (the one-step grace) retires the current one before the rotation and the presented one after it, so the grace is used once", () => {
    expect(retiredByRefresh({ current: b, previous: a }, a)).toEqual({ first: [b], last: [a] });
    expect(retiredByRefresh({ current: null, previous: a }, a)).toEqual({ first: [], last: [a] });
  });
  it("retires nothing for the first rotation or a token in both slots, and knows no rotation for a token in neither", () => {
    expect(retiredByRefresh({ current: a, previous: null }, a)).toEqual({ first: [], last: [] });
    expect(retiredByRefresh({ current: a, previous: a }, a)).toEqual({ first: [], last: [] });
    expect(retiredByRefresh({ current: b, previous: a }, c)).toBeNull();
    expect(retiredByRefresh({ current: null, previous: null }, a)).toBeNull();
  });
});
