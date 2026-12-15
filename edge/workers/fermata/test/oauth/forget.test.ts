// FER-0010 PR 3: Forget me (acceptance "Forget me", security lines for the
// Owner, old tokens, cross-site and session binding, leakage; D-364, D-39)
// in the Workers runtime against real local D1 and KV. A press ends every
// Grant first (what makes the TokenAuthority refuse), then deletes the
// Subject's rows in one batch with a `forgotten` entry, then removes the
// library's records.
import { describe, expect, it } from "vitest";
import { makeAuditEntry } from "../../src/domain/audit/audit.ts";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { grantsPage } from "../../src/shell/grants_view/page.ts";
import { writeEnd } from "../../src/shell/oauth/ends.ts";
import { fermataLog } from "../../src/shell/oauth/log.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { auditStatement, forgetSubject, insertGrantsSession, recordSubject, retireRefreshToken } from "../../src/shell/storage/index.ts";
import { TEST_TURNSTILE_TOKEN, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest, tokenHash } from "../storage/fixtures.ts";
import { type KvLike, VISITOR_EMAIL, db, fermataFor, registered, rows } from "./harness.ts";

freshStorePerTest();

const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;
const FORGET = "/oauth/grants/forget";

const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const realNow = () => Math.floor(Date.now() / 1000);
const deps = () => ({ verify: async (v: { token: string }) => v.token === TEST_TURNSTILE_TOKEN, now: realNow, random });

type F = ReturnType<typeof fermataFor>;

const setup = (over: Record<string, unknown> = {}, email?: string): F => fermataFor({ grants: grantsPage(deps()), over: { SIGN_IN_IP_LIMIT: { limit: async () => ({ success: true }) }, ...over }, ...(email === undefined ? {} : { email }) });

const get = (f: F, path: string, cookie?: string) => f.send(new Request(`${f.origin}${path}`, { redirect: "manual", headers: cookie === undefined ? {} : { cookie } }));

const forget = (f: F, body: string, o: { cookie?: string; origin?: string; site?: string } = {}) =>
  f.send(
    new Request(`${f.origin}${FORGET}`, {
      method: "POST",
      redirect: "manual",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...(o.origin === undefined ? { origin: f.origin } : o.origin === "" ? {} : { origin: o.origin }),
        ...(o.site === undefined ? {} : { "sec-fetch-site": o.site }),
        ...(o.cookie === undefined ? {} : { cookie: o.cookie }),
      },
      body,
    }),
  );

/** A session row made directly (as if Open ran at `createdAt`): answers its cookie. */
async function sessionAt(f: F, subjectId: string, createdAt: number): Promise<string> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  const id = random();
  const made = await insertGrantsSession(db, { sessionHash: await keyedHash(p.key, grantsSessionHashInput(id)), subjectId, createdAt });
  if (!made.ok) throw new Error(made.error.code);
  return `${GRANTS_COOKIE}=${id}`;
}

/** Asks for and opens a Grants link for VISITOR_EMAIL in one browser: a real Sign-in link row with the address, and a session's cookie. */
async function signedInByLink(f: F): Promise<string> {
  const asked = await f.send(
    new Request(`${f.origin}/oauth/grants`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, "cf-connecting-ip": "192.0.2.44" },
      body: new URLSearchParams({ email: VISITOR_EMAIL, "cf-turnstile-response": TEST_TURNSTILE_TOKEN }).toString(),
    }),
  );
  const path = f.mail.sent.at(-1)?.text.match(new RegExp(`${f.origin}(/oauth/link/[A-Za-z0-9_-]{43})`))?.[1] ?? "";
  const browser = asked.headers.get("set-cookie")?.split(";")[0] ?? "";
  const opened = await f.send(
    new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie: browser }, body: "decision=open" }),
  );
  expect(opened.status).toBe(303);
  return opened.headers.get("set-cookie")?.split(";")[0] ?? "";
}

/** A Grant for the Fermata's sign-in address with its tokens. */
async function grantWithTokens(f: F, clientId: string) {
  const { tokens } = await f.client.signInAndRedeem(clientId);
  const g = (await rows("audit_log")).filter((e) => e["event"] === "granted").at(-1);
  return { tokens, grantId: String(g?.["grant_id"]), subjectId: String(g?.["subject_id"]) };
}

/** Two Grants, a link-made session and a second session, all for VISITOR_EMAIL's Subject. */
async function visitor(f: F) {
  const clientId = await registered(f);
  const a = await grantWithTokens(f, clientId);
  const b = await grantWithTokens(f, clientId);
  const cookie = await signedInByLink(f);
  await sessionAt(f, a.subjectId, realNow());
  return { a, b, cookie, subjectId: a.subjectId };
}

const ends = async (grantId: string) => (await rows("audit_log")).filter((e) => e["grant_id"] === grantId && e["event"] !== "granted").map((e) => e["event"]);
const libraryHas = async (f: F, subjectId: string, grantId: string) => (await f.kv.list({ prefix: `grant:${subjectId}:${grantId}` })).keys.length > 0;
const forgottenEntries = async () => (await rows("audit_log")).filter((e) => e["event"] === "forgotten");

/** Every row of every table of Fermata's D1, as text. */
async function everyRow(): Promise<string> {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'").all<{ name: string }>();
  const all: unknown[] = [];
  for (const t of results) all.push(t.name, (await db.prepare(`SELECT * FROM "${t.name}"`).all()).results);
  return JSON.stringify(all);
}

describe("given a signed-in Visitor, when they press Forget me (acceptance: Forget me)", () => {
  it("then each Grant gets `revoked` first, every token is refused, the library drops them, a `forgotten` entry is written, and the done page clears the cookie", async () => {
    const f = setup();
    const s = await visitor(f);
    expect((await f.authority().validateToken(s.a.tokens.access_token)).ok).toBe(true);
    const r = await forget(f, "confirm=yes", { cookie: s.cookie });
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toBe(`${GRANTS_COOKIE}=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/`);
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(await r.text()).toContain("You&#39;re forgotten");
    for (const g of [s.a, s.b]) {
      expect(await ends(g.grantId)).toEqual(["revoked"]);
      expect(await f.authority().validateToken(g.tokens.access_token)).toEqual({ ok: false });
      expect(await libraryHas(f, s.subjectId, g.grantId)).toBe(false);
    }
    expect(await forgottenEntries()).toEqual([expect.objectContaining({ subject_id: s.subjectId, grant_id: null, client_id: null, scopes: null })]);
  });

  it("then no table holds the email, the Subject's rows are gone, and its Audit entries stay under the SubjectId alone", async () => {
    const f = setup();
    const s = await visitor(f);
    for (const g of [s.a, s.b]) expect((await retireRefreshToken(db, g.grantId, tokenHash(g === s.a ? 1 : 2))).ok).toBe(true);
    expect(await everyRow()).toContain(VISITOR_EMAIL);
    expect((await forget(f, "confirm=yes", { cookie: s.cookie })).status).toBe(200);
    expect(await everyRow()).not.toContain(VISITOR_EMAIL);
    for (const t of ["subjects", "last_used", "sign_in_links", "sign_in_link_requests", "grants_link_requests", "grants_sessions", "retired_refresh_tokens"] as const) expect(await rows(t), t).toEqual([]);
    const audit = await rows("audit_log");
    expect(audit.length).toBeGreaterThan(0);
    expect(audit.every((e) => e["subject_id"] === s.subjectId)).toBe(true);
  });

  it("then the old session is gone: the page is the email form again, and pressing again changes nothing", async () => {
    const f = setup();
    const s = await visitor(f);
    expect((await forget(f, "confirm=yes", { cookie: s.cookie })).status).toBe(200);
    expect(await (await get(f, "/oauth/grants", s.cookie)).text()).toContain("See your connections");
    const again = await forget(f, "confirm=yes", { cookie: s.cookie });
    expect(again.status).toBe(303);
    expect(again.headers.get("location")).toBe("/oauth/grants");
    expect(await forgottenEntries()).toHaveLength(1);
  });

  it("then signing in again later makes a new subjects row under the same SubjectId", async () => {
    const f = setup();
    const s = await visitor(f);
    expect((await forget(f, "confirm=yes", { cookie: s.cookie })).status).toBe(200);
    const again = await grantWithTokens(f, await registered(f));
    expect(again.subjectId).toBe(s.subjectId);
    expect(await rows("subjects")).toEqual([expect.objectContaining({ subject_id: s.subjectId, email: VISITOR_EMAIL })]);
  });

  it("security: then its log lines name no email and no SubjectId", async () => {
    const f = setup();
    const s = await visitor(f);
    const { result, lines } = await captured(() => forget(f, "confirm=yes", { cookie: s.cookie }));
    expect(result.status).toBe(200);
    const text = lines.join("\n");
    expect(text).toContain("grants_forgotten");
    expect(text).not.toContain(VISITOR_EMAIL);
    expect(text).not.toContain(s.subjectId);
  });
});

describe("given a Visitor's Grants page, when it is opened", () => {
  it("then it has the Forget me form; the Owner's has the words that the site owner isn't erased this way", async () => {
    const f = setup();
    const s = await visitor(f);
    expect(await (await get(f, "/oauth/grants", s.cookie)).text()).toContain(`action="${FORGET}"`);
    expect((await recordSubject(db, { subjectId: OWNER, email: OWNER_EMAIL })).ok).toBe(true);
    const ownerPage = await (await get(f, "/oauth/grants", await sessionAt(f, OWNER, realNow()))).text();
    expect(ownerPage).toContain("Forget me doesn&#39;t erase the site owner.");
    expect(ownerPage).not.toContain(`action="${FORGET}"`);
  });
});

describe("security: given the Owner presses Forget me (forget_allowed)", () => {
  it("then nothing is revoked or deleted and the page says the site owner isn't erased this way", async () => {
    const f = setup({}, OWNER_EMAIL);
    expect((await recordSubject(db, { subjectId: OWNER, email: OWNER_EMAIL })).ok).toBe(true);
    const cookie = await sessionAt(f, OWNER, realNow());
    const before = await everyRow();
    const r = await forget(f, "confirm=yes", { cookie });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/oauth/grants?forget=owner");
    expect(await everyRow()).toBe(before);
    expect(await (await get(f, "/oauth/grants?forget=owner", cookie)).text()).toContain("autofocus>Nothing was deleted. Forget me doesn&#39;t erase the site owner.</p>");
  });
});

describe("security: given a Forget me request that isn't a confirmed same-origin POST with a live session", () => {
  it("then GET is 405, another site is 403, no session or a dead or forged one goes back to the form, a missing confirmation says nothing was deleted, and nothing changes", async () => {
    const f = setup();
    const s = await visitor(f);
    const before = await everyRow();
    const g = await get(f, FORGET, s.cookie);
    expect(g.status).toBe(405);
    expect(g.headers.get("allow")).toBe("POST");
    for (const o of [{ origin: "https://evil.example.test" }, { origin: "null" }, { origin: "" }, { origin: "", site: "cross-site" }]) {
      expect((await forget(f, "confirm=yes", { cookie: s.cookie, ...o })).status, JSON.stringify(o)).toBe(403);
    }
    const stale = await sessionAt(f, s.subjectId, realNow() - 100_000);
    for (const cookie of [undefined, stale, `${GRANTS_COOKIE}=${random()}`]) {
      const r = await forget(f, "confirm=yes", cookie === undefined ? {} : { cookie });
      expect(r.status).toBe(303);
      expect(r.headers.get("location")).toBe("/oauth/grants");
    }
    for (const body of ["", "confirm=no", `confirm=yes&subject=${s.subjectId}`]) {
      const r = await forget(f, body, { cookie: s.cookie });
      expect(r.headers.get("location"), body).toBe("/oauth/grants?forget=unconfirmed");
    }
    // The stale session row is the only difference: it was made inside this test.
    await db.prepare("DELETE FROM grants_sessions WHERE created_at < ?1").bind(realNow() - 50_000).run();
    expect(await everyRow()).toBe(before);
    expect((await f.authority().validateToken(s.a.tokens.access_token)).ok).toBe(true);
  });
});

describe("given an end entry can't be written (D-255: the entries come first)", () => {
  it("then the answer is 503, nothing is deleted, and pressing again once D1 works finishes", async () => {
    const f = setup();
    const s = await visitor(f);
    const refusing = { prepare: (q: string) => (/INSERT INTO audit_log/.test(q) ? db.prepare("SELECT RAISE(ABORT, 'audit refused for the test')") : db.prepare(q)), batch: (b: Parameters<typeof db.batch>[0]) => db.batch(b) };
    const broken = setup({ DB: refusing });
    const r = await forget(broken, "confirm=yes", { cookie: s.cookie });
    expect(r.status).toBe(503);
    expect(await rows("subjects")).toHaveLength(1);
    expect(await libraryHas(f, s.subjectId, s.a.grantId)).toBe(true);
    expect(await forgottenEntries()).toEqual([]);
    expect((await forget(f, "confirm=yes", { cookie: s.cookie })).status).toBe(200);
    expect(await rows("subjects")).toEqual([]);
    expect(await ends(s.a.grantId)).toEqual(["revoked"]);
  });
});

describe("given the batch is written but the library can't drop a Grant", () => {
  it("then the answer is still done, the line is logged once, and the TokenAuthority refuses the Grant's token while the library holds it", async () => {
    const f = setup();
    const s = await visitor(f);
    const kv = f.env["OAUTH_KV"] as KvLike;
    const failingDelete: KvLike = { get: (k, o) => kv.get(k, o), put: (k, v, o) => kv.put(k, v, o), list: (o) => kv.list(o), delete: async () => Promise.reject(new Error("KV unavailable")) };
    const broken = setup({ OAUTH_KV: failingDelete });
    const { result: r, lines } = await captured(() => forget(broken, "confirm=yes", { cookie: s.cookie }));
    expect(r.status).toBe(200);
    expect(lines.filter((l) => l.includes("forget_revoke_failed"))).toHaveLength(1);
    expect(await libraryHas(f, s.subjectId, s.a.grantId)).toBe(true);
    expect(await f.authority().validateToken(s.a.tokens.access_token)).toEqual({ ok: false });
    expect(await rows("subjects")).toEqual([]);
  });
});

describe("given Lockdown is on (Forget me is seeing and revoking: the gate doesn't cover it)", () => {
  it("then a press still revokes and deletes", async () => {
    const f = setup();
    const s = await visitor(f);
    await db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'web')").run();
    expect((await forget(f, "confirm=yes", { cookie: s.cookie })).status).toBe(200);
    expect(await ends(s.a.grantId)).toEqual(["revoked"]);
    expect(await rows("subjects")).toEqual([]);
  });
});

describe("security: given a sign-in racing the press (a Grant made after the end entries)", () => {
  it("then the batch leaves that Grant whole, with its last-used row and retired tokens, and deletes only the address", async () => {
    const f = setup();
    const clientId = await registered(f);
    const ended = await grantWithTokens(f, clientId);
    const racing = await grantWithTokens(f, clientId);
    for (const [g, n] of [[ended, 1], [racing, 2]] as const) expect((await retireRefreshToken(db, g.grantId, tokenHash(n))).ok).toBe(true);
    expect(await writeEnd(fermataLog("staging"), db, ended.grantId, "subject_revoked")).toBe(true);
    const entry = makeAuditEntry({ event: "forgotten", subjectId: ended.subjectId });
    const statement = entry.ok ? auditStatement(db, entry.value) : null;
    if (statement === null) throw new Error("no forgotten statement");
    expect((await forgetSubject(db, ended.subjectId, statement)).ok).toBe(true);
    expect((await rows("last_used")).map((r) => r["grant_id"])).toEqual([racing.grantId]);
    expect((await rows("retired_refresh_tokens")).map((r) => r["grant_id"])).toEqual([racing.grantId]);
    expect(await rows("subjects")).toEqual([]);
    expect((await f.authority().validateToken(racing.tokens.access_token)).ok).toBe(true);
  });
});
