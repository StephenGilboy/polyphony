// FER-0004 Test plan 5 (FU-442): the library internals Fermata relies on,
// pinned against the pinned version, so a bump that changes one fails here
// loudly instead of quietly breaking an end entry or an answer.
import { afterEach, describe, expect, it, vi } from "vitest";
import { LIFETIMES } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { auditFor, fermataFor, grantOf, registered } from "./harness.ts";

freshStorePerTest();
afterEach(() => vi.useRealTimers());

async function sha256hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("the library Fermata pins (1.4.2)", () => {
  it("formats codes and tokens as <SubjectId>:<GrantId>:<secret>, keys a Grant as grant:<SubjectId>:<GrantId> and an Access token as token:<...>:<SHA-256 hex>", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens, code } = await f.client.signInAndRedeem(clientId);
    for (const t of [code, tokens.access_token, tokens.refresh_token ?? ""]) expect(t).toMatch(/^[A-Za-z0-9_-]{43}:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]+$/);
    const [sid, gid] = tokens.access_token.split(":");
    const grant = (await f.kv.get(`grant:${sid}:${gid}`, { type: "json" })) as Record<string, unknown> | null;
    expect(grant).not.toBeNull();
    expect(grant?.["refreshTokenId"]).toBe(await sha256hex(tokens.refresh_token ?? ""));
    expect(grant?.["clientId"]).toBe(clientId);
    expect(await f.kv.get(`token:${sid}:${gid}:${await sha256hex(tokens.access_token)}`)).not.toBeNull();
  });

  it("keeps the previous refresh token's id on the record after a rotation", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const r = (await (await f.client.refresh(clientId, tokens.refresh_token ?? "")).json()) as { refresh_token: string };
    const [sid, gid] = tokens.access_token.split(":");
    const grant = (await f.kv.get(`grant:${sid}:${gid}`, { type: "json" })) as Record<string, unknown>;
    expect(grant["previousRefreshTokenId"]).toBe(await sha256hex(tokens.refresh_token ?? ""));
    expect(grant["refreshTokenId"]).toBe(await sha256hex(r.refresh_token));
  });

  it("runs the exchange callback before writing anything: a store failure there leaves the code redeemable once the store is back", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { verifier, challenge } = await (await import("@polyphony/testkit/fermata/client")).pkce();
    const got = f.client.codeFrom(await f.client.authorize({ clientId, redirectUri: (await import("@polyphony/testkit/fermata/client")).TEST_REDIRECT_URI, challenge }));
    if (got === null) throw new Error("no code");
    const puts: string[] = [];
    const real = f.kv;
    const db = f.env["DB"];
    f.env["OAUTH_KV"] = { get: real.get.bind(real), delete: real.delete.bind(real), list: real.list.bind(real), put: (k: string, v: string, o?: unknown) => (puts.push(k), real.put(k, v, o)) };
    f.env["DB"] = { prepare: () => { throw new Error("d1 down"); }, batch: () => Promise.reject(new Error("d1 down")) };
    expect((await f.client.exchange(clientId, got.code, verifier)).status).toBeGreaterThanOrEqual(400);
    expect(puts).toEqual([]);
    f.env["DB"] = db;
    f.env["OAUTH_KV"] = real;
    expect((await f.client.exchange(clientId, got.code, verifier)).status).toBe(200);
    expect((await auditFor(grantOf(got.code))).map((e) => e["event"])).toEqual(["granted"]);
  });

  it("reports a replayed code to onError as code_replayed, which Fermata logs as category and reason only", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { code, verifier } = await f.client.signInAndRedeem(clientId);
    // Make the record look redeemed without Fermata's own guard (the library's own replay check).
    const [sid, gid] = code.split(":");
    const { lines } = await captured(async () => {
      const g = (await f.kv.get(`grant:${sid}:${gid}`, { type: "json" })) as Record<string, unknown>;
      expect(g["authCodeWrappedKey"]).toBeUndefined();
      return f.client.exchange(clientId, code, verifier);
    });
    expect(lines.some((l) => l.includes("code_replayed"))).toBe(true);
    for (const l of lines) expect(l.includes(code)).toBe(false);
  });

  it("honours revokeExistingGrants: false for a registered client, and sets each Grant's record life from the callback", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const a = await f.client.signInAndRedeem(clientId);
    const b = await f.client.signInAndRedeem(clientId);
    expect((await f.kv.list({ prefix: "grant:" })).keys.length).toBe(2);
    const [sid, gid] = b.tokens.access_token.split(":");
    const g = (await f.kv.get(`grant:${sid}:${gid}`, { type: "json" })) as { expiresAt: number; createdAt: number };
    expect(g.expiresAt - Math.floor(Date.now() / 1000)).toBeGreaterThan(LIFETIMES.grant_visitor);
    void a;
  });
});
