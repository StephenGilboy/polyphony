// FER-0017, FER-0025, FER-0026: a Grant that holds exactly the agents' Scopes keeps them all at
// every refresh, whatever the client names, and any other Grant is narrowed as
// before. Through the real library, on real local D1 and KV, from the Owner's
// code to the token Cadence asks about.
import { publicScopes } from "@polyphony/counterpoint";
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { LIVE_COMPONENTS, identityOf } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { auditFor, fermataFor, grantOf, holdClockPerTest, registered, waitingForm } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
const FIXTURE_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const AGENTS = "fugue:read fugue:read_private fugue:write repertoire:propose repertoire:read repertoire:shelf tonic:read";
/** The agents' sets before: until FER-0025, and until FER-0026's PR 2. */
const FIRST = "repertoire:propose repertoire:read repertoire:shelf";
const SECOND = "fugue:read repertoire:propose repertoire:read repertoire:shelf tonic:read";
const CURATE = "repertoire:curate";
/** What a standard client repeats: the Public Scopes this environment offers. */
const NAMES_PUBLIC = (() => {
  const p = publicScopes();
  if (!p.ok) throw new Error("no public scopes");
  return p.value.join(" ");
})();

type F = ReturnType<typeof fermataFor>;
type Pair = { readonly access_token: string; readonly refresh_token: string; readonly scope: string };

const sorted = (scope: string) => scope.split(" ").sort().join(" ");

async function codeNow(): Promise<string> {
  const bytes = decodeOwnerTotpSecret(FIXTURE_SECRET);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000));
}

/** The Owner's Grant with `scope`, released by a code from the authenticator and exchanged (naming `atExchange`, if any). */
async function ownerGrant(scope: string, atExchange?: string): Promise<{ f: F; clientId: string; tokens: Pair }> {
  const f = fermataFor({ email: identityOf("staging").ownerEmail, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
  const clientId = await registered(f);
  const { verifier, challenge } = await pkce();
  const waiting = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope });
  const cookie = waiting.headers.getSetCookie().find((c) => c.startsWith(`${OWNER_GRANT_COOKIE}=`))?.split(";")[0];
  if (cookie === undefined) throw new Error(`not held: ${waiting.status}`);
  const headers = { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie };
  const released = await f.send(new Request(`${f.origin}/oauth/owner-grant`, { method: "POST", redirect: "manual", headers, body: await waitingForm(f, cookie, await codeNow()) }));
  const got = f.client.codeFrom(released);
  if (got === null) throw new Error(`not released: ${released.status}`);
  const r = await f.client.exchange(clientId, got.code, verifier, atExchange === undefined ? {} : { scope: atExchange });
  expect(r.status).toBe(200);
  return { f, clientId, tokens: (await r.json()) as Pair };
}

/** One refresh naming `scope` (none when undefined): the new tokens, whose Scopes are also what Cadence is told. */
async function refreshed(f: F, clientId: string, before: Pair, scope?: string): Promise<Pair> {
  const r = await f.client.refresh(clientId, before.refresh_token, scope === undefined ? {} : { scope });
  expect(r.status).toBe(200);
  const tokens = (await r.json()) as Pair;
  const answer = await f.authority().validateToken(tokens.access_token);
  expect(answer.ok && sorted(answer.scopes)).toBe(sorted(tokens.scope));
  return tokens;
}

describe("given a Grant that holds exactly the agents' Scopes, when the client refreshes", () => {
  it.each([
    ["the Public Scopes", NAMES_PUBLIC],
    ["the whole set", AGENTS],
    ["none", undefined],
    ["the whole set and curate", `${AGENTS} ${CURATE}`],
    ["repertoire:read alone", "repertoire:read"],
    ["tonic:read alone", "tonic:read"],
  ])("naming %s, then the new token holds the whole set and nothing more", async (_name, scope) => {
    const { f, clientId, tokens } = await ownerGrant(AGENTS);
    expect(sorted(tokens.scope)).toBe(AGENTS);
    expect(sorted((await refreshed(f, clientId, tokens, scope)).scope)).toBe(AGENTS);
  });

  it("twice, the second time naming the Public Scopes, then it still holds the whole set", async () => {
    const { f, clientId, tokens } = await ownerGrant(AGENTS);
    const second = await refreshed(f, clientId, await refreshed(f, clientId, tokens), NAMES_PUBLIC);
    expect(sorted(second.scope)).toBe(AGENTS);
    expect(sorted((await refreshed(f, clientId, second, NAMES_PUBLIC)).scope)).toBe(AGENTS);
  });

  it("naming none of the set, then the library refuses it before Fermata is asked", async () => {
    const { f, clientId, tokens } = await ownerGrant(AGENTS);
    const r = await f.client.refresh(clientId, tokens.refresh_token, { scope: "cadence:read" });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("invalid_scope");
  });
});

describe("given the Owner's code was exchanged naming fewer Scopes", () => {
  it("for the agents' set, then the first token holds all of it", async () => {
    const { tokens } = await ownerGrant(AGENTS, "repertoire:read");
    expect(sorted(tokens.scope)).toBe(AGENTS);
  });

  it("for any other Grant, then the first token holds only what was named", async () => {
    const { tokens } = await ownerGrant(`${AGENTS} ${CURATE}`, "repertoire:read");
    expect(tokens.scope).toBe("repertoire:read");
  });
});

describe("security: given a Grant that isn't exactly the agents' set, when the client refreshes", () => {
  const MORE = `${CURATE} ${AGENTS}`;
  const FEWER = "fugue:read fugue:read_private fugue:write repertoire:read repertoire:shelf tonic:read";

  it.each([
    ["one Scope more", MORE, NAMES_PUBLIC, "fugue:read repertoire:read tonic:read"],
    ["one Scope more", MORE, AGENTS, AGENTS],
    ["one Scope more", MORE, undefined, MORE],
    ["one Scope fewer", FEWER, NAMES_PUBLIC, "fugue:read repertoire:read tonic:read"],
    ["one Scope fewer", FEWER, AGENTS, FEWER],
    ["one Scope fewer", FEWER, undefined, FEWER],
    ["another Motif's", "fugue:read fugue:write", "fugue:read", "fugue:read"],
  ])("with %s (%s) naming %s, then it is narrowed as before and never holds more than the Grant", async (_name, holds, named, want) => {
    const { f, clientId, tokens } = await ownerGrant(holds);
    expect(sorted(tokens.scope)).toBe(sorted(holds));
    expect(sorted((await refreshed(f, clientId, tokens, named)).scope)).toBe(sorted(want));
  });

  it("a Visitor's keeps narrowing too", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId, "repertoire:read fugue:read");
    const r = await f.client.refresh(clientId, tokens.refresh_token ?? "", { scope: "repertoire:read" });
    expect(((await r.json()) as Pair).scope).toBe("repertoire:read");
  });
});

describe("security: given an Agent Grant made before the set grew (D-461, D-464)", () => {
  it.each([
    ["the profile and the blog", FIRST, "repertoire:read"],
    ["the blog's drafts", SECOND, "fugue:read repertoire:read tonic:read"],
  ])("by %s, when it refreshes with the Public Scopes and then with none or with today's set, then only the token narrows: it gets its own Scopes back, never a new one", async (_name, old, publicOnly) => {
    const { f, clientId, tokens } = await ownerGrant(old);
    expect(sorted(tokens.scope)).toBe(old);
    const narrowed = await refreshed(f, clientId, tokens, NAMES_PUBLIC);
    expect(sorted(narrowed.scope)).toBe(publicOnly);
    const whole = await refreshed(f, clientId, narrowed);
    expect(sorted(whole.scope)).toBe(old);
    expect(sorted((await refreshed(f, clientId, whole, AGENTS)).scope)).toBe(old);
  });
});

describe("security: given an Agent Grant, when one of its Motifs stops being live (D-379, D-461)", () => {
  it.each(["motif-tonic", "motif-fugue", "motif-repertoire"])("%s, then its token is refused, its next refresh ends it as revoked, and it stays ended when the Motif is back", async (gone) => {
    const { f, clientId, tokens } = await ownerGrant(AGENTS);
    expect((await f.authority().validateToken(tokens.access_token)).ok).toBe(true);
    const after = fermataFor({ over: { LIVE_COMPONENTS: JSON.stringify(LIVE_COMPONENTS.staging.filter((c) => c !== gone)) } });
    expect(await after.authority().validateToken(tokens.access_token)).toEqual({ ok: false });
    const r = await after.client.refresh(clientId, tokens.refresh_token);
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("invalid_grant");
    expect((await auditFor(grantOf(tokens.access_token))).map((e) => e["event"])).toEqual(["owner_grant_released", "granted", "revoked"]);
    expect((await f.client.refresh(clientId, tokens.refresh_token)).status).toBe(400);
  });
});
