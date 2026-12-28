// FER-0013 PRs 2a and 2b (D-426): the Owner's browser session, on real local D1. The
// code that passes the Owner step also starts it, under its own cookie. It
// ends by itself (12 hours, or an hour unused), at sign-out and at any
// Lockdown, and is never a Grant. A code that loses to a sign-out starts
// nothing and isn't spent. A verified Grants session without one can start it
// later, with a fresh code. With the switch off, nothing here happens.
import { describe, expect, it, vi } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { OWNER_COOKIE, ownerSessionHashInput } from "../../src/domain/grants_view/owner_session.ts";
import { resolveOwnerSession } from "../../src/shell/grants_view/owner_session.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { startup } from "../../src/shell/startup.ts";
import { type D1Database, insertGrantsSession } from "../../src/shell/storage/index.ts";
import { identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest, subjectId } from "../storage/fixtures.ts";
import { db, fermataFor, holdClockPerTest, rows } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
const FIXTURE_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OWNER = identityOf("staging").ownerSubjectId;
const H = 3600;

type F = ReturnType<typeof fermataFor>;
const fermata = (over: Record<string, unknown> = {}): F => fermataFor({ over: { OWNER_TOTP_SECRET: FIXTURE_SECRET, ...over } });

const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const now = () => Math.floor(Date.now() / 1000);

async function codeFor(offset = 0): Promise<string> {
  const bytes = decodeOwnerTotpSecret(FIXTURE_SECRET);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000) + offset);
}

async function hashOf(f: F, input: string): Promise<string> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  return keyedHash(p.key, input);
}

/** A Grants session for `subject`: its cookie and its row's hash. */
async function grantsSession(f: F, subject = OWNER): Promise<{ cookie: string; hash: string }> {
  const id = random();
  const hash = await hashOf(f, grantsSessionHashInput(id));
  const made = await insertGrantsSession(db, { sessionHash: hash, subjectId: subject, createdAt: now() });
  if (!made.ok) throw new Error(made.error.code);
  return { cookie: `${GRANTS_COOKIE}=${id}`, hash };
}

/** An Owner session row written as storage holds it, begun and last used so many seconds ago. */
async function ownerSession(f: F, o: { readonly begun?: number; readonly seen?: number; readonly mark?: number; readonly subject?: string } = {}): Promise<{ id: string; cookie: string; hash: string }> {
  const id = random();
  const hash = await hashOf(f, ownerSessionHashInput(id));
  const begun = now() - (o.begun ?? 0);
  await db.prepare("INSERT INTO owner_sessions (session_hash, subject_id, created_at, lockdown_mark, last_seen) VALUES (?1, ?2, ?3, ?4, ?3)").bind(hash, o.subject ?? OWNER, begun, o.mark ?? 0).run();
  const seen = now() - (o.seen ?? 0);
  if (seen > begun) await db.prepare("UPDATE owner_sessions SET last_seen = ?2 WHERE session_hash = ?1").bind(hash, seen).run();
  return { id, cookie: `${OWNER_COOKIE}=${id}`, hash };
}

const get = (f: F, cookie: string) => f.send(new Request(`${f.origin}/oauth/grants`, { redirect: "manual", headers: { cookie } }));
const post = (f: F, path: string, cookie: string, body: Record<string, string> = {}, origin = f.origin) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin }, body: new URLSearchParams(body).toString() }));
const step = (f: F, cookie: string, code: string) => post(f, "/oauth/grants/owner", cookie, { code });

const cookiesOf = (r: Response) => r.headers.getSetCookie();
const cookieNamed = (r: Response, name: string) => cookiesOf(r).find((c) => c.startsWith(`${name}=`));
const sent = (r: Response) => cookiesOf(r).map((c) => c.split(";")[0]).join("; ");
const events = async () => (await rows("audit_log")).map((e) => e["event"]);
const press = (): Promise<unknown> => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'cli')").run();
const clear = () => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('off', 'cli')").run();

/** Who the session in this Cookie header stands for, as the Owner's pages will ask. */
async function resolve(f: F, cookie: string | null) {
  const [p, s] = [await pagesFor(f.env), await startup(f.env)];
  if (p === null || !s.ok) throw new Error("not started");
  return resolveOwnerSession({ cookie, pages: p, db: f.env["DB"] as D1Database, fermata: s.fermata, now: now() });
}

/** The real D1, refusing every query that names `table`. */
function without(table: string): D1Database {
  const real = db as unknown as D1Database;
  return {
    prepare: (q) => {
      if (q.includes(table)) throw new Error("down");
      return real.prepare(q);
    },
    batch: (s) => real.batch(s),
  };
}

/** The Owner's Grants session past its code step, with no Owner session beside it, begun so many seconds ago: its cookie and its row's hash. */
async function verifiedSession(f: F, o: { readonly begun?: number; readonly subject?: string } = {}): Promise<{ cookie: string; hash: string }> {
  const id = random();
  const hash = await hashOf(f, grantsSessionHashInput(id));
  await db.prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, 1)").bind(hash, o.subject ?? OWNER, now() - (o.begun ?? 0)).run();
  return { cookie: `${GRANTS_COOKIE}=${id}`, hash };
}

/** The Grants page's offer to start an Owner session later. */
const LATER = 'aria-label="Sign in to your own pages"';

/** The real D1, with `before` run once just before the nth batch: the Owner step's first batch reserves the guess, its second commits. */
function beforeBatch(n: number, before: () => Promise<unknown>): D1Database {
  const real = db as unknown as D1Database;
  let seen = 0;
  return {
    prepare: (q) => real.prepare(q),
    batch: async (s) => {
      seen += 1;
      if (seen === n) await before();
      return real.batch(s);
    },
  };
}

describe("given the Owner's Grants session, when a valid code passes the Owner step", () => {
  it("then the browser also gets an Owner session, and the Grants session keeps its own cookie and short life", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    const r = await step(f, cookie, await codeFor());
    expect(r.status).toBe(303);
    expect(cookiesOf(r)).toHaveLength(2);
    expect(cookieNamed(r, GRANTS_COOKIE)).toContain("Max-Age=");
    expect(await rows("owner_sessions")).toMatchObject([{ subject_id: OWNER, created_at: now(), last_seen: now(), lockdown_mark: 0 }]);
    expect(await rows("grants_sessions")).toMatchObject([{ owner_verified: 1 }]);
    expect(await resolve(f, sent(r))).toEqual({ subjectId: OWNER, endsAt: now() + 12 * H });
    expect(await events()).toContain("owner_session_started");
  });

  it("security: then its cookie is Secure, HttpOnly and Strict on the whole host, and has no Max-Age or Expires, so it ends with the browser", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    const owner = cookieNamed(await step(f, cookie, await codeFor()), OWNER_COOKIE);
    expect(owner).toMatch(/^__Host-fermata-owner=[A-Za-z0-9_-]{43}; Secure; HttpOnly; SameSite=Strict; Path=\/$/);
  });

  it("security: then no id is stored or logged: the row holds a keyed hash, and neither the id, the hash nor the code is in any log line", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    const code = await codeFor();
    const { result: r, lines } = await captured(() => step(f, cookie, code));
    const id = (cookieNamed(r, OWNER_COOKIE) ?? "").split(";")[0]?.split("=")[1] ?? "";
    const row = (await rows("owner_sessions"))[0] ?? {};
    expect(row["session_hash"]).toBe(await hashOf(f, ownerSessionHashInput(id)));
    expect(row["session_hash"]).not.toBe(await hashOf(f, grantsSessionHashInput(id)));
    expect(JSON.stringify(row)).not.toContain(id);
    for (const secret of [id, String(row["session_hash"]), code]) expect(lines.join("\n")).not.toContain(secret);
  });

  it("and this browser had an earlier Owner session, then that one ends", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    const old = await ownerSession(f, { begun: 60 });
    const elsewhere = await ownerSession(f, { begun: 60 });
    const r = await step(f, `${cookie}; ${old.cookie}`, await codeFor());
    expect(r.status).toBe(303);
    expect(await resolve(f, old.cookie)).toBeNull();
    expect(await resolve(f, elsewhere.cookie)).not.toBeNull();
    expect(await resolve(f, sent(r))).not.toBeNull();
  });

  it("then the page says the browser is signed in to the Owner's pages, and before it that the code will do so", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    expect(await (await get(f, cookie)).text()).toContain("The code also signs you in to your own pages in this browser, for 12 hours at most.");
    const r = await step(f, cookie, await codeFor());
    expect(await (await get(f, sent(r))).text()).toContain("You are also signed in to your own pages in this browser");
  });

  it("security: but a wrong code starts nothing", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    const r = await step(f, cookie, "000000");
    expect(r.status).toBe(400);
    expect(cookiesOf(r)).toEqual([]);
    expect(await rows("owner_sessions")).toEqual([]);
  });

  it("security: but a Visitor's Grants session can start none", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f, subjectId("Visitor"));
    const r = await step(f, cookie, await codeFor());
    expect(cookiesOf(r)).toEqual([]);
    expect(await rows("owner_sessions")).toEqual([]);
    expect(await rows("owner_code_failures")).toEqual([]);
  });
});

describe("given an Owner session, when it is resolved", () => {
  it.each([
    ["a second before its 12 hours", { begun: 12 * H - 1, seen: 10 }, true],
    ["at its 12 hours, however lately used", { begun: 12 * H, seen: 10 }, false],
    ["a second before an unused hour", { begun: 2 * H, seen: H - 1 }, true],
    ["after an unused hour", { begun: 2 * H, seen: H }, false],
    ["for a Subject that isn't the Owner", { subject: subjectId("Visitor") }, false],
    ["carrying a Lockdown mark that never was", { mark: 7 }, false],
  ])("%s, then it is answered by Counterpoint's rule", async (_, row, alive) => {
    const f = fermata();
    const s = await ownerSession(f, row);
    expect((await resolve(f, s.cookie)) !== null).toBe(alive);
  });

  it("then a use moves last seen at most once a minute, and never the final end", async () => {
    const f = fermata();
    const recent = await ownerSession(f, { begun: 3 * H, seen: 59 });
    const older = await ownerSession(f, { begun: 3 * H, seen: 60 });
    const seen = async (hash: string) => (await rows("owner_sessions")).find((r) => r["session_hash"] === hash)?.["last_seen"];
    expect(await resolve(f, recent.cookie)).toEqual({ subjectId: OWNER, endsAt: now() + 9 * H });
    expect(await seen(recent.hash)).toBe(now() - 59);
    expect(await resolve(f, older.cookie)).toEqual({ subjectId: OWNER, endsAt: now() + 9 * H });
    expect(await seen(older.hash)).toBe(now());
  });

  it("then opening the Grants page is not a use", async () => {
    const f = fermata();
    const s = await ownerSession(f, { begun: 600, seen: 300 });
    await get(f, s.cookie);
    expect((await rows("owner_sessions"))[0]?.["last_seen"]).toBe(now() - 300);
  });

  it("security: with a forged, altered, repeated, empty or missing cookie, then the answer is the same refusal as for an expired or signed-out one", async () => {
    const f = fermata();
    const s = await ownerSession(f);
    const expired = await ownerSession(f, { begun: 13 * H });
    const altered = `${OWNER_COOKIE}=${s.id.startsWith("A") ? "B" : "A"}${s.id.slice(1)}`;
    const answers = [];
    for (const c of [`${OWNER_COOKIE}=${random()}`, altered, `${s.cookie}; ${s.cookie}`, `${OWNER_COOKIE}=`, `${GRANTS_COOKIE}=${s.id}`, "", null, expired.cookie]) answers.push(await resolve(f, c));
    await post(f, "/oauth/grants/sign-out", s.cookie);
    answers.push(await resolve(f, s.cookie));
    expect(new Set(answers)).toEqual(new Set([null]));
  });

  it("security: and storage can't answer, or can't note the use, then it is refused", async () => {
    const f = fermata();
    const s = await ownerSession(f, { begun: 600, seen: 300 });
    const down = fermata({ DB: { prepare: () => { throw new Error("down"); }, batch: () => Promise.reject(new Error("down")) } });
    expect((await captured(() => resolve(down, s.cookie))).result).toBeNull();
    await db.prepare("CREATE TRIGGER no_use BEFORE UPDATE ON owner_sessions BEGIN SELECT RAISE(ABORT, 'no'); END").run();
    try {
      expect((await captured(() => resolve(f, s.cookie))).result).toBeNull();
    } finally {
      await db.prepare("DROP TRIGGER no_use").run();
    }
  });
});

describe("given Lockdown", () => {
  it("security: when it turns on, then every Owner session made before it is refused, also after the clear", async () => {
    const f = fermata();
    const s = await ownerSession(f);
    expect(await resolve(f, s.cookie)).not.toBeNull();
    await press();
    expect(await resolve(f, s.cookie)).toBeNull();
    await clear();
    expect(await resolve(f, s.cookie)).toBeNull();
  });

  it("security: while it is on, then the Owner step works as before and starts no Owner session, and the page says so", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    await press();
    expect(await (await get(f, cookie)).text()).toContain("Lockdown is on, so the code doesn't open your own pages.");
    const r = await step(f, cookie, await codeFor());
    expect(r.status).toBe(303);
    expect(cookiesOf(r)).toHaveLength(1);
    expect(await rows("owner_sessions")).toEqual([]);
    expect(await rows("grants_sessions")).toMatchObject([{ owner_verified: 1 }]);
    expect(await (await get(f, sent(r))).text()).toContain("Lockdown is on, so your own pages stay closed.");
  });

  it("security: when it turns on between the code and the commit, then the session that starts never works", async () => {
    const f = fermata({ DB: beforeBatch(2, press) });
    const { cookie } = await grantsSession(f);
    const r = await step(f, cookie, await codeFor());
    expect(r.status).toBe(303);
    expect(await resolve(f, sent(r))).toBeNull();
    await clear();
    expect(await resolve(f, sent(r))).toBeNull();
  });

  it("and it has been cleared, then a new session starts under the last Lockdown's mark", async () => {
    const f = fermata();
    await press();
    await clear();
    const { cookie } = await grantsSession(f);
    const r = await step(f, cookie, await codeFor());
    expect(await rows("owner_sessions")).toMatchObject([{ lockdown_mark: 1 }]);
    expect(await resolve(f, sent(r))).not.toBeNull();
  });
});

describe("given the Owner signs out", () => {
  it("then the Owner session and the Grants session in that browser both end, and another browser's stay", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    const other = await ownerSession(f);
    const cookies = sent(await step(f, cookie, await codeFor()));
    const out = await post(f, "/oauth/grants/sign-out", cookies);
    expect(out.status).toBe(303);
    expect(cookieNamed(out, GRANTS_COOKIE)).toContain("Max-Age=0");
    expect(cookieNamed(out, OWNER_COOKIE)).toBe(`${OWNER_COOKIE}=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/`);
    expect(await rows("grants_sessions")).toEqual([]);
    expect((await rows("owner_sessions")).map((r) => r["session_hash"])).toEqual([other.hash]);
    expect(await resolve(f, cookies)).toBeNull();
  });

  it("when the Grants session has ended and the Owner session has not, then the Grants page still offers it, and it works", async () => {
    const f = fermata();
    const s = await ownerSession(f, { begun: H, seen: 60 });
    const page = await (await get(f, s.cookie)).text();
    expect(page).toContain("See your connections</h1>");
    expect(page).toContain("You are still signed in to your own pages");
    expect(page).toContain('action="/oauth/grants/sign-out"');
    expect((await post(f, "/oauth/grants/sign-out", s.cookie)).status).toBe(303);
    expect(await rows("owner_sessions")).toEqual([]);
    expect(await (await get(f, s.cookie)).text()).not.toContain("/oauth/grants/sign-out");
  });

  it("security: from another site, then nothing ends", async () => {
    const f = fermata();
    const s = await ownerSession(f);
    for (const origin of ["https://evil.example.test", "null"]) expect((await post(f, "/oauth/grants/sign-out", s.cookie, {}, origin)).status).toBe(403);
    expect(await resolve(f, s.cookie)).not.toBeNull();
  });

  it("security: and storage refuses, then neither session ends, no cookie is cleared and the page says it is unavailable", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    const cookies = sent(await step(f, cookie, await codeFor()));
    await db.prepare("CREATE TRIGGER no_end BEFORE DELETE ON owner_sessions BEGIN SELECT RAISE(ABORT, 'no'); END").run();
    try {
      const { result: out } = await captured(() => post(f, "/oauth/grants/sign-out", cookies));
      expect(out.status).toBe(503);
      expect(cookiesOf(out)).toEqual([]);
      expect(await rows("grants_sessions")).toHaveLength(1);
      expect(await rows("owner_sessions")).toHaveLength(1);
    } finally {
      await db.prepare("DROP TRIGGER no_end").run();
    }
  });
});

describe("security: given a right code that loses to another request", () => {
  it("when a sign-out lands before its commit, then no session starts, the code is not spent, and it isn't logged as a wrong one", async () => {
    const held: { hash?: string } = {};
    const f = fermata({ DB: beforeBatch(2, () => db.prepare("DELETE FROM grants_sessions WHERE session_hash = ?1").bind(held.hash).run()) });
    const { cookie, hash } = await grantsSession(f);
    held.hash = hash;
    const code = await codeFor();
    const { result: r, lines } = await captured(() => step(f, cookie, code));
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/oauth/grants");
    expect(cookiesOf(r)).toEqual([]);
    expect(await rows("owner_sessions")).toEqual([]);
    expect(await rows("owner_totp_state")).toEqual([]);
    expect(await rows("owner_code_failures")).toHaveLength(1);
    expect(await events()).toEqual([]);
    expect(lines.join("\n")).toContain("grants_owner_step_lost");
    // The same code still works from a new session.
    const again = await grantsSession(f);
    expect(cookiesOf(await step(f, again.cookie, code))).toHaveLength(2);
  });

  it("when two presses send the same code at once, then one Owner session starts and the other press signs nobody out", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    const code = await codeFor();
    const both = await Promise.all([step(f, cookie, code), step(f, cookie, code)]);
    const started = both.filter((r) => cookiesOf(r).length === 2);
    expect(started).toHaveLength(1);
    expect(both.filter((r) => cookiesOf(r).length === 0)).toHaveLength(1);
    expect(await rows("owner_sessions")).toHaveLength(1);
    expect(await resolve(f, sent(started[0] as Response))).not.toBeNull();
  });

  it("when another browser spends the same step first, then it is refused as today and starts nothing", async () => {
    const rival: { run: () => Promise<unknown> } = { run: async () => undefined };
    const f = fermata({ DB: beforeBatch(2, () => rival.run()) });
    const other = fermata();
    const [mine, theirs] = [await grantsSession(f), await grantsSession(other)];
    const code = await codeFor();
    rival.run = () => step(other, theirs.cookie, code);
    const r = await step(f, mine.cookie, code);
    expect(r.status).toBe(400);
    expect(await rows("owner_sessions")).toHaveLength(1);
    expect(await events()).toContain("owner_totp_failed");
  });
});

describe("given a verified Grants session with no live Owner session", () => {
  it("such as after a code entered during Lockdown, when Lockdown is off, then the page offers the code step again and a fresh code starts one", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    await press();
    const during = sent(await step(f, cookie, await codeFor(-1)));
    expect(await (await get(f, during)).text()).not.toContain(LATER);
    await clear();
    const page = await (await get(f, during)).text();
    expect(page).toContain(LATER);
    expect(page).toContain("Enter a code to open your own pages in this browser, for 12 hours at most.");
    const r = await step(f, during, await codeFor());
    expect(r.status).toBe(303);
    expect(cookiesOf(r)).toHaveLength(2);
    expect(await resolve(f, sent(r))).toEqual({ subjectId: OWNER, endsAt: now() + 12 * H });
    const after = await (await get(f, sent(r))).text();
    expect(after).toContain("You are also signed in to your own pages in this browser");
    expect(after).not.toContain(LATER);
  });

  it("then a code replaces the Grants session under a new id, still verified, and never moves its end", async () => {
    const f = fermata();
    const { cookie, hash } = await verifiedSession(f, { begun: 40 });
    const r = await step(f, cookie, await codeFor());
    expect(cookiesOf(r)).toHaveLength(2);
    const left = await rows("grants_sessions");
    expect(left).toMatchObject([{ subject_id: OWNER, created_at: now() - 40, owner_verified: 1 }]);
    expect(left[0]?.["session_hash"]).not.toBe(hash);
    expect(await (await get(f, cookie)).text()).toContain("See your connections</h1>");
    expect(await events()).toEqual(["owner_session_started"]);
  });

  it("and the Owner session that was there has ended, then a code starts a new one and the old row goes", async () => {
    const f = fermata();
    const { cookie } = await verifiedSession(f);
    const old = await ownerSession(f, { begun: 2 * H, seen: H });
    const r = await step(f, `${cookie}; ${old.cookie}`, await codeFor());
    expect(await resolve(f, sent(r))).not.toBeNull();
    expect((await rows("owner_sessions")).map((x) => x["session_hash"])).not.toContain(old.hash);
  });

  it("security: when the code is wrong, then the page says so at that field, the guess counts and nothing starts", async () => {
    const f = fermata();
    const { cookie, hash } = await verifiedSession(f);
    const r = await step(f, cookie, "000000");
    const page = await r.text();
    expect(r.status).toBe(400);
    expect(page).toContain('<a href="#own-pages-code">');
    expect(page).toContain('value="000000"');
    expect(cookiesOf(r)).toEqual([]);
    expect(await rows("owner_code_failures")).toHaveLength(1);
    expect(await rows("owner_sessions")).toEqual([]);
    expect(await rows("grants_sessions")).toMatchObject([{ session_hash: hash }]);
  });

  it("security: when five codes are wrong, then the one hourly lockout holds here too, for the right code as well", async () => {
    const f = fermata();
    const { cookie } = await verifiedSession(f);
    for (let i = 0; i < 4; i++) expect((await step(f, cookie, "000000")).status).toBe(400);
    expect((await step(f, cookie, "000000")).status).toBe(429);
    expect((await step(f, cookie, await codeFor())).status).toBe(429);
    expect(await rows("owner_sessions")).toEqual([]);
  });

  it("security: when a sign-out lands before the commit, then no session starts, the code is not spent, and it isn't logged as a wrong one", async () => {
    const f = fermata({ DB: beforeBatch(2, () => db.prepare("DELETE FROM grants_sessions").run()) });
    const { cookie } = await verifiedSession(f);
    const { result: r, lines } = await captured(async () => step(f, cookie, await codeFor()));
    expect(r.status).toBe(303);
    expect(cookiesOf(r)).toEqual([]);
    expect(await rows("owner_sessions")).toEqual([]);
    expect(await rows("grants_sessions")).toEqual([]);
    expect(await rows("owner_totp_state")).toEqual([]);
    expect(await events()).toEqual([]);
    expect(lines.join("\n")).toContain("grants_owner_step_lost");
  });

  it("security: when two presses send the same code at once, then one Owner session starts and the other press signs nobody out", async () => {
    const f = fermata();
    const { cookie } = await verifiedSession(f);
    const code = await codeFor();
    const both = await Promise.all([step(f, cookie, code), step(f, cookie, code)]);
    const started = both.filter((r) => cookiesOf(r).length === 2);
    expect(started).toHaveLength(1);
    expect(both.filter((r) => cookiesOf(r).length === 0)).toHaveLength(1);
    expect(await rows("owner_sessions")).toHaveLength(1);
    expect(await rows("grants_sessions")).toHaveLength(1);
    expect(await resolve(f, sent(started[0] as Response))).not.toBeNull();
  });

  it.each([
    ["Lockdown is on", {}, press],
    ["the switch is off", { OWNER_PAGES: "off" }, async (): Promise<unknown> => undefined],
  ])("security: while %s, then it isn't offered, and a code posted anyway is neither counted nor spent", async (_, over, before) => {
    const f = fermata(over);
    const { cookie, hash } = await verifiedSession(f);
    await before();
    expect(await (await get(f, cookie)).text()).not.toContain(LATER);
    const r = await step(f, cookie, await codeFor());
    expect([r.status, r.headers.get("location"), cookiesOf(r)]).toEqual([303, "/oauth/grants", []]);
    expect(await rows("owner_code_failures")).toEqual([]);
    expect(await rows("owner_totp_state")).toEqual([]);
    expect(await rows("owner_sessions")).toEqual([]);
    expect(await rows("grants_sessions")).toMatchObject([{ session_hash: hash }]);
  });

  it("security: but with a live Owner session, then a code posted again changes nothing and isn't counted", async () => {
    const f = fermata();
    const { cookie, hash } = await verifiedSession(f);
    const live = await ownerSession(f);
    const r = await step(f, `${cookie}; ${live.cookie}`, "000000");
    expect([r.status, cookiesOf(r)]).toEqual([303, []]);
    expect(await rows("owner_code_failures")).toEqual([]);
    expect(await rows("grants_sessions")).toMatchObject([{ session_hash: hash }]);
    expect((await rows("owner_sessions")).map((x) => x["session_hash"])).toEqual([live.hash]);
  });

  it("security: from another site or for a Visitor, then nothing starts and no code is counted", async () => {
    const f = fermata();
    const { cookie } = await verifiedSession(f);
    for (const origin of ["https://evil.example.test", "null"]) expect((await post(f, "/oauth/grants/owner", cookie, { code: await codeFor() }, origin)).status).toBe(403);
    const visitor = await verifiedSession(f, { subject: subjectId("Visitor") });
    expect(cookiesOf(await step(f, visitor.cookie, await codeFor()))).toEqual([]);
    expect(await rows("owner_sessions")).toEqual([]);
    expect(await rows("owner_code_failures")).toEqual([]);
  });
});

describe("security: given a read that fails, then nothing goes on without it", () => {
  it("when Lockdown can't be read at the Owner step, then the page is unavailable, no code is counted or spent and nothing changes", async () => {
    const f = fermata({ DB: without("lockdown_events") });
    for (const { cookie, hash } of [await grantsSession(f), await verifiedSession(f)]) {
      const { result: r } = await captured(async () => step(f, cookie, await codeFor()));
      expect([r.status, cookiesOf(r)]).toEqual([503, []]);
      expect((await rows("grants_sessions")).map((x) => x["session_hash"])).toContain(hash);
    }
    expect(await rows("owner_code_failures")).toEqual([]);
    expect(await rows("owner_totp_state")).toEqual([]);
    expect(await rows("owner_sessions")).toEqual([]);
  });

  it("when the Owner session can't be read, then the Grants page says it is unavailable, with a Grants session or without, and a code isn't counted", async () => {
    const f = fermata({ DB: without("owner_sessions") });
    const own = await ownerSession(f);
    const [before, after] = [await grantsSession(f), await verifiedSession(f)];
    for (const cookie of [own.cookie, `${before.cookie}; ${own.cookie}`, `${after.cookie}; ${own.cookie}`]) expect((await captured(() => get(f, cookie))).result.status).toBe(503);
    expect((await captured(async () => step(f, `${after.cookie}; ${own.cookie}`, await codeFor()))).result.status).toBe(503);
    expect(await rows("owner_code_failures")).toEqual([]);
  });

  it("when a Lockdown begins and ends while the code is being checked, then the session that starts never works: its mark was read first", async () => {
    const f = fermata({
      DB: beforeBatch(1, async () => {
        await press();
        await clear();
      }),
    });
    const { cookie } = await grantsSession(f);
    const r = await step(f, cookie, await codeFor());
    expect(cookiesOf(r)).toHaveLength(2);
    expect(await rows("owner_sessions")).toMatchObject([{ lockdown_mark: 0 }]);
    expect(await resolve(f, sent(r))).toBeNull();
  });
});

describe("given the switch is off", () => {
  const OFF = [undefined, "", "off", "ON", "true", "on "];

  it.each(OFF)("security: (%j) when a code passes the Owner step, then one cookie is set, no Owner session starts and the page says nothing about one", async (OWNER_PAGES) => {
    const f = fermata({ OWNER_PAGES });
    const { cookie } = await grantsSession(f);
    expect(await (await get(f, cookie)).text()).not.toContain("your own pages");
    const r = await step(f, cookie, await codeFor());
    expect(r.status).toBe(303);
    expect(cookiesOf(r)).toHaveLength(1);
    expect(await rows("owner_sessions")).toEqual([]);
    expect(await events()).not.toContain("owner_session_started");
    expect(await (await get(f, sent(r))).text()).not.toContain("your own pages");
  });

  it("security: while a session is live, then it doesn't resolve, the Grants page doesn't mention it, and sign-out still ends it", async () => {
    const f = fermata({ OWNER_PAGES: "off" });
    const s = await ownerSession(f);
    expect(await resolve(f, s.cookie)).toBeNull();
    expect(await (await get(f, s.cookie)).text()).not.toContain("your own pages");
    const out = await post(f, "/oauth/grants/sign-out", s.cookie);
    expect(cookieNamed(out, OWNER_COOKIE)).toContain("Max-Age=0");
    expect(await resolve(fermata(), s.cookie)).toBeNull();
  });

  it("then a sign-out in a browser that never had an Owner session answers with the one cookie, as before", async () => {
    const f = fermata({ OWNER_PAGES: "off" });
    const { cookie } = await grantsSession(f);
    expect(cookiesOf(await post(f, "/oauth/grants/sign-out", cookie))).toHaveLength(1);
  });

  it("security: then a sign-out that lands before the commit still spends the code, as before this story", async () => {
    const f = fermata({ OWNER_PAGES: "off", DB: beforeBatch(2, () => db.prepare("DELETE FROM grants_sessions").run()) });
    const { cookie } = await grantsSession(f);
    const r = await step(f, cookie, await codeFor());
    expect(r.status).toBe(303);
    expect(await rows("owner_totp_state")).toHaveLength(1);
    expect(await rows("owner_code_failures")).toEqual([]);
  });
});

describe("given the clock moves on after a session starts", () => {
  it("then an hour without a use ends it, and nothing brings it back", async () => {
    const f = fermata();
    const { cookie } = await grantsSession(f);
    const cookies = sent(await step(f, cookie, await codeFor()));
    vi.setSystemTime(Date.now() + H * 1000);
    expect(await resolve(f, cookies)).toBeNull();
    expect(await resolve(f, cookies)).toBeNull();
  });
});
