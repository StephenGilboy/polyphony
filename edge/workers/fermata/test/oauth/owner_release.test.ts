// FER-0007 PR 3b: releasing, denying and expiring a Pending owner grant.
// The Owner posts the code from his authenticator to /oauth/owner-grant
// from the browser that holds the pending's cookie. A valid code releases
// exactly the Scopes shown and redirects to the client with a code; five
// wrong codes deny it; ten minutes end it; anything without a live
// pending, its cookie or the same origin is refused and counts toward
// nothing. On real local D1 and KV.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor, holdClockPerTest, registered, rows, waitingForm } from "./harness.ts";

freshStorePerTest();
afterEach(() => {
  vi.unstubAllGlobals();
});
holdClockPerTest();

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
const FIXTURE_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;

type F = ReturnType<typeof fermataFor>;

async function codeFor(offset = 0): Promise<string> {
  const bytes = decodeOwnerTotpSecret(FIXTURE_SECRET);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000) + offset);
}

const cookieValue = (r: Response): string | null => {
  const c = r.headers.getSetCookie().find((s) => s.startsWith(`${OWNER_GRANT_COOKIE}=`));
  return c === undefined ? null : (c.split(";")[0]?.slice(OWNER_GRANT_COOKIE.length + 1) ?? null);
};

/** Signs the Owner in, approves a Private scope and answers the held pending's cookie value and the PKCE verifier. */
async function held(f: F, clientId: string, scope = "fugue:write", redirectUri = TEST_REDIRECT_URI): Promise<{ cookie: string; verifier: string; page: string }> {
  const { verifier, challenge } = await pkce();
  const r = await f.client.authorize({ clientId, redirectUri, challenge, scope });
  const cookie = cookieValue(r);
  if (r.status !== 200 || cookie === null) throw new Error(`not held: ${r.status}`);
  return { cookie, verifier, page: await r.text() };
}

async function owner(): Promise<{ f: F; clientId: string }> {
  const f = fermataFor({ email: OWNER_EMAIL, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
  return { f, clientId: await registered(f) };
}

async function post(f: F, cookie: string | null, code: string, headers: Record<string, string> = { origin: f.origin }): Promise<Response> {
  return f.send(
    new Request(`${f.origin}/oauth/owner-grant`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie === null ? {} : { cookie: `${OWNER_GRANT_COOKIE}=${cookie}` }), ...headers },
      body: cookie === null ? new URLSearchParams({ code }).toString() : await waitingForm(f, cookie, code),
    }),
  );
}

const events = async () => (await rows("audit_log")).map((e) => e.event);
const guesses = async () => (await rows("owner_code_failures")).length;
const age = async (secs: number) => {
  // The pending's fields are fixed by trigger, so the test lifts it to age the row.
  await db.batch([db.prepare("DROP TRIGGER IF EXISTS pending_owner_grants_fixed")]);
  await db.prepare("UPDATE pending_owner_grants SET created_at = created_at - ?1 WHERE ended_at IS NULL").bind(secs).run();
};

describe("given a Pending owner grant, when a valid code is entered", () => {
  it("for a request whose first client_id has a name that starts with a question mark, then the Grant is the held client's, the one the library reads (FU-944)", async () => {
    const { f, clientId } = await owner();
    const other = await registered(f, { client_name: "Other Client" });
    const { verifier, challenge } = await pkce();
    const url = new URL(f.client.authorizeUrl({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" }));
    const r = await f.send(new Request(`${url.origin}${url.pathname}??client_id=${encodeURIComponent(other)}&${url.search.slice(1)}`, { redirect: "manual" }));
    expect((await rows("pending_owner_grants"))[0]).toMatchObject({ client_id: clientId, client_name: "Fixture Client" });
    const got = f.client.codeFrom(await post(f, cookieValue(r), await codeFor()));
    expect((await f.client.exchange(clientId, got?.code ?? "", verifier)).status).toBe(200);
  });

  it("for the current step, then the Grant is released with the Scopes asked for and owner_grant_released is logged", async () => {
    const { f, clientId } = await owner();
    const { cookie, verifier } = await held(f, clientId);
    const r = await post(f, cookie, await codeFor());
    const got = f.client.codeFrom(r);
    expect(got?.location.origin + (got?.location.pathname ?? "")).toBe(TEST_REDIRECT_URI);
    expect(got?.state).toBe("fixture-state");
    expect(r.headers.getSetCookie()).toContain(`${OWNER_GRANT_COOKIE}=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/`);
    const t = await f.client.exchange(clientId, got?.code ?? "", verifier);
    expect(t.status).toBe(200);
    expect(((await t.json()) as { scope: string }).scope).toBe("fugue:write");
    const [p] = await rows("pending_owner_grants");
    expect(p).toMatchObject({ end_reason: "released" });
    expect(typeof p?.released_step).toBe("number");
    const audit = await rows("audit_log");
    // The exchange then writes the Grant's own granted entry, as for any Grant.
    expect(audit.map((e) => e.event)).toEqual(["owner_grant_requested", "owner_grant_released", "granted"]);
    expect(audit[2]?.grant_id).toBe(audit[1]?.grant_id);
    expect(audit[1]).toMatchObject({ subject_id: OWNER, client_id: clientId, scopes: "fugue:write" });
    expect(typeof audit[1]?.grant_id).toBe("string");
    expect(await guesses()).toBe(0);
  });

  it("for the step before, then the Grant is released", async () => {
    const { f, clientId } = await owner();
    const { cookie } = await held(f, clientId);
    expect(f.client.codeFrom(await post(f, cookie, await codeFor(-1)))).not.toBeNull();
  });

  it("then a refresh of the released Grant asks for no code", async () => {
    const { f, clientId } = await owner();
    const { cookie, verifier } = await held(f, clientId);
    const got = f.client.codeFrom(await post(f, cookie, await codeFor()));
    const tokens = (await (await f.client.exchange(clientId, got?.code ?? "", verifier)).json()) as { refresh_token: string };
    const r = await f.client.refresh(clientId, tokens.refresh_token);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { scope: string }).scope).toBe("fugue:write");
  });
});

describe("given a Pending owner grant, when a wrong code is entered", () => {
  it("from two steps away, then it is refused, owner_totp_failed is logged and the pending still waits", async () => {
    const { f, clientId } = await owner();
    const { cookie } = await held(f, clientId);
    const r = await post(f, cookie, await codeFor(-2));
    expect(r.status).toBe(400);
    const page = await r.text();
    expect(page).toContain('class="error-summary"');
    expect(page).toContain("That code didn&#39;t work");
    expect(await events()).toEqual(["owner_grant_requested", "owner_totp_failed"]);
    expect((await rows("pending_owner_grants"))[0]?.ended_at).toBeNull();
  });

  it("5 times, then it is denied (owner_grant_denied), and a new pending's codes are refused as locked", async () => {
    const { f, clientId } = await owner();
    const { cookie } = await held(f, clientId);
    for (let i = 0; i < 4; i++) expect((await post(f, cookie, "000000")).status).toBe(400);
    const fifth = await post(f, cookie, "000000");
    expect(fifth.status).toBe(403);
    expect(await fifth.text()).toContain("denied");
    expect((await rows("pending_owner_grants"))[0]?.end_reason).toBe("denied");
    expect((await events()).filter((e) => e === "owner_grant_denied")).toHaveLength(1);
    // A new pending inside the hour: even the right code is refused as locked, and nothing is released.
    const again = await held(f, clientId);
    const locked = await post(f, again.cookie, await codeFor());
    expect(locked.status).toBe(429);
    expect(await locked.text()).toContain("Too many codes");
    expect(f.client.codeFrom(locked)).toBeNull();
    expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
  });
});

describe("FER-0014: given a Pending owner grant whose way back is this device", () => {
  const ASKED = "http://localhost:33418/callback";
  const box = "Connecting sends access to a program on this device.";
  const unchecked = "This app chose its own name, and nobody has checked it.";

  it("then the first, refused and locked code pages all show the box and where the name comes from, and the right code still releases", async () => {
    const f = fermataFor({ email: OWNER_EMAIL, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
    const clientId = await registered(f, { redirect_uris: ["http://localhost/callback"] });
    const { cookie, verifier, page } = await held(f, clientId, "fugue:write", ASKED);
    const refused = await post(f, cookie, "000000");
    expect(refused.status).toBe(400);
    for (const p of [page, await refused.text()]) {
      expect(p).toContain(box);
      expect(p).toContain(unchecked);
      expect(p).toContain("<strong>localhost:33418</strong>");
    }
    const got = f.client.codeFrom(await post(f, cookie, await codeFor()));
    expect((await f.client.exchange(clientId, got?.code ?? "", verifier, { redirect_uri: ASKED })).status).toBe(200);

    const again = await held(f, clientId, "fugue:write", ASKED);
    for (let i = 0; i < 4; i++) await post(f, again.cookie, "000000");
    const third = await held(f, clientId, "fugue:write", ASKED);
    const locked = await post(f, third.cookie, "000000");
    expect(locked.status).toBe(429);
    const lockedPage = await locked.text();
    expect(lockedPage).toContain(box);
    expect(lockedPage).toContain(unchecked);
  });

  it("but when the way back is a website, then neither the first nor the refused page has the box", async () => {
    const { f, clientId } = await owner();
    const { cookie, page } = await held(f, clientId);
    for (const p of [page, await (await post(f, cookie, "000000")).text()]) {
      expect(p).not.toContain("on this device");
      expect(p).toContain(unchecked);
    }
  });
});

describe("security: given a Pending owner grant, when a code page says where the app's name comes from (FER-0014)", () => {
  /** The first and the refused code page of a held request from `clientId`. */
  async function codePages(f: F, clientId: string): Promise<readonly string[]> {
    const { cookie, page } = await held(f, clientId);
    const refused = await post(f, cookie, "000000");
    expect(refused.status).toBe(400);
    return [page, await refused.text()];
  }

  it("then an app known by a Client ID Metadata Document is said to come from that document's host", async () => {
    const f = fermataFor({ email: OWNER_EMAIL, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
    const id = "https://apps.example.test/client.json";
    vi.stubGlobal("fetch", async () =>
      Response.json({ client_id: id, client_name: "Known App", redirect_uris: [TEST_REDIRECT_URI], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
    );
    for (const p of await codePages(f, id)) {
      expect(p).toContain('<h2 id="client">Known App</h2>');
      expect(p).toContain("details come from <strong>apps.example.test</strong>");
      expect(p).not.toContain("chose its own name");
    }
  });

  it("then an app that registered itself and is named like a metadata document's URL is still said to have chosen its own name", async () => {
    const f = fermataFor({ email: OWNER_EMAIL, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
    const name = "https://claude.ai/client.json";
    for (const p of await codePages(f, await registered(f, { client_name: name }))) {
      expect(p).toContain(`<h2 id="client">${name}</h2>`);
      expect(p).toContain("This app chose its own name, and nobody has checked it.");
      expect(p).not.toContain("details come from");
    }
  });
});

describe("given a code was already used to release a Grant", () => {
  it("when the same code is entered again within its step for a new pending, then it is refused", async () => {
    const { f, clientId } = await owner();
    const code = await codeFor();
    const first = await held(f, clientId);
    expect(f.client.codeFrom(await post(f, first.cookie, code))).not.toBeNull();
    const second = await held(f, clientId);
    const r = await post(f, second.cookie, code);
    expect(r.status).toBe(400);
    expect(f.client.codeFrom(r)).toBeNull();
  });
});

describe("given a Pending owner grant, when 10 minutes pass without a valid code", () => {
  it("then a posted code finds it expired, owner_grant_expired is logged once, and nothing is counted", async () => {
    const { f, clientId } = await owner();
    const { cookie } = await held(f, clientId);
    await age(600);
    const r = await post(f, cookie, await codeFor());
    expect(r.status).toBe(410);
    expect(await r.text()).toContain("expired");
    expect(f.client.codeFrom(r)).toBeNull();
    expect(r.headers.getSetCookie()).toContain(`${OWNER_GRANT_COOKIE}=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/`);
    expect((await post(f, cookie, await codeFor())).status).toBe(410);
    expect(await events()).toEqual(["owner_grant_requested", "owner_grant_expired"]);
    expect(await guesses()).toBe(0);
  });
});

describe("given the Owner has a released Owner Grant", () => {
  it("when a new Owner Grant is requested, then it is held again; when that one is released, the first still works", async () => {
    const { f, clientId } = await owner();
    const a = await held(f, clientId);
    const gotA = f.client.codeFrom(await post(f, a.cookie, await codeFor(-1)));
    const tokensA = (await (await f.client.exchange(clientId, gotA?.code ?? "", a.verifier)).json()) as { refresh_token: string };
    const b = await held(f, clientId);
    expect(f.client.codeFrom(await post(f, b.cookie, await codeFor()))).not.toBeNull();
    expect((await f.client.refresh(clientId, tokensA.refresh_token)).status).toBe(200);
  });

  it("when a later Pending owner grant expires or is denied, then the existing Grant's refresh still works", async () => {
    const { f, clientId } = await owner();
    const a = await held(f, clientId);
    const got = f.client.codeFrom(await post(f, a.cookie, await codeFor()));
    const tokens = (await (await f.client.exchange(clientId, got?.code ?? "", a.verifier)).json()) as { refresh_token: string };
    const b = await held(f, clientId);
    for (let i = 0; i < 5; i++) await post(f, b.cookie, "000000");
    expect((await rows("pending_owner_grants")).map((p) => p.end_reason)).toEqual(["released", "denied"]);
    expect((await f.client.refresh(clientId, tokens.refresh_token)).status).toBe(200);
  });
});

describe("security: a code posted without what binds it to a live pending", () => {
  it("without the cookie, with a forged one, or for a released pending, is refused and counts toward nothing", async () => {
    const { f, clientId } = await owner();
    const { cookie } = await held(f, clientId);
    const forged = `${cookie.slice(0, -2)}${cookie.endsWith("AA") ? "Ag" : "AA"}`;
    for (const c of [null, forged]) {
      const r = await post(f, c, await codeFor());
      expect(r.status).toBe(410);
      expect(f.client.codeFrom(r)).toBeNull();
    }
    expect(await guesses()).toBe(0);
    expect(await events()).toEqual(["owner_grant_requested"]);
    expect(f.client.codeFrom(await post(f, cookie, await codeFor()))).not.toBeNull();
    const after = await post(f, cookie, await codeFor(1));
    expect(after.status).toBe(410);
    expect(await guesses()).toBe(0);
  });

  it("from another origin, is refused as cross-site and counts toward nothing", async () => {
    const { f, clientId } = await owner();
    const { cookie } = await held(f, clientId);
    for (const headers of [{ origin: "https://evil.example.test" }, { "sec-fetch-site": "cross-site" }]) {
      const r = await post(f, cookie, await codeFor(), headers);
      expect(r.status).toBe(403);
    }
    expect(await guesses()).toBe(0);
    expect((await rows("pending_owner_grants"))[0]?.ended_at).toBeNull();
  });

  it("other than POST, is refused", async () => {
    const { f } = await owner();
    const r = await f.send(new Request(`${f.origin}/oauth/owner-grant`));
    expect(r.status).toBe(405);
    expect(r.headers.get("allow")).toBe("POST");
  });
});

describe("security: two submits race", () => {
  it("with the same valid code, then exactly one releases", async () => {
    const { f, clientId } = await owner();
    const { cookie } = await held(f, clientId);
    const code = await codeFor();
    const rs = await Promise.all([post(f, cookie, code), post(f, cookie, code)]);
    expect(rs.filter((r) => f.client.codeFrom(r) !== null)).toHaveLength(1);
    const e = await events();
    expect(e.filter((x) => x === "owner_grant_released")).toHaveLength(1);
    // A loser's guess stays counted only with its owner_totp_failed entry (PR 3b review note 1).
    expect(e.filter((x) => x === "owner_totp_failed").length).toBe(await guesses());
  });

  it("with codes for steps s and s+1, then exactly one releases, one step is used, and the other is a failure in the Audit log", async () => {
    const { f, clientId } = await owner();
    const { cookie } = await held(f, clientId);
    const [now, next] = [await codeFor(0), await codeFor(1)];
    const rs = await Promise.all([post(f, cookie, now), post(f, cookie, next)]);
    expect(rs.filter((r) => f.client.codeFrom(r) !== null)).toHaveLength(1);
    const e = await events();
    expect(e.filter((x) => x === "owner_grant_released")).toHaveLength(1);
    const [p] = await rows("pending_owner_grants");
    const [state] = await rows("owner_totp_state");
    expect(state?.last_used_step).toBe(p?.released_step);
    // The loser's guess stays counted, and the Audit log says so (or it never got past the ended pending).
    expect(e.filter((x) => x === "owner_totp_failed").length).toBe(await guesses());
  });
});

describe("security: the Scopes released are those shown when the pending was created", () => {
  it("when the stored request's scope is changed afterwards, then the released Grant holds exactly the Scopes shown", async () => {
    const { f, clientId } = await owner();
    const { cookie, verifier } = await held(f, clientId);
    await db.batch([db.prepare("DROP TRIGGER IF EXISTS pending_owner_grants_fixed")]);
    await db.prepare("UPDATE pending_owner_grants SET auth_query = replace(auth_query, 'scope=fugue%3Awrite', 'scope=fugue%3Awrite+fugue%3Aread_private')").run();
    const got = f.client.codeFrom(await post(f, cookie, await codeFor()));
    const t = await f.client.exchange(clientId, got?.code ?? "", verifier);
    expect(((await t.json()) as { scope: string }).scope).toBe("fugue:write");
  });

  it("when the stored request names another client, then nothing is released and the Owner starts again (PR 3b review note 2)", async () => {
    const { f, clientId } = await owner();
    const other = await registered(f);
    const { cookie } = await held(f, clientId);
    await db.batch([db.prepare("DROP TRIGGER IF EXISTS pending_owner_grants_fixed")]);
    await db.prepare("UPDATE pending_owner_grants SET auth_query = replace(auth_query, ?1, ?2)").bind(encodeURIComponent(clientId), encodeURIComponent(other)).run();
    const r = await post(f, cookie, await codeFor());
    expect(r.status).toBe(410);
    expect(f.client.codeFrom(r)).toBeNull();
    expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
    expect(await events()).not.toContain("owner_grant_released");
  });

  it("when the stored Owner is not the configured Owner, then nothing is released and nothing is counted", async () => {
    const { f, clientId } = await owner();
    const { cookie } = await held(f, clientId);
    await db.batch([db.prepare("DROP TRIGGER IF EXISTS pending_owner_grants_fixed")]);
    await db.prepare("UPDATE pending_owner_grants SET owner_subject = ?1").bind("B".repeat(43)).run();
    const r = await post(f, cookie, await codeFor());
    expect(r.status).toBe(410);
    expect(await guesses()).toBe(0);
  });
});

describe("security: given any request, when Fermata logs or responds", () => {
  it("then the TOTP secret and a valid submitted code never appear", async () => {
    const { f, clientId } = await owner();
    const { cookie } = await held(f, clientId);
    const code = await codeFor();
    const { result, lines } = await captured(() => post(f, cookie, code));
    const body = `${result.headers.get("location") ?? ""}${await result.text()}`;
    for (const text of [lines.join("\n"), body, JSON.stringify(await rows("audit_log")), JSON.stringify(await rows("pending_owner_grants"))]) {
      expect(text).not.toContain(code);
      expect(text).not.toContain(FIXTURE_SECRET);
    }
  });
});

describe("security: given a held request whose app now has a name nobody can see", () => {
  it("when the right code is entered, then no Grant is made and nothing goes back to the app", async () => {
    const { f, clientId } = await owner();
    const { cookie } = await held(f, clientId);
    const record = JSON.parse(String(await f.kv.get(`client:${clientId}`))) as Record<string, unknown>;
    await f.kv.put(`client:${clientId}`, JSON.stringify({ ...record, clientName: "\u3000" }));
    const r = await post(f, cookie, await codeFor());
    expect(r.headers.get("location")).toBeNull();
    expect(await events()).not.toContain("owner_grant_released");
  });
});
