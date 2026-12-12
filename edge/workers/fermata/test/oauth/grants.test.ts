// FER-0005 PR 3a (acceptance 1 and 4, security for the Grants link and
// session; D-325, D-255): /oauth/grants in the Workers runtime against real
// local D1 and KV, with a fake siteverify and limiter and a recording
// send_email binding. The email form mails a Grants link; Open in the
// browser that asked starts a Grants session; the page lists the session
// Subject's Grants and writes `expired` where the record proves it; sign-out
// ends the session. Revoke is PR 3b's.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { testSignIn } from "@polyphony/testkit/fermata/sign-in";
import { describe, expect, it } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { CSP, TURNSTILE_CSP } from "../../src/domain/pages/headers.ts";
import { BROWSER_COOKIE } from "../../src/domain/sign_in/links.ts";
import { grantsPage } from "../../src/shell/grants_view/page.ts";
import { writeEnd } from "../../src/shell/oauth/ends.ts";
import { keyedHash, pagesFor } from "../../src/shell/oauth/link.ts";
import { fermataLog } from "../../src/shell/oauth/log.ts";
import { type EmailSignInDeps, emailSignIn } from "../../src/shell/oauth/sign_in/email.ts";
import { insertGrantsSession, insertSignInLinkRequest } from "../../src/shell/storage/index.ts";
import { LIFETIMES, TEST_TURNSTILE_TOKEN } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { type KvLike, VISITOR_EMAIL, db, fermataFor, registered, rows } from "./harness.ts";

freshStorePerTest();

const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const realNow = () => Math.floor(Date.now() / 1000);
const SESSION = new RegExp(`^${GRANTS_COOKIE}=([A-Za-z0-9_-]{43}); Max-Age=${LIFETIMES.sign_in_link}; Secure; HttpOnly; SameSite=Strict; Path=/$`);

type Verified = Parameters<EmailSignInDeps["verify"]>[0];

/** A Fermata whose Grants page (and, with `emailForm`, its authorize form) mails links; its test sign-in makes Grants for VISITOR_EMAIL. */
function setup(o: { now?: () => number; emailForm?: boolean; over?: Record<string, unknown> } = {}) {
  const checks: Verified["check"][] = [];
  const deps: EmailSignInDeps = { verify: async (v) => (checks.push(v.check), v.token === TEST_TURNSTILE_TOKEN), now: o.now ?? realNow, random };
  const limiter = { limit: async () => ({ success: true }) };
  const f = fermataFor({ grants: grantsPage(deps), over: { SIGN_IN_IP_LIMIT: limiter, ...o.over }, ...(o.emailForm === true ? { signIn: emailSignIn(deps) } : {}) });
  return { f, checks };
}

type F = ReturnType<typeof fermataFor>;

const at = (f: F, path: string) => `${f.origin}${path}`;
const get = (f: F, path: string, cookie?: string) => f.send(new Request(at(f, path), { redirect: "manual", headers: cookie === undefined ? {} : { cookie } }));
const post = (f: F, path: string, body: Record<string, string>, o: { cookie?: string; origin?: string } = {}) =>
  f.send(
    new Request(at(f, path), {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: o.origin ?? f.origin, "cf-connecting-ip": "192.0.2.44", ...(o.cookie === undefined ? {} : { cookie: o.cookie }) },
      body: new URLSearchParams(body).toString(),
    }),
  );

/** Asks for a Grants link: answers the response, the link's path from the mail, and the browser cookie that asked. */
async function askForLink(f: F, email = VISITOR_EMAIL) {
  const r = await post(f, "/oauth/grants", { email, "cf-turnstile-response": TEST_TURNSTILE_TOKEN });
  const m = f.mail.sent.at(-1);
  const path = m?.text.match(new RegExp(`${f.origin}(/oauth/link/[A-Za-z0-9_-]{43})`))?.[1] ?? "";
  return { r, path, browser: r.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

/** Opens a mailed Grants link in the browser that asked: answers the session cookie. */
async function signInToGrants(f: F): Promise<string> {
  const l = await askForLink(f);
  const opened = await post(f, l.path, { decision: "open" }, { cookie: l.browser });
  expect(opened.status).toBe(303);
  return opened.headers.get("set-cookie")?.split(";")[0] ?? "";
}

/** A Grant for the Fermata's test sign-in address (VISITOR_EMAIL unless set): answers its id and Subject. */
async function grantFor(f: F): Promise<{ grantId: string; subjectId: string }> {
  await f.client.signInAndRedeem(await registered(f));
  const g = (await rows("audit_log")).filter((e) => e["event"] === "granted").at(-1);
  return { grantId: String(g?.["grant_id"]), subjectId: String(g?.["subject_id"]) };
}

/** A session row made directly (as if Open ran at `createdAt`): answers its cookie. */
async function sessionAt(f: F, subjectId: string, createdAt: number): Promise<string> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  const id = random();
  const made = await insertGrantsSession(db, { sessionHash: await keyedHash(p.key, grantsSessionHashInput(id)), subjectId, createdAt });
  if (!made.ok) throw new Error(made.error.code);
  return `${GRANTS_COOKIE}=${id}`;
}

describe("given no Grants session, when /oauth/grants is opened", () => {
  it("then it is the email form for a Grants link, with Turnstile's grants action, and lists nothing", async () => {
    const { f } = setup();
    const r = await get(f, "/oauth/grants");
    expect(r.status).toBe(200);
    const page = await r.text();
    expect(page).toContain("See your connections");
    expect(page).toContain('data-action="grants"');
    expect(page).toContain('action="/oauth/grants"');
    expect(page).not.toContain("Fixture Client");
    expect(r.headers.get("content-security-policy")).toBe(TURNSTILE_CSP);
  });
});

describe("given a Turnstile pass and an email on the Grants form", () => {
  it("then one Grants link is stored for this browser, never an authorization's, and its mail says it opens the connections page", async () => {
    const { f } = setup();
    const l = await askForLink(f, "Visitor@Example.test");
    expect(l.r.status).toBe(200);
    expect(await l.r.text()).toContain("Check your inbox");
    expect(l.r.headers.get("content-security-policy")).toBe(CSP);
    expect(l.browser).toMatch(new RegExp(`^${BROWSER_COOKIE}=[A-Za-z0-9_-]{43}$`));
    expect(await rows("sign_in_links")).toHaveLength(1);
    expect(await rows("grants_link_requests")).toHaveLength(1);
    expect(await rows("sign_in_link_requests")).toEqual([]);
    const m = f.mail.sent[0];
    expect(m?.to).toBe(VISITOR_EMAIL);
    expect(m?.subject).toBe("Your link to your connections on Example Site");
    expect(m?.text).toContain("see the apps you connected");
    expect(m?.text).toContain("for 7 minutes");
    expect(l.path).toMatch(/^\/oauth\/link\//);
  });

  it("then a Grants link and a Sign-in link share one budget per address (SIGN_IN_LIMIT)", async () => {
    const { f } = setup({ emailForm: true });
    const clientId = await registered(f);
    const { challenge } = await pkce();
    const authorize = new URL(f.client.authorizeUrl({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "echo:read" }));
    expect((await post(f, `${authorize.pathname}${authorize.search}`, { email: VISITOR_EMAIL, "cf-turnstile-response": TEST_TURNSTILE_TOKEN })).status).toBe(200);
    await askForLink(f);
    await askForLink(f);
    expect(await rows("sign_in_links")).toHaveLength(2);
    expect(f.mail.sent).toHaveLength(2);
  });

  it("security: then a failed Turnstile mails nothing and stores nothing", async () => {
    const { f } = setup();
    const r = await post(f, "/oauth/grants", { email: VISITOR_EMAIL, "cf-turnstile-response": "wrong" });
    expect(r.status).toBe(400);
    expect(await rows("sign_in_links")).toEqual([]);
    expect(f.mail.sent).toEqual([]);
  });
});

describe("given a mailed Grants link, opened in the browser that asked", () => {
  it("then GET shows Open and consumes nothing; Open starts a Strict session for that Subject, writes grants_session_started, and lists its Grants", async () => {
    const { f } = setup();
    const { grantId, subjectId } = await grantFor(f);
    const l = await askForLink(f);
    for (let i = 0; i < 2; i++) {
      const shown = await get(f, l.path, l.browser);
      expect(shown.status).toBe(200);
      const page = await shown.text();
      expect(page).toContain('value="open"');
      expect(page).toContain(`action="${l.path}"`);
    }
    expect((await rows("sign_in_links")).map((r) => r["used_at"])).toEqual([null]);

    const opened = await post(f, l.path, { decision: "open" }, { cookie: l.browser });
    expect(opened.status).toBe(303);
    expect(opened.headers.get("location")).toBe("/oauth/grants");
    const set = opened.headers.get("set-cookie") ?? "";
    expect(set).toMatch(SESSION);
    expect((await rows("sign_in_links"))[0]?.["used_at"]).toBeTypeOf("number");
    const sessions = await rows("grants_sessions");
    expect(sessions.map((s) => [s["subject_id"], s["owner_verified"]])).toEqual([[subjectId, 0]]);
    // Only the keyed hash is stored, never the id the cookie carries.
    const id = SESSION.exec(set)?.[1] ?? "";
    expect(JSON.stringify(sessions)).not.toContain(id);
    const started = (await rows("audit_log")).filter((e) => e["event"] === "grants_session_started");
    expect(started.map((e) => [e["subject_id"], e["grant_id"], e["client_id"]])).toEqual([[subjectId, null, null]]);

    const list = await get(f, "/oauth/grants", set.split(";")[0]);
    expect(list.status).toBe(200);
    const page = await list.text();
    expect(page).toContain("Fixture Client");
    expect(page).toContain(`value="${grantId}"`);
    expect(page).not.toContain("See your connections");
  });

  it("then opening it again after Open says it was used and offers the Grants form with the email kept", async () => {
    const { f } = setup();
    const l = await askForLink(f);
    expect((await post(f, l.path, { decision: "open" }, { cookie: l.browser })).status).toBe(303);
    const again = await get(f, l.path, l.browser);
    expect(again.status).toBe(410);
    const page = await again.text();
    expect(page).toContain("already used");
    expect(page).toContain('action="/oauth/grants"');
    expect(page).toContain(`value="${VISITOR_EMAIL}"`);
    expect(page).toContain('data-action="grants"');
  });
});

describe("security: given a Grants link", () => {
  it("when another browser opens it or posts Open, then it learns nothing, nothing is consumed and no session starts", async () => {
    const { f } = setup();
    const l = await askForLink(f);
    const other = `${BROWSER_COOKIE}=${random()}`;
    for (const cookie of [other, undefined]) {
      const shown = await get(f, l.path, cookie);
      expect(shown.status).toBe(403);
      expect(await shown.text()).not.toContain(VISITOR_EMAIL);
      const opened = await post(f, l.path, { decision: "open" }, cookie === undefined ? {} : { cookie });
      expect(opened.status).toBe(403);
      expect(opened.headers.get("set-cookie")).toBeNull();
    }
    expect((await rows("sign_in_links")).map((r) => r["used_at"])).toEqual([null]);
    expect(await rows("grants_sessions")).toEqual([]);
  });

  it("when a Grants link is posted Approve, or a Sign-in link is posted Open, then neither is consumed and nothing starts", async () => {
    const { f } = setup();
    const l = await askForLink(f);
    for (const decision of ["approve", "deny", "open&decision=open"]) {
      const r = await f.send(new Request(at(f, l.path), { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie: l.browser }, body: `decision=${decision}` }));
      expect(r.status).toBe(404);
    }
    const p = await pagesFor(f.env);
    if (p === null) throw new Error("pages unconfigured");
    const token = random();
    const browser = random();
    const stored = await insertSignInLinkRequest(db, { tokenHash: await keyedHash(p.key, token), email: VISITOR_EMAIL, createdAt: realNow() }, { authQuery: "client_id=x", browserHash: await keyedHash(p.key, browser) });
    expect(stored.ok).toBe(true);
    expect((await post(f, `/oauth/link/${token}`, { decision: "open" }, { cookie: `${BROWSER_COOKIE}=${browser}` })).status).toBe(404);
    expect((await rows("sign_in_links")).map((r) => r["used_at"])).toEqual([null, null]);
    expect(await rows("grants_sessions")).toEqual([]);
  });

  it("when Open comes from another site, then it is refused before the link is read", async () => {
    const { f } = setup();
    const l = await askForLink(f);
    const r = await post(f, l.path, { decision: "open" }, { cookie: l.browser, origin: "https://evil.example.test" });
    expect(r.status).toBe(403);
    expect(await rows("grants_sessions")).toEqual([]);
  });
});

describe("security: given a Grants session cookie the server didn't issue, or one past its life", () => {
  it("then the page is the email form and lists nothing", async () => {
    const { f } = setup();
    const { subjectId } = await grantFor(f);
    const stale = await sessionAt(f, subjectId, realNow() - LIFETIMES.sign_in_link);
    for (const cookie of [`${GRANTS_COOKIE}=${random()}`, `${GRANTS_COOKIE}=not-a-session`, stale, `${stale}; ${GRANTS_COOKIE}=${random()}`]) {
      const r = await get(f, "/oauth/grants", cookie);
      expect(r.status).toBe(200);
      const page = await r.text();
      expect(page).toContain("See your connections");
      expect(page).not.toContain("Fixture Client");
    }
  });
});

describe("given a Grants session, when the person signs out", () => {
  it("then a same-origin POST deletes the session and clears the cookie; GET is 405 and another site is refused", async () => {
    const { f } = setup();
    const cookie = await signInToGrants(f);
    expect((await get(f, "/oauth/grants/sign-out", cookie)).status).toBe(405);
    expect((await post(f, "/oauth/grants/sign-out", {}, { cookie, origin: "https://evil.example.test" })).status).toBe(403);
    expect(await rows("grants_sessions")).toHaveLength(1);
    const out = await post(f, "/oauth/grants/sign-out", {}, { cookie });
    expect(out.status).toBe(303);
    expect(out.headers.get("location")).toBe("/oauth/grants");
    expect(out.headers.get("set-cookie")).toBe(`${GRANTS_COOKIE}=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/`);
    expect(await rows("grants_sessions")).toEqual([]);
    expect(await (await get(f, "/oauth/grants", cookie)).text()).toContain("See your connections");
  });
});

describe("given a library record read past its Grant's expiry (D-255)", () => {
  it("then the page shows the Grant as expired and writes its `expired` end entry once", async () => {
    const later = realNow() + LIFETIMES.grant_visitor + 1;
    const { f } = setup({ now: () => later });
    const { grantId, subjectId } = await grantFor(f);
    const cookie = await sessionAt(f, subjectId, later);
    for (let i = 0; i < 2; i++) {
      const r = await get(f, "/oauth/grants", cookie);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain("Expired");
    }
    const ends = (await rows("audit_log")).filter((e) => e["grant_id"] === grantId && e["event"] !== "granted");
    expect(ends.map((e) => e["event"])).toEqual(["expired"]);
  });

  it("then a Grant that already has an end entry gains no `expired` entry", async () => {
    const later = realNow() + LIFETIMES.grant_visitor + 1;
    const { f } = setup({ now: () => later });
    const { grantId, subjectId } = await grantFor(f);
    expect(await writeEnd(fermataLog("staging"), db, grantId, "subject_revoked")).toBe(true);
    const r = await get(f, "/oauth/grants", await sessionAt(f, subjectId, later));
    expect(r.status).toBe(200);
    const ends = (await rows("audit_log")).filter((e) => e["grant_id"] === grantId && e["event"] !== "granted");
    expect(ends.map((e) => e["event"])).toEqual(["revoked"]);
  });
});

describe("security: given two people's Grants", () => {
  it("then a session lists only its own Subject's", async () => {
    const { f } = setup();
    const mine = await grantFor(f);
    const other = fermataFor({ grants: grantsPage({ verify: async () => true, now: realNow, random }), signIn: testSignIn("someone@example.test") });
    const theirs = await grantFor(other);
    expect(theirs.subjectId).not.toBe(mine.subjectId);
    const page = await (await get(f, "/oauth/grants", await sessionAt(f, theirs.subjectId, realNow()))).text();
    expect((page.match(/<article/g) ?? []).length).toBe(1);
    expect(page).toContain(`value="${theirs.grantId}"`);
    expect(page).not.toContain(mine.grantId);
  });

  it("then another Subject's newer entries, a full history's worth, never push this Subject's Grant off its page", async () => {
    const { f } = setup();
    const mine = await grantFor(f);
    // 500 granted entries for another Subject, newer than the Visitor's (straight SQL: the Audit log's triggers still apply).
    await db
      .prepare(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500) INSERT INTO audit_log (at, event, subject_id, grant_id, client_id, client_name, scopes) SELECT unixepoch(), 'granted', ?1, 'other-grant-' || i, 'other-client', 'Other Client', 'echo:read' FROM n",
      )
      .bind("FixtureOtherSubject".padEnd(43, "_"))
      .run();
    const page = await (await get(f, "/oauth/grants", await sessionAt(f, mine.subjectId, realNow()))).text();
    expect(page).toContain(`value="${mine.grantId}"`);
    expect(page).not.toContain("Other Client");
  });
});

describe("security: given Open, the session id is always the server's own (fixed ids)", () => {
  it("when the browser already carries a planted Grants cookie, then Open sets a fresh id and the planted one lists nothing; two Opens give two ids", async () => {
    const { f } = setup();
    await grantFor(f);
    const planted = random();
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const l = await askForLink(f);
      const opened = await post(f, l.path, { decision: "open" }, { cookie: `${l.browser}; ${GRANTS_COOKIE}=${planted}` });
      expect(opened.status).toBe(303);
      ids.push(SESSION.exec(opened.headers.get("set-cookie") ?? "")?.[1] ?? "");
    }
    expect(ids[0]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(ids[1]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Set([planted, ...ids]).size).toBe(3);
    const page = await (await get(f, "/oauth/grants", `${GRANTS_COOKIE}=${planted}`)).text();
    expect(page).toContain("See your connections");
    expect(page).not.toContain("Fixture Client");
  });
});

describe("given Open, when grants_session_started can't be written", () => {
  it("then the session is deleted again, no cookie is set and the page says it is unavailable", async () => {
    const auditRefused = {
      prepare: (q: string) => (/INSERT INTO audit_log/.test(q) ? db.prepare("SELECT RAISE(ABORT, 'audit refused for the test')") : db.prepare(q)),
      batch: (b: Parameters<typeof db.batch>[0]) => db.batch(b),
    };
    const { f } = setup({ over: { DB: auditRefused } });
    const l = await askForLink(f);
    const opened = await post(f, l.path, { decision: "open" }, { cookie: l.browser });
    expect(opened.status).toBe(503);
    expect(opened.headers.get("set-cookie")).toBeNull();
    expect(await rows("grants_sessions")).toEqual([]);
    expect((await rows("audit_log")).filter((e) => e["event"] === "grants_session_started")).toEqual([]);
  });
});

// FER-0005 PR 3b (acceptance 2 and 3, security 1 and 2; D-255): revoke.
/** A Grant for VISITOR_EMAIL with its tokens, and a live session for its Subject. */
async function signedInWithGrant(f: F) {
  const clientId = await registered(f);
  const { tokens } = await f.client.signInAndRedeem(clientId);
  const g = (await rows("audit_log")).filter((e) => e["event"] === "granted").at(-1);
  const grantId = String(g?.["grant_id"]);
  const subjectId = String(g?.["subject_id"]);
  return { clientId, tokens, grantId, subjectId, cookie: await sessionAt(f, subjectId, realNow()) };
}

const revoke = (f: F, body: string, o: { cookie?: string; origin?: string; site?: string | null } = {}) =>
  f.send(
    new Request(at(f, "/oauth/grants/revoke"), {
      method: "POST",
      redirect: "manual",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...(o.origin === undefined ? { origin: f.origin } : o.origin === "" ? {} : { origin: o.origin }),
        ...(o.site === undefined || o.site === null ? {} : { "sec-fetch-site": o.site }),
        ...(o.cookie === undefined ? {} : { cookie: o.cookie }),
      },
      body,
    }),
  );
const ends = async (grantId: string) => (await rows("audit_log")).filter((e) => e["grant_id"] === grantId && e["event"] !== "granted").map((e) => e["event"]);
const libraryHas = async (f: F, subjectId: string, grantId: string) => (await f.kv.list({ prefix: `grant:${subjectId}:${grantId}` })).keys.length > 0;

describe("given a live session and one of its active Grants, when the person revokes it (acceptance 2 and 3)", () => {
  it("then `revoked` is written, the library drops the Grant, its access token fails at the TokenAuthority, and the page names the client", async () => {
    const { f } = setup();
    const s = await signedInWithGrant(f);
    expect((await f.authority().validateToken(s.tokens.access_token)).ok).toBe(true);
    const r = await revoke(f, `grant=${s.grantId}&confirm=yes`, { cookie: s.cookie });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe(`/oauth/grants?revoked=${s.grantId}`);
    expect(await ends(s.grantId)).toEqual(["revoked"]);
    expect(await libraryHas(f, s.subjectId, s.grantId)).toBe(false);
    expect(await f.authority().validateToken(s.tokens.access_token)).toEqual({ ok: false });
    const page = await (await get(f, `/oauth/grants?revoked=${s.grantId}`, s.cookie)).text();
    expect(page).toContain("Revoked Fixture Client.");
    expect(page).toContain('role="status" tabindex="-1" autofocus');
  });

  it("then revoking it again changes nothing and says nothing was revoked", async () => {
    const { f } = setup();
    const s = await signedInWithGrant(f);
    expect((await revoke(f, `grant=${s.grantId}&confirm=yes`, { cookie: s.cookie })).status).toBe(303);
    const again = await revoke(f, `grant=${s.grantId}&confirm=yes`, { cookie: s.cookie });
    expect(again.headers.get("location")).toBe("/oauth/grants?result=nothing");
    expect(await ends(s.grantId)).toEqual(["revoked"]);
  });
});

describe("given the end entry can't be written (D-255: the entry comes first)", () => {
  it("then nothing is revoked: the library keeps the Grant, its token still works, and the page asks to try again", async () => {
    const { f } = setup();
    const s = await signedInWithGrant(f);
    const refusing = { prepare: (q: string) => (/INSERT INTO audit_log/.test(q) ? db.prepare("SELECT RAISE(ABORT, 'audit refused for the test')") : db.prepare(q)), batch: (b: Parameters<typeof db.batch>[0]) => db.batch(b) };
    const broken = fermataFor({ grants: grantsPage({ verify: async () => true, now: realNow, random }), over: { DB: refusing } });
    const r = await revoke(broken, `grant=${s.grantId}&confirm=yes`, { cookie: s.cookie });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/oauth/grants?result=failed");
    expect(await ends(s.grantId)).toEqual([]);
    expect(await libraryHas(f, s.subjectId, s.grantId)).toBe(true);
    expect((await f.authority().validateToken(s.tokens.access_token)).ok).toBe(true);
    expect(await (await get(f, "/oauth/grants?result=failed", s.cookie)).text()).toContain("revoke that. Try again.");
  });
});

describe("given the end entry is written but the library can't drop the Grant", () => {
  it("then the answer is still revoked, the line is logged, and the TokenAuthority refuses its token while the library holds it", async () => {
    const { f } = setup();
    const s = await signedInWithGrant(f);
    const kv = f.env["OAUTH_KV"] as KvLike;
    const failingDelete: KvLike = { get: (k, o) => kv.get(k, o), put: (k, v, o) => kv.put(k, v, o), list: (o) => kv.list(o), delete: async () => Promise.reject(new Error("KV unavailable")) };
    const broken = fermataFor({ grants: grantsPage({ verify: async () => true, now: realNow, random }), over: { OAUTH_KV: failingDelete } });
    const { result: r, lines } = await captured(() => revoke(broken, `grant=${s.grantId}&confirm=yes`, { cookie: s.cookie }));
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe(`/oauth/grants?revoked=${s.grantId}`);
    expect(await ends(s.grantId)).toEqual(["revoked"]);
    expect(lines.join("\n")).toContain("grants_revoke_library_failed");
    expect(await libraryHas(f, s.subjectId, s.grantId)).toBe(true);
    expect(await f.authority().validateToken(s.tokens.access_token)).toEqual({ ok: false });
  });
});

describe("security: given a session past its life, when it posts a revoke", () => {
  it("then it goes back to the form and nothing is revoked", async () => {
    const { f } = setup();
    const s = await signedInWithGrant(f);
    const stale = await sessionAt(f, s.subjectId, realNow() - LIFETIMES.sign_in_link);
    const r = await revoke(f, `grant=${s.grantId}&confirm=yes`, { cookie: stale });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/oauth/grants");
    expect(await ends(s.grantId)).toEqual([]);
    expect((await f.authority().validateToken(s.tokens.access_token)).ok).toBe(true);
  });
});

describe("security: given a revoke that isn't this Subject's own active Grant (security 1)", () => {
  it("then an unknown id, another Subject's Grant, an already-ended Grant and a form without its confirmation all answer the same and revoke nothing", async () => {
    const { f } = setup();
    const mine = await signedInWithGrant(f);
    const other = fermataFor({ grants: grantsPage({ verify: async () => true, now: realNow, random }), signIn: testSignIn("someone@example.test") });
    const theirs = await signedInWithGrant(other);
    const ended = await signedInWithGrant(f);
    expect(await writeEnd(fermataLog("staging"), db, ended.grantId, "expired")).toBe(true);
    const unknown = `${mine.grantId.startsWith("A") ? "B" : "A"}${mine.grantId.slice(1)}`;
    for (const body of [`grant=${unknown}&confirm=yes`, `grant=${theirs.grantId}&confirm=yes`, `grant=${ended.grantId}&confirm=yes`, `grant=${mine.grantId}`, `grant=${mine.grantId}&confirm=yes&extra=1`, `grant=${mine.grantId}&confirm=yes&x=${"a".repeat(1100)}`]) {
      const r = await revoke(f, body, { cookie: mine.cookie });
      expect(r.status, body.slice(0, 60)).toBe(303);
      expect(r.headers.get("location"), body.slice(0, 60)).toBe("/oauth/grants?result=nothing");
    }
    expect(await ends(mine.grantId)).toEqual([]);
    expect(await ends(theirs.grantId)).toEqual([]);
    expect(await ends(ended.grantId)).toEqual(["expired"]);
    expect((await other.authority().validateToken(theirs.tokens.access_token)).ok).toBe(true);
    expect((await f.authority().validateToken(mine.tokens.access_token)).ok).toBe(true);
  });

  it("then a page link naming another Subject's revoked Grant, or a made-up id, names no client", async () => {
    const { f } = setup();
    const mine = await signedInWithGrant(f);
    const other = fermataFor({ grants: grantsPage({ verify: async () => true, now: realNow, random }), signIn: testSignIn("someone@example.test") });
    const theirs = await signedInWithGrant(other);
    expect((await revoke(other, `grant=${theirs.grantId}&confirm=yes`, { cookie: theirs.cookie })).status).toBe(303);
    for (const q of [`revoked=${theirs.grantId}`, "revoked=made-up", `revoked=${mine.grantId}`, "revoked=%3Cb%3E"]) {
      const page = await (await get(f, `/oauth/grants?${q}`, mine.cookie)).text();
      expect(page, q).not.toContain('role="status" tabindex="-1"');
      expect(page, q).not.toContain("Revoked ");
    }
  });
});

describe("security: given a request to revoke that isn't a same-origin POST with a session (security 2)", () => {
  it("then GET is 405, another site, Origin null and no Fetch Metadata are 403, no session goes back to the form, and nothing is revoked", async () => {
    const { f } = setup();
    const s = await signedInWithGrant(f);
    const body = `grant=${s.grantId}&confirm=yes`;
    const g = await get(f, `/oauth/grants/revoke?${body}`, s.cookie);
    expect(g.status).toBe(405);
    expect(g.headers.get("allow")).toBe("POST");
    for (const o of [{ origin: "https://evil.example.test" }, { origin: "null" }, { origin: "" }, { origin: "", site: "cross-site" }]) {
      expect((await revoke(f, body, { cookie: s.cookie, ...o })).status, JSON.stringify(o)).toBe(403);
    }
    const none = await revoke(f, body);
    expect(none.status).toBe(303);
    expect(none.headers.get("location")).toBe("/oauth/grants");
    const forged = await revoke(f, body, { cookie: `${GRANTS_COOKIE}=${random()}` });
    expect(forged.headers.get("location")).toBe("/oauth/grants");
    expect(await ends(s.grantId)).toEqual([]);
    expect((await f.authority().validateToken(s.tokens.access_token)).ok).toBe(true);
  });
});
