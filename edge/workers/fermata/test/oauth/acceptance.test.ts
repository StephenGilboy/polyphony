// FER-0004 acceptance (D-32), in the Workers runtime against real local D1
// and KV, through the app with the testkit's sign-in. One or more scenarios
// per acceptance line; the deploy line is in development/scripts/tests/.
import { publicScopes } from "@polyphony/counterpoint";
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OAUTH_PATHS, RECORD_GRACE_SECONDS } from "../../src/domain/oauth/index.ts";
import { serverFor } from "../../src/shell/oauth/server.ts";
import { LIFETIMES, identityOf } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, auditFor, db, fermataFor, grantOf, registered, rows } from "./harness.ts";

freshStorePerTest();
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const PUBLIC = (() => {
  const p = publicScopes();
  if (!p.ok) throw new Error("no public scopes");
  return p.value;
})();

async function metadata(f: ReturnType<typeof fermataFor>): Promise<Response> {
  return f.send(new Request(`${f.origin}${OAUTH_PATHS.metadata}`));
}

describe("given Fermata's OAuth issuer, when a client fetches the metadata at the URL it builds from it", () => {
  it("then its issuer is byte-for-byte the configured one, every URL is https, PKCE is S256 only, CIMD and iss are advertised, and no Private scope is listed", async () => {
    const f = fermataFor();
    // RFC 8414 path insertion: /.well-known/oauth-authorization-server + the issuer's path.
    const built = new URL(f.issuer);
    expect(`${built.origin}/.well-known/oauth-authorization-server${built.pathname}`).toBe(`${f.origin}${OAUTH_PATHS.metadata}`);
    const r = await metadata(f);
    expect(r.status).toBe(200);
    const text = await r.text();
    const doc = JSON.parse(text) as Record<string, unknown>;
    expect(doc["issuer"]).toBe(f.issuer);
    expect(text.includes(`"issuer":"${f.issuer}"`)).toBe(true);
    const urls = Object.values(doc).filter((v): v is string => typeof v === "string" && /^[a-z]+:\/\//i.test(v));
    expect(urls.length).toBeGreaterThanOrEqual(4);
    for (const u of urls) expect(u.startsWith("https://"), u).toBe(true);
    expect(doc["authorization_endpoint"]).toBe(`${f.origin}/oauth/authorize`);
    expect(doc["token_endpoint"]).toBe(`${f.origin}/oauth/token`);
    expect(doc["registration_endpoint"]).toBe(`${f.origin}/oauth/register`);
    expect(doc["code_challenge_methods_supported"]).toEqual(["S256"]);
    expect(doc["client_id_metadata_document_supported"]).toBe(true);
    expect(doc["authorization_response_iss_parameter_supported"]).toBe(true);
    expect(doc["scopes_supported"]).toEqual([...PUBLIC, "offline_access"]);
  });
});

describe("given a client that names a Client ID Metadata Document, when it starts an authorization", () => {
  it("then Fermata fetches and checks the document and hands its name, as given, to the sign-in seam; the flow completes", async () => {
    const f = fermataFor();
    const cimd = "https://client.example.test/cimd/fixture-flow.json";
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const u = String(input instanceof Request ? input.url : input);
      fetched.push(u);
      if (u !== cimd) return new Response("no", { status: 404 });
      return Response.json({ client_id: cimd, client_name: "Fixture CIMD Client", redirect_uris: [TEST_REDIRECT_URI], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] });
    });
    const { tokens } = await f.client.signInAndRedeem(cimd);
    expect(fetched).toContain(cimd);
    expect((f.signIn as { calls: unknown[] }).calls).toEqual([{ label: "Fixture CIMD Client", preview: { kind: "Granted", scopes: PUBLIC } }]);
    expect(tokens.access_token).toMatch(/:/);
    const [granted] = await auditFor(grantOf(tokens.access_token));
    expect(granted).toMatchObject({ event: "granted", client_id: cimd, client_name: "Fixture CIMD Client" });
  });

  it("and Dynamic Client Registration also works for older clients", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    expect(tokens.refresh_token).toBeDefined();
    expect((f.signIn as { calls: unknown[] }).calls).toEqual([{ label: "Fixture Client", preview: { kind: "Granted", scopes: PUBLIC } }]);
  });
});

describe("given an authorization request without PKCE S256, or with a redirect URI not exactly registered", () => {
  it("then it is refused and no Sign-in step starts", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const attempts = [
      f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge: null, method: null }),
      f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, method: "plain" }),
      f.client.authorize({ clientId, redirectUri: `${TEST_REDIRECT_URI}/other`, challenge }),
    ];
    for (const r of await Promise.all(attempts)) {
      expect(r.status === 302 || r.status === 400).toBe(true);
      expect(f.client.codeFrom(r)).toBeNull();
    }
    expect((f.signIn as { calls: unknown[] }).calls).toEqual([]);
  });
});

describe("given a signed-in Subject and the Scopes grant_scopes allows, when the authorization completes and the client redeems the code", () => {
  it("then the Grant's props hold the SubjectId, its kind and those Scopes, never the email; granted and the last-used row are written together; the token response's scope is what was granted", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId, "echo:read fugue:write");
    expect(tokens.scope).toBe("echo:read");
    const grantId = grantOf(tokens.access_token);
    const server = await serverFor(f.env);
    if (server === null) throw new Error("no server");
    const v = await server.validateToken(f.resource, tokens.access_token, f.env as never);
    const props = v?.props as Record<string, unknown>;
    const subject = await (async () => {
      const s = (await rows("subjects"))[0];
      return s?.["subject_id"];
    })();
    expect(props).toMatchObject({ subjectId: subject, kind: "Visitor", scopes: "echo:read", grantId, client: { id: clientId, label: "Fixture Client" } });
    expect(JSON.stringify(props)).not.toContain(VISITOR_EMAIL);
    expect(await auditFor(grantId)).toEqual([expect.objectContaining({ event: "granted", subject_id: subject, client_id: clientId, client_name: "Fixture Client", scopes: "echo:read" })]);
    expect(await rows("last_used")).toEqual([{ grant_id: grantId, subject_id: subject, last_used_at: null }]);
  });

  it("and before the code is redeemed nothing is in the Audit log", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge });
    expect(f.client.codeFrom(r)).not.toBeNull();
    expect(await rows("audit_log")).toEqual([]);
  });
});

describe("given a signed-in Owner whose request would grant a Private scope, when the authorization completes", () => {
  it("then no Grant is made and the client is told access was denied (until FER-0007)", async () => {
    const f = fermataFor({ email: identityOf("staging").ownerEmail });
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
    expect(r.status).toBe(302);
    const loc = new URL(r.headers.get("location") ?? "");
    expect(`${loc.origin}${loc.pathname}`).toBe(TEST_REDIRECT_URI);
    expect(loc.searchParams.get("error")).toBe("access_denied");
    expect(loc.searchParams.get("code")).toBeNull();
    expect(loc.searchParams.get("iss")).toBe(f.issuer);
    expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
  });
});

describe("given a Subject with a live Grant for a client, when they authorize that client again", () => {
  it("then both Grants stay live", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const first = await f.client.signInAndRedeem(clientId);
    const second = await f.client.signInAndRedeem(clientId);
    expect(grantOf(first.tokens.access_token)).not.toBe(grantOf(second.tokens.access_token));
    for (const t of [first.tokens.access_token, second.tokens.access_token]) expect((await f.authority().validateToken(t)).ok).toBe(true);
    expect((await rows("audit_log")).map((e) => e["event"])).toEqual(["granted", "granted"]);
  });
});

describe("given a client revokes its refresh token (RFC 7009), or a replayed code revokes its Grant", () => {
  it("then revoked is in the Audit log once, naming the granted entry's client, and the Grant's tokens stop working", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const grantId = grantOf(tokens.access_token);
    expect((await f.client.revoke(clientId, tokens.refresh_token ?? "", "refresh_token")).status).toBe(200);
    expect((await f.client.revoke(clientId, tokens.refresh_token ?? "", "refresh_token")).status).toBe(200);
    expect((await auditFor(grantId)).map((e) => [e["event"], e["client_id"], e["client_name"]])).toEqual([
      ["granted", clientId, "Fixture Client"],
      ["revoked", clientId, "Fixture Client"],
    ]);
    expect(await f.authority().validateToken(tokens.access_token)).toEqual({ ok: false });
  });

  it("for a replayed code too", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens, code, verifier } = await f.client.signInAndRedeem(clientId);
    const again = await f.client.exchange(clientId, code, verifier);
    expect(again.status).toBe(400);
    expect(((await again.json()) as { error: string }).error).toBe("invalid_grant");
    expect((await auditFor(grantOf(code))).map((e) => e["event"])).toEqual(["granted", "revoked"]);
    expect(await f.authority().validateToken(tokens.access_token)).toEqual({ ok: false });
  });

  it("and a request naming a live Grant whose record a KV read misses writes nothing", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const grantId = grantOf(tokens.access_token);
    const real = f.kv.get.bind(f.kv);
    f.env["OAUTH_KV"] = { ...f.kv, get: (k: string, o?: unknown) => (k.startsWith("grant:") ? Promise.resolve(null) : real(k, o)), put: f.kv.put.bind(f.kv), delete: f.kv.delete.bind(f.kv), list: f.kv.list.bind(f.kv) };
    expect((await f.client.refresh(clientId, tokens.refresh_token ?? "")).status).toBe(400);
    expect((await f.client.revoke(clientId, tokens.refresh_token ?? "", "refresh_token")).status).toBe(200);
    expect((await auditFor(grantId)).map((e) => e["event"])).toEqual(["granted"]);
  });
});

describe("given an Access token, when Cadence calls the TokenAuthority entrypoint with it", () => {
  it("then it gets the SubjectId, Grant id, Scopes and expiry", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId, "echo:read");
    const answer = await f.authority().validateToken(tokens.access_token);
    const subject = (await rows("subjects"))[0]?.["subject_id"];
    expect(answer).toEqual({ ok: true, subjectId: subject, grantId: grantOf(tokens.access_token), scopes: "echo:read", expiresAt: expect.any(Number) });
    const now = Math.floor(Date.now() / 1000);
    expect(answer.ok && answer.expiresAt - now).toBeLessThanOrEqual(LIFETIMES.access_token);
  });

  it("or one refusal, the same for a token that is unknown, expired, revoked, malformed or for another audience", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const [sid, gid] = tokens.access_token.split(":");
    const tokensToRefuse = ["", "nope", `${sid}:${gid}:${"A".repeat(32)}`, `${tokens.access_token}x`, "a:b:c", "x".repeat(5000)];
    for (const t of tokensToRefuse) expect(await f.authority().validateToken(t)).toEqual({ ok: false });
    // Expired: past the token's life.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + (LIFETIMES.access_token + 5) * 1000);
    expect(await f.authority().validateToken(tokens.access_token)).toEqual({ ok: false });
    vi.useRealTimers();
    // Another audience: production's Fermata never knows staging's tokens (security line 1 has the rest).
    const prod = fermataFor({ env: "production", over: { FERMATA_RESOURCE: "https://example.com/mcp", FERMATA_ISSUER: "https://example.com/oauth" } });
    expect(await prod.authority().validateToken(tokens.access_token)).toEqual({ ok: false });
  });
});

describe("given a Grant past its expiry, when the client refreshes", () => {
  it("while Fermata still holds the Grant's record, then the refresh fails and expired is in the Audit log once", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const grantId = grantOf(tokens.access_token);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + (LIFETIMES.grant_visitor + 1) * 1000);
    const r = await f.client.refresh(clientId, tokens.refresh_token ?? "");
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("invalid_grant");
    vi.setSystemTime(Date.now() + (RECORD_GRACE_SECONDS / 2) * 1000);
    expect((await f.client.refresh(clientId, tokens.refresh_token ?? "")).status).toBe(400);
    expect((await auditFor(grantId)).map((e) => e["event"])).toEqual(["granted", "expired"]);
  });

  it("after the record is gone, then the refresh fails and nothing is written", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const grantId = grantOf(tokens.access_token);
    // The record's KV life has run out: KV no longer holds it.
    for (const k of (await f.kv.list({ prefix: "grant:" })).keys) await f.kv.delete(k.name);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + (LIFETIMES.grant_visitor + RECORD_GRACE_SECONDS + 1) * 1000);
    expect((await f.client.refresh(clientId, tokens.refresh_token ?? "")).status).toBe(400);
    expect((await auditFor(grantId)).map((e) => e["event"])).toEqual(["granted"]);
  });
});

describe("given a refresh succeeds, when it is recorded", () => {
  it("then refreshed is in the Audit log, the new Access token's life is Counterpoint's accessTokenLifetime and never outlives the Grant, and its answer still names the Grant", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const grantId = grantOf(tokens.access_token);
    expect(tokens.expires_in).toBe(LIFETIMES.access_token);
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    // 600 s before the Grant ends: the token is cut to what is left.
    vi.setSystemTime(start + (LIFETIMES.grant_visitor - 600) * 1000);
    const r = await f.client.refresh(clientId, tokens.refresh_token ?? "");
    expect(r.status).toBe(200);
    const fresh = (await r.json()) as { access_token: string; expires_in: number; refresh_token: string };
    expect(fresh.expires_in).toBeGreaterThan(590);
    expect(fresh.expires_in).toBeLessThanOrEqual(600);
    const answer = await f.authority().validateToken(fresh.access_token);
    expect(answer.ok && answer.grantId).toBe(grantId);
    expect((await auditFor(grantId)).map((e) => e["event"])).toEqual(["granted", "refreshed"]);
  });
});

describe("given Cadence reports a Grant as used, when the TokenAuthority entrypoint receives it", () => {
  it("then last-used is stored for that Grant, and an unknown or malformed Grant id changes nothing", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const grantId = grantOf(tokens.access_token);
    expect(await f.authority().recordLastUsed(grantId)).toBe(true);
    const row = (await rows("last_used"))[0];
    expect(typeof row?.["last_used_at"]).toBe("number");
    expect(await f.authority().recordLastUsed("no-such-grant")).toBe(false);
    expect(await f.authority().recordLastUsed("x".repeat(500))).toBe(false);
    expect(await f.authority().recordLastUsed(42 as unknown as string)).toBe(false);
  });
});

describe("given a path under Fermata's routes that it doesn't serve, or a plain-HTTP request", () => {
  it.each([
    "/.well-known/openid-configuration",
    "/.well-known/openid-configuration/oauth",
    "/oauth/.well-known/openid-configuration",
    "/.well-known/oauth-authorization-server",
    "/oauth/",
    "/oauth",
    "/oauthx",
    "/OAUTH/token",
    "/oauth%2Ftoken",
    "/oauth/token/x",
    "/oauth/authorize/",
    "/",
  ])("then %s is 404, never a redirect", async (path) => {
    const f = fermataFor();
    const r = await f.send(new Request(`${f.origin}${path}`, { redirect: "manual" }));
    expect(r.status).toBe(404);
    expect(r.headers.get("location")).toBeNull();
  });

  it("then plain HTTP gets an error and no Location, on every path", async () => {
    const f = fermataFor();
    for (const path of ["/oauth/authorize", "/oauth/token", OAUTH_PATHS.metadata, "/oauth/register", "/x"]) {
      const r = await f.send(new Request(`http://${new URL(f.origin).host}${path}`, { redirect: "manual" }));
      expect(r.status).toBe(400);
      expect(r.headers.get("location")).toBeNull();
    }
  });

  it("then the routes it does serve answer", async () => {
    const f = fermataFor();
    expect((await metadata(f)).status).toBe(200);
    expect((await f.client.register()).response.status).toBe(201);
    expect(await db.prepare("SELECT 1").first()).toBeTruthy();
  });
});
