// FER-0004 security scenarios (D-35): one or more per security line, as an
// attacker would try them, in the Workers runtime against real local D1 and
// KV. Abuse families from development/review/abuse-cases.md.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { testSignIn } from "@polyphony/testkit/fermata/sign-in";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_CHARS, makeAuditEntry } from "../../src/domain/audit/audit.ts";
import { MAX_TOKEN_REQUEST_BYTES } from "../../src/domain/oauth/index.ts";
import { LIVE_TONIC_ONLY, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { type KvLike, VISITOR_EMAIL, auditFor, db, downPastTheGate, fermataFor, grantOf, registered, rows } from "./harness.ts";

freshStorePerTest();
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type F = ReturnType<typeof fermataFor>;
const calls = (f: F) => (f.signIn as { calls: unknown[] }).calls;

/** Replaces Fermata's KV with a wrapper over the real one. */
function wrapKv(f: F, over: Partial<KvLike>): void {
  const real = f.kv;
  f.env["OAUTH_KV"] = {
    get: over.get ?? ((k: string, o?: unknown) => real.get(k, o)),
    put: over.put ?? ((k: string, v: string, o?: unknown) => real.put(k, v, o)),
    delete: over.delete ?? ((k: string) => real.delete(k)),
    list: over.list ?? ((o?: unknown) => real.list(o)),
  };
}

async function codeFor(f: F, clientId: string): Promise<{ code: string; verifier: string }> {
  const { verifier, challenge } = await pkce();
  const got = f.client.codeFrom(await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge }));
  if (got === null) throw new Error("no code");
  return { code: got.code, verifier };
}

function stubCimd(docs: Record<string, () => Response | Promise<Response>>): string[] {
  const fetched: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input instanceof Request ? input.url : input);
    fetched.push(u);
    const d = docs[u];
    if (d === undefined) return new Response("no", { status: 404 });
    void init;
    return d();
  });
  return fetched;
}

const cimdDoc = (id: string, over: Record<string, unknown> = {}) =>
  Response.json({ client_id: id, client_name: "Fixture CIMD Client", redirect_uris: [TEST_REDIRECT_URI], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], ...over });

describe("security: audience binding (D-46)", () => {
  it("given a token issued by staging's Fermata, when it is presented to production's TokenAuthority, then it is refused", async () => {
    const staging = fermataFor();
    const clientId = await registered(staging);
    const { tokens } = await staging.client.signInAndRedeem(clientId);
    expect((await staging.authority().validateToken(tokens.access_token)).ok).toBe(true);
    const production = fermataFor({ over: { FERMATA_ISSUER: "https://example.com/oauth", FERMATA_RESOURCE: "https://example.com/mcp" } });
    expect(await production.authority().validateToken(tokens.access_token)).toEqual({ ok: false });
  });

  it("given a client naming any resource but this environment's MCP URL, then no code is issued for it", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { challenge } = await pkce();
    for (const resource of ["https://example.com/mcp", "https://attacker.example.test/mcp", `${f.resource}/x`]) {
      const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, resource });
      expect(f.client.codeFrom(r)).toBeNull();
    }
  });
});

describe("security: authorization codes are redeemed once", () => {
  it("given a code redeemed twice in a row, then the second fails, the Grant is revoked and revoked is logged", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens, code, verifier } = await f.client.signInAndRedeem(clientId);
    expect((await f.client.exchange(clientId, code, verifier)).status).toBe(400);
    expect((await f.client.refresh(clientId, tokens.refresh_token ?? "")).status).toBe(400);
    expect((await auditFor(grantOf(code))).map((e) => e["event"])).toEqual(["granted", "revoked"]);
  });

  it("given a code redeemed twice at once, then one gets tokens at most, the Grant ends revoked, and the TokenAuthority refuses every token", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { code, verifier } = await codeFor(f, clientId);
    const answers = await Promise.all([f.client.exchange(clientId, code, verifier), f.client.exchange(clientId, code, verifier)]);
    const ok = answers.filter((a) => a.ok);
    expect(ok.length).toBeLessThanOrEqual(1);
    for (const a of ok) {
      const t = (await a.json()) as { access_token: string; refresh_token: string };
      expect(await f.authority().validateToken(t.access_token)).toEqual({ ok: false });
      expect((await f.client.refresh(clientId, t.refresh_token)).status).toBe(400);
    }
    expect((await auditFor(grantOf(code))).map((e) => e["event"])).toEqual(["granted", "revoked"]);
  });

  it("given the loser's revocation runs before the winner's KV writes, then the winner's Access token is refused and its refresh fails", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { code, verifier } = await codeFor(f, clientId);
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const real = f.kv;
    wrapKv(f, { put: async (k, v, o) => { if (k.startsWith("grant:") || k.startsWith("token:")) await gate; return real.put(k, v, o); } });
    const a = f.client.exchange(clientId, code, verifier);
    const b = f.client.exchange(clientId, code, verifier);
    const first = await Promise.race([a, b]);
    expect(first.ok).toBe(false);
    open();
    const winner = (await Promise.all([a, b])).find((r) => r.ok);
    expect(winner).toBeDefined();
    const t = (await winner?.json()) as { access_token: string; refresh_token: string };
    wrapKv(f, {});
    f.env["OAUTH_KV"] = real;
    expect(await f.authority().validateToken(t.access_token)).toEqual({ ok: false });
    expect((await f.client.refresh(clientId, t.refresh_token)).status).toBe(400);
    expect((await auditFor(grantOf(code))).map((e) => e["event"])).toEqual(["granted", "revoked"]);
  });

  it("given a revocation whose KV list misses the token, then the token is still refused", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens, code, verifier } = await f.client.signInAndRedeem(clientId);
    const real = f.kv;
    wrapKv(f, { list: async (o) => { const r = await real.list(o); return { ...r, keys: r.keys.filter((k) => !k.name.startsWith("token:")) }; } });
    expect((await f.client.exchange(clientId, code, verifier)).status).toBe(400);
    f.env["OAUTH_KV"] = real;
    expect(await real.get(`token:${tokens.access_token.split(":")[0]}:${grantOf(code)}:x`)).toBeNull();
    expect(await f.authority().validateToken(tokens.access_token)).toEqual({ ok: false });
  });

  it("given a genuine code never redeemed, when another client presents it (client_mismatch), then it fails and the Grant is revoked, with no Audit entry since it was never granted; the rightful client's redemption then fails too", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const other = await registered(f, { client_name: "Other Fixture Client" });
    const { code, verifier } = await codeFor(f, clientId);
    expect((await f.client.exchange(other, code, verifier)).status).toBe(400);
    expect((await f.client.exchange(clientId, code, verifier)).status).toBe(400);
    // Never granted, so there is no Grant in the Audit log to end.
    expect((await auditFor(grantOf(code))).map((e) => e["event"])).toEqual([]);
    expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
  });

  it("given a redeemed code presented again by another client, then it fails, the Grant is revoked and revoked is logged", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const other = await registered(f, { client_name: "Other Fixture Client" });
    const { tokens, code, verifier } = await f.client.signInAndRedeem(clientId);
    expect((await f.client.exchange(other, code, verifier)).status).toBe(400);
    expect((await auditFor(grantOf(code))).map((e) => [e["event"], e["client_id"]])).toEqual([
      ["granted", clientId],
      ["revoked", clientId],
    ]);
    expect(await f.authority().validateToken(tokens.access_token)).toEqual({ ok: false });
  });

  it("given the store fails at the code exchange, then no token is issued (temporarily_unavailable) and nothing unrecorded is granted", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { code, verifier } = await codeFor(f, clientId);
    f.env["DB"] = downPastTheGate();
    const r = await f.client.exchange(clientId, code, verifier);
    expect(r.ok).toBe(false);
    expect(((await r.json()) as { error: string }).error).toBe("temporarily_unavailable");
  });
});

describe("security: the token endpoint's request size", () => {
  it("given a token request over the bound, then it is refused with 413 before the library reads it, nothing is written, and the code is still good", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { code, verifier } = await codeFor(f, clientId);
    const r = await f.client.exchange(clientId, code, verifier, { pad: "x".repeat(MAX_TOKEN_REQUEST_BYTES) });
    expect(r.status).toBe(413);
    expect(((await r.json()) as { error: string }).error).toBe("invalid_request");
    expect(await auditFor(grantOf(code))).toEqual([]);
    expect((await f.client.exchange(clientId, code, verifier)).status).toBe(200);
  });

  it("given a token request streamed over the bound with no length, then it is refused with 413", async () => {
    const f = fermataFor();
    const chunk = new TextEncoder().encode(`pad=${"x".repeat(4096)}&`);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent > MAX_TOKEN_REQUEST_BYTES) return c.close();
        sent += chunk.byteLength;
        c.enqueue(chunk);
      },
    });
    const r = await f.send(new Request(`${f.origin}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body, duplex: "half" } as RequestInit));
    expect(r.status).toBe(413);
  });

  it("given a token request at the bound, then the library answers it as usual", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { code, verifier } = await codeFor(f, clientId);
    const base = new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: TEST_REDIRECT_URI, resource: f.resource, pad: "" }).toString().length;
    const r = await f.client.exchange(clientId, code, verifier, { pad: "x".repeat(MAX_TOKEN_REQUEST_BYTES - base) });
    expect(r.status).toBe(200);
  });
});

describe("security: Client ID Metadata Documents", () => {
  async function tryCimd(f: F, clientId: string): Promise<Response> {
    const { challenge } = await pkce();
    return f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge });
  }

  it("given a document URL that is not https, then nothing is fetched and the client is refused", async () => {
    const f = fermataFor();
    const fetched = stubCimd({});
    const r = await tryCimd(f, "http://client.example.test/cimd.json");
    expect(r.status).toBe(400);
    expect(r.headers.get("location")).toBeNull();
    expect(fetched).toEqual([]);
    expect(calls(f)).toEqual([]);
  });

  it("given a document URL that redirects, then the redirect is not followed and the client is refused", async () => {
    const f = fermataFor();
    const id = "https://client.example.test/cimd/redirects.json";
    const fetched = stubCimd({ [id]: () => new Response(null, { status: 302, headers: { location: "https://client.example.test/cimd/elsewhere.json" } }) });
    const r = await tryCimd(f, id);
    expect(r.status).toBe(400);
    expect(fetched).toEqual([id]);
    expect(calls(f)).toEqual([]);
  });

  it("given a document over the library's size cap, then the client is refused", async () => {
    const f = fermataFor();
    const id = "https://client.example.test/cimd/large.json";
    stubCimd({ [id]: () => cimdDoc(id, { padding: "x".repeat(6 * 1024) }) });
    const r = await tryCimd(f, id);
    expect(r.status).toBe(400);
    expect(calls(f)).toEqual([]);
  });

  it("given a document that never arrives, then Fermata gives up at the library's bound and refuses the client", async () => {
    const f = fermataFor();
    const id = "https://client.example.test/cimd/slow.json";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("fetch", (_i: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))));
    const pending = tryCimd(f, id);
    await vi.advanceTimersByTimeAsync(10_001);
    const r = await pending;
    expect(r.status).toBe(400);
    expect(calls(f)).toEqual([]);
  });

  it("given a client id longer than the Audit log can hold, then it is refused before any document is fetched or the sign-in seam runs", async () => {
    const f = fermataFor();
    const id = `https://client.example.test/${"c".repeat(MAX_CHARS.client_id)}.json`;
    const fetched = stubCimd({ [id]: () => cimdDoc(id) });
    const r = await tryCimd(f, id);
    expect(r.status).toBe(400);
    expect(r.headers.get("location")).toBeNull();
    expect(fetched).toEqual([]);
    expect(calls(f)).toEqual([]);
  });
});

describe("security: Client labels", () => {
  it("given a client name holding markup, then the seam gets it as plain text and the Audit log holds it unchanged", async () => {
    const f = fermataFor();
    const clientId = await registered(f, { client_name: "<script>alert(1)</script>" });
    const { tokens } = await f.client.signInAndRedeem(clientId);
    expect(calls(f)).toEqual([{ label: "<script>alert(1)</script>", preview: expect.objectContaining({ kind: "Granted" }) }]);
    expect((await auditFor(grantOf(tokens.access_token)))[0]?.["client_name"]).toBe("<script>alert(1)</script>");
  });

  it.each([["bidi", "Fixture‮ Client"], ["invisible", "Fixture​ Client"], ["too long", "x".repeat(MAX_CHARS.client_name + 1)], ["missing", undefined], ["only spaces", "\u00a0 \u3000"], ["only characters drawn as nothing", "\u2800\u{1d159}"], ["only an object replacement character and spaces", " \ufffc\u3000"], ["on two lines", "Fixture Client\u2028Checked"]])(
    "given a client name that is %s, then it is refused before sign-in, locally, echoing nothing",
    async (_why, name) => {
      const f = fermataFor();
      const r0 = await f.client.register(name === undefined ? { client_name: undefined } : { client_name: name });
      if (r0.clientId === null) {
        // The library refused the registration itself: refused before sign-in too.
        expect(r0.response.status).toBe(400);
        return;
      }
      const { challenge } = await pkce();
      const r = await f.client.authorize({ clientId: r0.clientId, redirectUri: TEST_REDIRECT_URI, challenge });
      expect(r.status).toBe(400);
      expect(r.headers.get("location")).toBeNull();
      const body = await r.text();
      if (name !== undefined) expect(body).not.toContain(name);
      expect(calls(f)).toEqual([]);
    },
  );
});

describe("security: apps that already have a blank name", () => {
  /** Renames a registered client in the library's own record, as if it had registered before the rule. */
  async function rename(f: ReturnType<typeof fermataFor>, clientId: string, name: string) {
    const record = JSON.parse(String(await f.kv.get(`client:${clientId}`))) as Record<string, unknown>;
    expect(record["clientName"]).toBe("Fixture Client");
    await f.kv.put(`client:${clientId}`, JSON.stringify({ ...record, clientName: name }));
  }

  it("given one with a Grant, when it refreshes, then it keeps working, and when it asks for access again, then it is refused before sign-in", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    await rename(f, clientId, " \u2800 ");
    expect((await f.client.refresh(clientId, tokens.refresh_token ?? "")).status).toBe(200);
    const before = calls(f).length;
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge: (await pkce()).challenge });
    expect(r.status).toBe(400);
    expect(r.headers.get("location")).toBeNull();
    expect(calls(f)).toHaveLength(before);
  });

  it.each(["\u2800", "\ufffc", "Fixture\u2029Client"])("given a Client ID Metadata Document whose name is blank or on two lines (%j), then it is refused before sign-in", async (name) => {
    const id = "https://client.example.test/blank.json";
    stubCimd({ [id]: () => cimdDoc(id, { client_name: name }) });
    const f = fermataFor();
    const r = await f.client.authorize({ clientId: id, redirectUri: TEST_REDIRECT_URI, challenge: (await pkce()).challenge });
    expect(r.status).toBe(400);
    expect(calls(f)).toEqual([]);
  });

  it("given a Grant recorded under a blank name, or one on two lines, then the Audit log still takes the entry that ends it", () => {
    const entry = { event: "revoked", subjectId: identityOf("staging").ownerSubjectId, grantId: "grant-1", client: { id: "client-1", name: " " }, scopes: "echo:read" };
    expect(makeAuditEntry(entry).ok).toBe(true);
    expect(makeAuditEntry({ ...entry, client: { id: "client-1", name: "\ufffc" } }).ok).toBe(true);
    expect(makeAuditEntry({ ...entry, client: { id: "client-1", name: "Fixture\u2028Client" } }).ok).toBe(true);
  });
});

describe("security: exact redirect URIs", () => {
  it.each([
    ["case", TEST_REDIRECT_URI.replace("callback", "Callback")],
    ["a trailing slash", `${TEST_REDIRECT_URI}/`],
    ["a fragment", `${TEST_REDIRECT_URI}#x`],
    ["extra query", `${TEST_REDIRECT_URI}?x=1`],
    ["another host", "https://attacker.example.test/callback"],
  ])("given a redirect URI that differs by %s, then no code is sent there and nothing is redirected", async (_why, redirectUri) => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri, challenge });
    expect(r.headers.get("location")).toBeNull();
    expect(r.status).toBe(400);
    expect(calls(f)).toEqual([]);
  });
});

describe("security: Scopes", () => {
  it("given a Visitor asks for a Private scope, then the Grant holds only what grant_scopes allows", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId, "fugue:read fugue:write fugue:read_private");
    expect(tokens.scope).toBe("fugue:read");
    const a = await f.authority().validateToken(tokens.access_token);
    expect(a.ok && a.scopes).toBe("fugue:read");
    expect((await auditFor(grantOf(tokens.access_token)))[0]?.["scopes"]).toBe("fugue:read");
  });

  it("given the Owner asks for a Private scope, then nothing is granted until FER-0007", async () => {
    const f = fermataFor({ email: identityOf("staging").ownerEmail });
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:read_private" });
    expect(f.client.codeFrom(r)).toBeNull();
    expect(await rows("audit_log")).toEqual([]);
  });
});

describe("security: only live Motifs' Scopes (D-379, FU-746)", () => {
  const tonicOnly = { LIVE_COMPONENTS: LIVE_TONIC_ONLY };

  it("given Tonic alone live, when a client fetches the metadata, then it offers tonic:read, Cadence's own cadence:read (D-433) and offline_access only", async () => {
    const f = fermataFor({ over: tonicOnly });
    const r = await f.send(new Request(`${f.origin}/.well-known/oauth-authorization-server/oauth`));
    expect(r.status).toBe(200);
    expect(((await r.json()) as Record<string, unknown>)["scopes_supported"]).toEqual(["cadence:read", "tonic:read", "offline_access"]);
  });

  it("given Tonic alone live, when a Visitor's client names no Scope, then the Grant holds cadence:read and tonic:read only, never antiphon:send or fugue:respond", async () => {
    const f = fermataFor({ over: tonicOnly });
    const { tokens } = await f.client.signInAndRedeem(await registered(f));
    expect(tokens.scope).toBe("cadence:read tonic:read");
    const a = await f.authority().validateToken(tokens.access_token);
    expect(a.ok && a.scopes).toBe("cadence:read tonic:read");
    expect((await auditFor(grantOf(tokens.access_token)))[0]?.["scopes"]).toBe("cadence:read tonic:read");
  });

  it("given Tonic alone live, when a client names only Scopes of Motifs that aren't live, then no Grant is made", async () => {
    const f = fermataFor({ over: tonicOnly });
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "antiphon:send fugue:respond" });
    expect(f.client.codeFrom(r)).toBeNull();
    expect(new URL(r.headers.get("location") ?? "https://x.test/").searchParams.get("error")).toBe("invalid_scope");
    expect(await rows("audit_log")).toEqual([]);
  });

  it("given a Grant made while every Public Scope was granted, when Fermata runs with Tonic alone live, then its token is refused (it never gains a Motif that goes live later)", async () => {
    const before = fermataFor();
    const { tokens } = await before.client.signInAndRedeem(await registered(before));
    expect(tokens.scope.split(" ")).toContain("antiphon:send");
    const a = await before.authority().validateToken(tokens.access_token);
    expect(a.ok).toBe(true);
    const after = fermataFor({ over: tonicOnly });
    expect(await after.authority().validateToken(tokens.access_token)).toEqual({ ok: false });
  });

  it("given that Grant, when its client refreshes with Tonic alone live, then the refresh is refused invalid_grant, no refreshed entry is written, the Grant ends as revoked and its refresh token is dead (D-379)", async () => {
    const before = fermataFor();
    const clientId = await registered(before);
    const { tokens } = await before.client.signInAndRedeem(clientId);
    const grant = grantOf(tokens.access_token);
    const after = fermataFor({ over: tonicOnly });
    const r = await after.client.refresh(clientId, tokens.refresh_token ?? "");
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("invalid_grant");
    const events = (await auditFor(grant)).map((e) => e["event"]);
    expect(events).not.toContain("refreshed");
    expect(events).toEqual(["granted", "revoked"]);
    // The library revoked the Grant: the refresh token fails even where every Motif is live.
    expect((await before.client.refresh(clientId, tokens.refresh_token ?? "")).status).toBe(400);
  });
});

describe("security: the TokenAuthority has no route", () => {
  it("given any HTTP request naming validateToken, recordLastUsed or lockdownState, then it is 404 or an OAuth error, never an answer", async () => {
    const f = fermataFor();
    const attempts = [
      new Request(`${f.origin}/validateToken`),
      new Request(`${f.origin}/lockdownState`),
      new Request(`${f.origin}/oauth/lockdownState`, { method: "POST", body: "{}" }),
      new Request(`${f.origin}/oauth/validateToken`, { method: "POST", body: "token=x" }),
      new Request(`${f.origin}/oauth/recordLastUsed`, { method: "POST", body: JSON.stringify({ grantId: "g" }) }),
      new Request(`${f.origin}/oauth/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method: "validateToken", token: "x" }) }),
    ];
    for (const req of attempts) {
      const r = await f.send(req);
      expect([400, 401, 404, 405, 415]).toContain(r.status);
      expect(await r.text()).not.toMatch(/subjectId|grantId/);
    }
    expect(await rows("last_used")).toEqual([]);
  });

  // FU-880: a check that couldn't be made never passes, and never says the token is bad.
  describe("given a live token and a TokenAuthority that can't check it", () => {
    const signedIn = async () => {
      const f = fermataFor();
      const { tokens } = await f.client.signInAndRedeem(await registered(f));
      return { f, access: tokens.access_token };
    };
    const down = () => {
      throw new Error("store down");
    };

    it("when its Audit read fails, then it answers unavailable: no pass (fail closed) and no refusal", async () => {
      const { f, access } = await signedIn();
      f.env["DB"] = { prepare: down, batch: () => Promise.reject(new Error("d1 down")) };
      expect(await f.authority().validateToken(access)).toEqual({ ok: false, unavailable: true });
    });

    it("when the token store fails, then it answers unavailable, and works again once the store does", async () => {
      const { f, access } = await signedIn();
      const kv = f.env["OAUTH_KV"];
      f.env["OAUTH_KV"] = { get: () => Promise.reject(new Error("kv down")) };
      const { result, lines } = await captured(() => f.authority().validateToken(access));
      expect(result).toEqual({ ok: false, unavailable: true });
      // One line saying so, with nothing of the token or the store's error in it.
      expect(lines.map((l) => (JSON.parse(l) as { outcome: string }).outcome)).toEqual(["authority_check_failed"]);
      expect(lines.join()).not.toMatch(/kv down/);
      expect(lines.join()).not.toContain(access);
      f.env["OAUTH_KV"] = kv;
      expect((await f.authority().validateToken(access)).ok).toBe(true);
    });

    it("when Fermata refused to start, then it answers unavailable", async () => {
      const { f, access } = await signedIn();
      const broken = fermataFor({ over: { OWNER_SUBJECT_ID: "not-a-subject" } });
      broken.env["OAUTH_KV"] = f.env["OAUTH_KV"];
      expect(await broken.authority().validateToken(access)).toEqual({ ok: false, unavailable: true });
    });

    it("when every store is down, then a token no Grant could have is still refused: that needs no store", async () => {
      const { f } = await signedIn();
      f.env["DB"] = { prepare: down };
      f.env["OAUTH_KV"] = { get: down };
      for (const bad of ["garbage", "", "a:b:c", "x".repeat(513), 42, null]) {
        expect(await f.authority().validateToken(bad), String(bad)).toEqual({ ok: false });
      }
    });
  });
});

describe("security: a last-used report that can't be written is seen (CAD-0004, FU-667)", () => {
  const report = async (over: Record<string, unknown>, grant?: unknown) => {
    const f = fermataFor();
    const { tokens } = await f.client.signInAndRedeem(await registered(f));
    const grantId = grantOf(tokens.access_token);
    Object.assign(f.env, over);
    const { result, lines } = await captured(() => f.authority().recordLastUsed(grant ?? grantId));
    expect(lines.join()).not.toContain(grantId);
    return { result, outcomes: lines.map((l) => (JSON.parse(l) as { outcome: string }).outcome), lines };
  };

  it("given D1 fails, then it answers false and logs one problem, naming neither the Grant nor D1's error", async () => {
    const r = await report({ DB: { prepare: () => { throw new Error("d1 down"); } } });
    expect(r.result).toBe(false);
    expect(r.outcomes).toEqual(["last_used_record_failed"]);
    expect(r.lines.join()).not.toContain("d1 down");
  });

  it("given a report that changes no row for a good reason, then nothing is logged", async () => {
    expect(await report({}, "no-such-grant")).toMatchObject({ result: false, outcomes: [] });
    expect(await report({}, 42)).toMatchObject({ result: false, outcomes: [] });
  });
});

describe("security: open redirect", () => {
  it("given an authorization error before the client and redirect URI are validated, then it is rendered locally, never redirected, echoing no client-supplied text", async () => {
    const f = fermataFor();
    const marker = "attacker-text-<b>";
    const urls = [
      `${f.origin}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(marker)}&redirect_uri=${encodeURIComponent("https://attacker.example.test/x")}&state=${encodeURIComponent(marker)}`,
      `${f.origin}/oauth/authorize?response_type=code&redirect_uri=${encodeURIComponent("https://attacker.example.test/x")}`,
      `${f.origin}/oauth/authorize`,
    ];
    for (const u of urls) {
      const r = await f.send(new Request(u, { redirect: "manual" }));
      expect(r.status).toBe(400);
      expect(r.headers.get("location")).toBeNull();
      expect(r.headers.get("content-type")).toMatch(/^text\/plain/);
      expect(await r.text()).not.toContain("attacker");
    }
    expect(calls(f)).toEqual([]);
  });
});

describe("security: the production seam", () => {
  it("given the production sign-in seam, when an authorization reaches it, then it answers the sign-in form, never a code or a redirect", async () => {
    const { emailSignIn } = await import("../../src/shell/oauth/sign_in/email.ts");
    const f = fermataFor({ signIn: emailSignIn() });
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge });
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('name="email"');
    expect(r.headers.get("location")).toBeNull();
    expect(await rows("subjects")).toEqual([]);
    expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
  });
});

describe("security: forged credentials and end entries", () => {
  it("given forged codes and tokens naming a live Grant, when the library refuses them, then nothing is written or revoked", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const [sid, gid] = tokens.access_token.split(":");
    const forged = `${sid}:${gid}:${"F".repeat(32)}`;
    const { verifier } = await pkce();
    expect((await f.client.exchange(clientId, forged, verifier)).status).toBe(400);
    expect((await f.client.refresh(clientId, forged)).status).toBe(400);
    expect((await f.client.revoke(clientId, forged, "refresh_token")).status).toBe(200);
    expect((await f.client.revoke(clientId, `${tokens.refresh_token}x`)).status).toBe(200);
    expect((await auditFor(gid ?? "")).map((e) => e["event"])).toEqual(["granted"]);
    expect((await f.authority().validateToken(tokens.access_token)).ok).toBe(true);
  });

  it("given a forged code naming an unredeemed Grant, when another client presents it, then it fails (the library's code_mismatch, never client_mismatch) and nothing is written or revoked: the rightful client still redeems", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const other = await registered(f, { client_name: "Other Fixture Client" });
    const { code, verifier } = await codeFor(f, clientId);
    const [sid, gid] = code.split(":");
    const forged = `${sid}:${gid}:${"F".repeat(32)}`;
    const { result, lines } = await captured(() => f.client.exchange(other, forged, verifier));
    expect(result.status).toBe(400);
    const reasons = lines.map((l) => JSON.parse(l) as { outcome?: string; reason?: string }).filter((l) => l.outcome === "oauth_error").map((l) => l.reason?.split(":")[1]);
    expect(reasons).toEqual(["code_mismatch"]);
    expect(await auditFor(gid ?? "")).toEqual([]);
    expect((await f.kv.list({ prefix: "grant:" })).keys).toHaveLength(1);
    const r = await f.client.exchange(clientId, code, verifier);
    expect(r.status).toBe(200);
    const t = (await r.json()) as { access_token: string };
    expect((await auditFor(gid ?? "")).map((e) => e["event"])).toEqual(["granted"]);
    expect((await f.authority().validateToken(t.access_token)).ok).toBe(true);
  });

  it("given a forged code naming a live Grant, when another client presents it, then it fails and nothing is written or revoked", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const other = await registered(f, { client_name: "Other Fixture Client" });
    const { tokens, code } = await f.client.signInAndRedeem(clientId);
    const [sid, gid] = code.split(":");
    const { verifier } = await pkce();
    const { result, lines } = await captured(() => f.client.exchange(other, `${sid}:${gid}:${"F".repeat(32)}`, verifier));
    expect(result.status).toBe(400);
    expect(lines.map((l) => JSON.parse(l) as { outcome?: string; reason?: string }).filter((l) => l.outcome === "oauth_error").map((l) => l.reason?.split(":")[1])).toEqual(["code_mismatch"]);
    expect((await auditFor(gid ?? "")).map((e) => e["event"])).toEqual(["granted"]);
    expect((await f.authority().validateToken(tokens.access_token)).ok).toBe(true);
    expect((await f.client.refresh(clientId, tokens.refresh_token ?? "")).status).toBe(200);
  });

  it("given an RFC 7009 revocation by another client, then nothing is revoked or written", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const other = await registered(f, { client_name: "Other Fixture Client" });
    const { tokens } = await f.client.signInAndRedeem(clientId);
    expect((await f.client.revoke(other, tokens.refresh_token ?? "", "refresh_token")).status).toBe(200);
    expect((await auditFor(grantOf(tokens.access_token))).map((e) => e["event"])).toEqual(["granted"]);
    expect((await f.authority().validateToken(tokens.access_token)).ok).toBe(true);
  });

  it("given racing revocations of one Grant, then its end entry is written once", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    await Promise.all([1, 2, 3].map(() => f.client.revoke(clientId, tokens.refresh_token ?? "", "refresh_token")));
    expect((await auditFor(grantOf(tokens.access_token))).map((e) => e["event"])).toEqual(["granted", "revoked"]);
  });

  it("given storage asked for a second end entry for a Grant, then it refuses it", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const g = grantOf(tokens.access_token);
    await f.client.revoke(clientId, tokens.refresh_token ?? "", "refresh_token");
    const sid = tokens.access_token.split(":")[0];
    await expect(db.prepare("INSERT INTO audit_log (event, subject_id, grant_id, client_id, client_name, scopes) VALUES ('expired', ?1, ?2, 'c', 'n', 's')").bind(sid, g).run()).rejects.toThrow();
  });
});

describe("security: secrets never leak", () => {
  it("given a whole flow and its failures, then no token, code or email appears in a log line, an error body or the Audit log", async () => {
    const f = fermataFor();
    const { result, lines } = await captured(async () => {
      const clientId = await registered(f);
      const { tokens, code, verifier } = await f.client.signInAndRedeem(clientId);
      const bodies: string[] = [];
      for (const r of [
        await f.client.exchange(clientId, code, verifier),
        await f.client.refresh(clientId, tokens.refresh_token ?? ""),
        await f.client.refresh(clientId, `${tokens.refresh_token}x`),
        await f.client.revoke(clientId, tokens.access_token),
      ]) bodies.push(await r.text());
      await f.authority().validateToken(tokens.access_token);
      return { secrets: [tokens.access_token, tokens.refresh_token ?? "", code, verifier, VISITOR_EMAIL], bodies };
    });
    const audit = JSON.stringify(await rows("audit_log"));
    for (const s of result.secrets) {
      for (const l of lines) expect(l.includes(s), "a log line").toBe(false);
      for (const b of result.bodies) expect(b.includes(s), "an error body").toBe(false);
      expect(audit.includes(s), "the Audit log").toBe(false);
    }
    const secretParts = result.secrets.map((s) => s.split(":")[2]).filter((p): p is string => p !== undefined);
    for (const p of secretParts) for (const l of lines) expect(l.includes(p)).toBe(false);
  });

  it("given the test sign-in, then it refuses any address outside example.test", () => {
    expect(() => testSignIn("someone@example.com")).toThrow();
  });
});
