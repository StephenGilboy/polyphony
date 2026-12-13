// FER-0007 PR 3a: holding an Owner Grant. When the signed-in Owner's
// request would grant a Private scope and the TOTP secret is configured,
// Fermata completes nothing: it holds a Pending owner grant with the Scopes
// shown, binds it to this browser with its own Strict cookie, writes
// owner_grant_requested and answers the code page. On real local D1 and KV.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OWNER_GRANT_COOKIE, ownerGrantHashInput } from "../../src/domain/owner_grant/pending.ts";
import { keyedHash, pagesFor } from "../../src/shell/oauth/link.ts";
import { identityOf } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor, registered, rows } from "./harness.ts";

freshStorePerTest();

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
const FIXTURE_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;

async function asOwner(over: Record<string, unknown> = { OWNER_TOTP_SECRET: FIXTURE_SECRET }, scope = "fugue:write") {
  const f = fermataFor({ email: OWNER_EMAIL, over });
  const clientId = await registered(f);
  const { challenge } = await pkce();
  const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope });
  return { f, clientId, r };
}

const cookieOf = (r: Response) => r.headers.getSetCookie().find((c) => c.startsWith(`${OWNER_GRANT_COOKIE}=`)) ?? null;

describe("given the signed-in Owner asks for a Private scope", () => {
  it("then a Pending owner grant is held, the client gets no code, and the page asks for a TOTP code", async () => {
    const { f, clientId, r } = await asOwner();
    expect(r.status).toBe(200);
    expect(r.headers.get("location")).toBeNull();
    const page = await r.text();
    expect(page).toContain('autocomplete="one-time-code"');
    expect(page).toContain('action="/oauth/owner-grant"');
    expect(page).toContain("<code>fugue:write</code>");
    expect(r.headers.get("cache-control")).toBe("no-store");
    const pending = await rows("pending_owner_grants");
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ owner_subject: OWNER, client_id: clientId, client_name: "Fixture Client", scopes: "fugue:write", ended_at: null });
    expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
  });

  it("then owner_grant_requested is in the Audit log with the client and the Scopes asked for, and no Grant", async () => {
    const { clientId } = await asOwner();
    const audit = await rows("audit_log");
    expect(audit.map((e) => [e.event, e.subject_id, e.client_id, e.scopes, e.grant_id])).toEqual([["owner_grant_requested", OWNER, clientId, "fugue:write", null]]);
  });

  it("security: the pending is bound to this browser by its own Strict cookie, and only the cookie's keyed hash is stored", async () => {
    const { f, r } = await asOwner();
    const cookie = cookieOf(r);
    expect(cookie).toMatch(new RegExp(`^${OWNER_GRANT_COOKIE}=[A-Za-z0-9_-]{43}; Max-Age=600; Secure; HttpOnly; SameSite=Strict; Path=/$`));
    const value = (cookie ?? "").split(";")[0]?.split("=")[1] ?? "";
    const p = await pagesFor(f.env);
    if (p === null) throw new Error("no pages");
    const [row] = await rows("pending_owner_grants");
    expect(row?.cookie_hash).toBe(await keyedHash(p.key, ownerGrantHashInput(value)));
    expect(JSON.stringify(await rows("pending_owner_grants"))).not.toContain(value);
    expect(await r.text()).not.toContain(value);
  });

  it("security: the Scopes held are exactly the ones Counterpoint decided, fixed at creation", async () => {
    await asOwner(undefined, "fugue:write echo:read");
    const [row] = await rows("pending_owner_grants");
    expect(row?.scopes).toBe("echo:read fugue:write");
  });
});

describe("given a Pending owner grant exists", () => {
  it("when another Owner Grant is asked for, then no second pending is created, nothing is written to the Audit log, and the page says one is waiting", async () => {
    const { f, clientId } = await asOwner();
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
    expect(r.status).toBe(409);
    expect(await r.text()).toContain("already waiting");
    expect(cookieOf(r)).toBeNull();
    expect(await rows("pending_owner_grants")).toHaveLength(1);
    expect((await rows("audit_log")).map((e) => e.event)).toEqual(["owner_grant_requested"]);
  });

  it("when it is older than 10 minutes and another is asked for, then the old one expires once (owner_grant_expired) and the new one is held", async () => {
    const { f, clientId } = await asOwner();
    // The row's fields are fixed, so the test lifts the trigger to age it.
    await db.batch([db.prepare("DROP TRIGGER pending_owner_grants_fixed")]);
    await db.prepare("UPDATE pending_owner_grants SET created_at = created_at - 600").run();
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
    expect(r.status).toBe(200);
    const pending = await rows("pending_owner_grants");
    expect(pending.map((p) => p.end_reason)).toEqual(expect.arrayContaining(["expired", null]));
    expect((await rows("audit_log")).map((e) => e.event)).toEqual(["owner_grant_requested", "owner_grant_expired", "owner_grant_requested"]);
  });
});

describe("given a Pending owner grant at its edges", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("when it is 599 seconds old and another is asked for, then it still blocks the new one", async () => {
    const { f, clientId } = await asOwner();
    await db.batch([db.prepare("DROP TRIGGER pending_owner_grants_fixed")]);
    // One frozen clock for the ageing and the second request, so no second boundary falls between them.
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = Math.floor(Date.now() / 1000);
    await db.prepare("UPDATE pending_owner_grants SET created_at = ?1").bind(now - 599).run();
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
    expect(r.status).toBe(409);
    expect((await rows("pending_owner_grants")).map((p) => p.end_reason)).toEqual([null]);
  });

  it("security: when 10 holds race, then exactly one is held and the other nine are told one is waiting", async () => {
    const { f, clientId } = await asOwner();
    await db.prepare("DELETE FROM pending_owner_grants").run();
    const challenges = await Promise.all(Array.from({ length: 10 }, () => pkce()));
    const rs = await Promise.all(challenges.map(({ challenge }) => f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" })));
    expect(rs.map((r) => r.status).sort()).toEqual([200, ...Array.from({ length: 9 }, () => 409)]);
    expect((await rows("pending_owner_grants")).filter((p) => p.ended_at === null)).toHaveLength(1);
  });

  it("security: the stored hash's label is the Owner-grant cookie's own", () => {
    expect(ownerGrantHashInput("v")).toBe("owner-grant:v");
  });
});

describe("given no usable OWNER_TOTP_SECRET", () => {
  for (const [what, over] of [
    ["absent", {}],
    ["malformed", { OWNER_TOTP_SECRET: "not base32!" }],
    ["under 128 bits", { OWNER_TOTP_SECRET: FIXTURE_SECRET.slice(0, 16) }],
  ] as const) {
    it(`when it is ${what} and the Owner asks for a Private scope, then the client gets access_denied and nothing is held`, async () => {
      const { f, r } = await asOwner(over);
      expect(r.status).toBe(302);
      expect(new URL(r.headers.get("location") ?? "").searchParams.get("error")).toBe("access_denied");
      expect(await rows("pending_owner_grants")).toEqual([]);
      expect(await rows("audit_log")).toEqual([]);
      expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
    });
  }
});

describe("given the Owner asks for Public scopes only", () => {
  it("then no code is asked for and nothing is held", async () => {
    const { f, r } = await asOwner(undefined, "echo:read");
    expect(r.status).toBe(302);
    expect(f.client.codeFrom(r)).not.toBeNull();
    expect(await rows("pending_owner_grants")).toEqual([]);
  });
});

describe("given a Visitor asks for a Private scope", () => {
  it("then nothing is held", async () => {
    const f = fermataFor({ over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
    const clientId = await registered(f);
    const { challenge } = await pkce();
    await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
    expect(await rows("pending_owner_grants")).toEqual([]);
  });
});
