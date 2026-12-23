// FU-944: Fermata and the library read the same fields from one request.
// What Fermata records is about the token, code or client the library acts
// on, however a request spells its fields.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emailSignIn } from "../../src/shell/oauth/sign_in/email.ts";
import { TEST_TURNSTILE_TOKEN } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, auditFor, db, fermataFor, grantOf, registered, rows } from "./harness.ts";

freshStorePerTest();
afterEach(() => vi.unstubAllGlobals());

type F = ReturnType<typeof fermataFor>;
type Pair = { access_token: string; refresh_token: string };

const FORM = "application/x-www-form-urlencoded";
const enc = (fields: Record<string, string>) => new URLSearchParams(fields).toString();
const tokenRequest = (f: F, body: string, type = FORM) => new Request(`${f.origin}/oauth/token`, { method: "POST", headers: { "content-type": type }, body });
const post = (f: F, body: string, type = FORM) => f.send(tokenRequest(f, body, type));
const ends = async (token: string) => (await auditFor(grantOf(token))).map((e) => e["event"]).filter((e) => e !== "refreshed" && e !== "granted");
const spentCount = async () => (await db.prepare("SELECT * FROM retired_refresh_tokens").all()).results.length;

async function signedIn(f: F) {
  const clientId = await registered(f);
  const { tokens } = await f.client.signInAndRedeem(clientId);
  return { clientId, access: tokens.access_token, t1: tokens.refresh_token ?? "" };
}

/** A code for a client, not yet redeemed, and the exchange's other fields. */
async function codeFor(f: F, clientId: string) {
  const { verifier, challenge } = await pkce();
  const got = f.client.codeFrom(await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge }));
  if (got === null) throw new Error("no code");
  return { code: got.code, rest: { grant_type: "authorization_code", client_id: clientId, redirect_uri: TEST_REDIRECT_URI, code_verifier: verifier, resource: f.resource } };
}

/** A made-up code or token that names someone's Grant without knowing any secret of it. */
const naming = (token: string) => `${token.split(":").slice(0, 2).join(":")}:made-up`;

/** A request the library reads as `other`, whatever its bytes say: a difference between the two readers that the parser no longer allows. */
function readAs(f: F, body: string, other: Record<string, string>): Request {
  const request = tokenRequest(f, body);
  Object.defineProperty(request, "formData", {
    value: async () => {
      const fields = new FormData();
      for (const [k, v] of Object.entries(other)) fields.append(k, v);
      return fields;
    },
  });
  return request;
}

describe("security: a refresh is recorded for the token the library reads (FU-944)", () => {
  it("given a first field whose name starts with a question mark, then the token refreshed is the one recorded: its second use in the grace ends its Grant", async () => {
    const f = fermataFor();
    const theirs = await signedIn(f);
    const mine = await signedIn(f);
    const second = (await (await f.client.refresh(theirs.clientId, theirs.t1)).json()) as Pair;
    const body = `?${enc({ refresh_token: mine.t1 })}&${enc({ refresh_token: theirs.t1, grant_type: "refresh_token", client_id: theirs.clientId, resource: f.resource })}`;
    expect((await post(f, body)).status).toBe(200);
    expect((await post(f, body)).status).toBe(400);
    expect(await ends(theirs.t1)).toEqual(["revoked"]);
    expect(await ends(mine.t1)).toEqual([]);
    expect((await f.client.refresh(theirs.clientId, second.refresh_token)).status).toBe(400);
  });

  it("given a grant type with a stray percent sign, which the runtime drops, then the refresh is recorded like any other", async () => {
    const f = fermataFor();
    const { clientId, t1 } = await signedIn(f);
    const body = `grant_type=refresh%_token&${enc({ refresh_token: t1, client_id: clientId, resource: f.resource })}`;
    for (const status of [200, 200, 400]) expect((await post(f, body)).status).toBe(status);
    expect(await ends(t1)).toEqual(["revoked"]);
  });

  it("given a repeated refresh token, then it is refused and nothing is recorded or ended", async () => {
    const f = fermataFor();
    const { clientId, t1 } = await signedIn(f);
    const fields = enc({ refresh_token: t1, grant_type: "refresh_token", client_id: clientId, resource: f.resource });
    expect((await post(f, `${fields}&refresh_token=x`)).status).toBe(400);
    expect(await spentCount()).toBe(0);
    expect(await ends(t1)).toEqual([]);
  });

  it("given a spent refresh token sent twice in one request, which the library refuses, then nothing ends", async () => {
    const f = fermataFor();
    const { clientId, t1 } = await signedIn(f);
    const fields = enc({ refresh_token: t1, grant_type: "refresh_token", client_id: clientId, resource: f.resource });
    for (const status of [200, 200]) expect((await post(f, fields)).status).toBe(status);
    expect((await post(f, `${fields}&${enc({ refresh_token: t1 })}`)).status).toBe(400);
    expect(await ends(t1)).toEqual([]);
  });

  it("given a content type with capitals and a charset, which the library reads, then the refresh works and is recorded", async () => {
    const f = fermataFor();
    const { clientId, t1 } = await signedIn(f);
    const body = enc({ refresh_token: t1, grant_type: "refresh_token", client_id: clientId, resource: f.resource });
    for (const status of [200, 200, 400]) expect((await post(f, body, "Application/X-WWW-Form-Urlencoded ; charset=UTF-8")).status).toBe(status);
    expect(await ends(t1)).toEqual(["revoked"]);
  });

  it("given the library would still rotate another Grant than the one Fermata read, then nothing rotates and no token goes out", async () => {
    const f = fermataFor();
    const theirs = await signedIn(f);
    const mine = await signedIn(f);
    const fields = (c: { clientId: string; t1: string }) => ({ grant_type: "refresh_token", refresh_token: c.t1, client_id: c.clientId, resource: f.resource });
    const key = `grant:${theirs.t1.split(":").slice(0, 2).join(":")}`;
    const record = await f.kv.get(key, { type: "json" });
    expect((await f.send(readAs(f, enc(fields(mine)), fields(theirs)))).status).toBe(503);
    expect(await f.kv.get(key, { type: "json" })).toEqual(record);
    // The same request with both readers on one Grant works, so it was the difference that was refused.
    expect((await f.send(readAs(f, enc(fields(theirs)), fields(theirs)))).status).toBe(200);
  });

  it("given the library answers 200 to a refresh whose token Fermata can't place, then the answer is withheld", async () => {
    const f = fermataFor();
    const { code, rest } = await codeFor(f, await registered(f));
    const r = await f.send(readAs(f, enc({ grant_type: "refresh_token", refresh_token: "zz" }), { ...rest, code }));
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "temporarily_unavailable", error_description: "Try again later" });
  });
});

describe("security: a code exchange ends only the Grant of the code the library reads (FU-944)", () => {
  for (const [name, spell] of [
    ["a first field whose name starts with a question mark", (theirs: string, code: string) => `?${enc({ code: theirs })}&${enc({ code })}`],
    ["a code with a stray percent sign", (_: string, code: string) => `code=${code.replace(":", "%:")}`],
  ] as const) {
    it(`given a used code sent with ${name}, then its own Grant ends and no other does`, async () => {
      const f = fermataFor();
      const theirs = await signedIn(f);
      const { code, rest } = await codeFor(f, await registered(f));
      expect((await post(f, enc({ ...rest, code }))).status).toBe(200);
      expect((await post(f, `${spell(naming(theirs.t1), code)}&${enc(rest)}`)).status).toBe(400);
      expect(await ends(code)).toEqual(["revoked"]);
      expect(await ends(theirs.t1)).toEqual([]);
      expect((await f.authority().validateToken(theirs.access)).ok).toBe(true);
    });

    it(`given another client's unused code sent with ${name}, then the code's Grant ends and no other does`, async () => {
      const f = fermataFor();
      const theirs = await signedIn(f);
      const { code, rest } = await codeFor(f, await registered(f));
      expect((await post(f, `${spell(naming(theirs.t1), code)}&${enc({ ...rest, client_id: await registered(f) })}`)).status).toBe(400);
      expect(await ends(theirs.t1)).toEqual([]);
      expect((await f.authority().validateToken(theirs.access)).ok).toBe(true);
      expect((await post(f, enc({ ...rest, code }))).status).toBe(400);
    });
  }
});

describe("security: a revocation ends the Grant the library revokes (FU-944)", () => {
  const spellings: readonly [string, (token: string, other: string) => string][] = [
    ["an empty grant type", (token) => `grant_type=&${enc({ token })}`],
    ["a first field whose name starts with a question mark", (token, other) => `?${enc({ token: other })}&${enc({ token })}`],
    ["a grant type whose name starts with a question mark", (token) => `?grant_type=refresh_token&${enc({ token })}`],
    ["a stray percent sign in the token", (token) => `token=${token.replace(":", "%:")}`],
  ];
  for (const [name, spell] of spellings) {
    it(`given ${name}, then the token's Grant ends at once and no other does`, async () => {
      const f = fermataFor();
      const theirs = await signedIn(f);
      const mine = await signedIn(f);
      expect((await post(f, `${spell(mine.t1, theirs.t1)}&${enc({ client_id: mine.clientId })}`)).status).toBe(200);
      expect(await ends(mine.t1)).toEqual(["revoked"]);
      expect((await f.authority().validateToken(mine.access)).ok).toBe(false);
      expect(await ends(theirs.t1)).toEqual([]);
      expect((await f.authority().validateToken(theirs.access)).ok).toBe(true);
    });
  }

  it("given a grant type and a token, which the library doesn't take for a revocation, then nothing ends", async () => {
    const f = fermataFor();
    const { clientId, t1 } = await signedIn(f);
    expect((await post(f, enc({ grant_type: "refresh_token", refresh_token: t1, token: t1, client_id: clientId, resource: f.resource }))).status).toBe(200);
    expect(await ends(t1)).toEqual([]);
  });
});

describe("security: the client is the one the library reads (FU-944)", () => {
  it("given a first client_id whose name starts with a question mark, or an empty one, then the reuse the library's client shows ends the Grant", async () => {
    for (const first of [`?${enc({ client_id: "someone-else" })}`, "client_id="]) {
      const f = fermataFor();
      const { clientId, t1 } = await signedIn(f);
      const body = `${first}&${enc({ client_id: clientId, grant_type: "refresh_token", refresh_token: t1, resource: f.resource })}`;
      for (const status of [200, 200, 400]) expect((await post(f, body)).status).toBe(status);
      expect(await ends(t1)).toEqual(["revoked"]);
    }
  });

  it("given an authorize request with a first client_id whose name starts with a question mark, then the client Fermata checks and records is the one the library reads", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { verifier, challenge } = await pkce();
    const url = new URL(f.client.authorizeUrl({ clientId, redirectUri: TEST_REDIRECT_URI, challenge }));
    const got = f.client.codeFrom(await f.send(new Request(`${url.origin}${url.pathname}??client_id=someone-else&${url.search.slice(1)}`, { redirect: "manual" })));
    expect(got).not.toBeNull();
    const code = got?.code ?? "";
    expect((await f.client.exchange(clientId, code, verifier)).status).toBe(200);
    expect((await auditFor(grantOf(code)))[0]).toMatchObject({ event: "granted", client_id: clientId });
  });

  it("given such a request signed in by email, then it is refused before a link could keep it: nothing is stored or sent", async () => {
    const f = fermataFor({ signIn: emailSignIn({ verify: async () => true, now: () => Math.floor(Date.now() / 1000), random: () => "x".repeat(43) }), over: { SIGN_IN_IP_LIMIT: { limit: async () => ({ success: true }) } } });
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const url = new URL(f.client.authorizeUrl({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "echo:read" }));
    const ask = (search: string) =>
      f.send(new Request(`${url.origin}${url.pathname}${search}`, { method: "POST", redirect: "manual", headers: { "content-type": FORM, origin: f.origin, "cf-connecting-ip": "192.0.2.45" }, body: enc({ email: VISITOR_EMAIL, "cf-turnstile-response": TEST_TURNSTILE_TOKEN }) }));
    expect((await ask(`??client_id=someone-else&${url.search.slice(1)}`)).status).toBe(400);
    expect(await rows("sign_in_links")).toEqual([]);
    expect(f.mail.sent).toEqual([]);
    expect((await ask(url.search)).status).toBe(200);
    expect(f.mail.sent).toHaveLength(1);
  });

  it("given an authorize request whose client_id is too long for the Audit log, behind one that fits under another name, then it is refused before any document is fetched", async () => {
    const f = fermataFor();
    const fetched = vi.fn(async () => new Response("no", { status: 404 }));
    vi.stubGlobal("fetch", fetched);
    const { challenge } = await pkce();
    const long = `https://client.example.test/${"x".repeat(4000)}`;
    const url = new URL(f.client.authorizeUrl({ clientId: long, redirectUri: TEST_REDIRECT_URI, challenge }));
    const r = await f.send(new Request(`${url.origin}${url.pathname}??client_id=fits&${url.search.slice(1)}`, { redirect: "manual" }));
    expect(r.status).toBe(400);
    expect(fetched).not.toHaveBeenCalled();
  });
});
