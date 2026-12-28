// FER-0013 PR 3 (D-426): one thing the Owner confirms on their own pages, on
// real local D1. It is opened in one Owner session, shown in fixed words,
// confirmed by a fresh Owner code and used once. A bad request never costs a
// guess, and a right code that loses to something else isn't spent.
import { describe, expect, it, vi } from "vitest";
import { OWNER_COOKIE } from "../../src/domain/grants_view/owner_session.ts";
import { openOwnerConfirmation, useOwnerConfirmation } from "../../src/shell/grants_view/confirmations.ts";
import type { OwnerSessionAsk } from "../../src/shell/grants_view/owner_session.ts";
import { backupCodeHash, ownerBackupKeyFrom } from "../../src/shell/owner_grant/backup.ts";
import { pagesFor } from "../../src/shell/pages.ts";
import { startup } from "../../src/shell/startup.ts";
import type { D1Database } from "../../src/shell/storage/index.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest, subjectId } from "../storage/fixtures.ts";
import { FULL_LOG, db, holdClockPerTest, rows } from "./harness.ts";
import { OWNER, beforeBatch, clear, codeFor, events, fermata, grantsSession, hashOf, now, ownerSession, post, press, random, sent, step, without } from "./owner_harness.ts";

freshStorePerTest();
holdClockPerTest();

type F = ReturnType<typeof fermata>;
const PATH = "/oauth/confirm";
const KIND = "lessons_review";
const DIGEST = "ab".repeat(32);
const COUNTS = { publish: 7, for_everyone: 6, turn_down: 2 };
const WORDS = "Publish 7 Lessons, 6 of them for everyone. Turn down 2.";
const FIELD = 'name="code"';

async function ask(f: F, cookie: string | null): Promise<OwnerSessionAsk> {
  const [p, s] = [await pagesFor(f.env), await startup(f.env)];
  if (p === null || !s.ok) throw new Error("not started");
  return { cookie, pages: p, db: f.env["DB"] as D1Database, fermata: s.fermata, now: now() };
}

const tryOpen = async (f: F, cookie: string | null, o: { kind?: string; digest?: string; counts?: Record<string, number> } = {}) =>
  openOwnerConfirmation(await ask(f, cookie), { kind: o.kind ?? KIND, digest: o.digest ?? DIGEST, counts: o.counts ?? COUNTS, reference: random() });
async function open(f: F, cookie: string, o: { digest?: string } = {}): Promise<string> {
  const made = await tryOpen(f, cookie, o);
  if (made === null) throw new Error("not opened");
  return made.reference;
}
const use = async (f: F, cookie: string | null, reference: string, kind = KIND) => useOwnerConfirmation(await ask(f, cookie), { kind, reference });
const show = (f: F, cookie: string, reference: string) => f.send(new Request(`${f.origin}${PATH}?c=${reference}`, { redirect: "manual", headers: { cookie } }));
const confirm = (f: F, cookie: string, reference: string, code: string, origin?: string) => post(f, PATH, cookie, { c: reference, code }, origin);
const done = (reference: string) => `/your/lessons/done?c=${reference}`;
const guesses = async () => (await rows("owner_code_failures")).length;
const steps = async () => (await rows("owner_totp_state")).length;
const wrong = async () => ((await codeFor()) === "000000" ? "000001" : "000000");
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

/** A signed-in Owner with one Confirmation open. */
async function ready(over: Record<string, unknown> = {}) {
  const f = fermata(over);
  const { cookie, hash } = await ownerSession(f);
  return { f, cookie, hash, reference: await open(f, cookie) };
}

describe("given an open Confirmation", () => {
  it("when the Owner opens its page, then it says in fixed words and counts what will happen, asks for a code and offers to sign out", async () => {
    const { f, cookie, reference } = await ready();
    const r = await show(f, cookie, reference);
    const page = await r.text();
    expect(r.status).toBe(200);
    for (const words of [WORDS, FIELD, `name="c" value="${reference}"`, `action="${PATH}"`, "This waits 10 minutes from when you opened it.", 'action="/oauth/grants/sign-out"']) expect(page).toContain(words);
    expect(page).not.toContain(DIGEST);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await guesses()).toBe(0);
  });

  it("when a valid code is posted for it, then it is confirmed, the browser goes to the kind's return path, and it can be used once", async () => {
    const { f, cookie, reference } = await ready();
    const r = await confirm(f, cookie, reference, await codeFor());
    expect([r.status, r.headers.get("location")]).toEqual([303, done(reference)]);
    expect(await rows("owner_confirmations")).toMatchObject([{ confirmed_at: now(), used_at: null }]);
    expect((await events()).filter((e) => e === "owner_confirmed")).toHaveLength(1);
    expect((await rows("audit_log")).find((e) => e["event"] === "owner_confirmed")).toMatchObject({ subject_id: OWNER, grant_id: null, client_id: null, scopes: null });
    expect(await guesses()).toBe(0);
    expect(await use(f, cookie, reference)).toEqual({ kind: KIND, digest: DIGEST });
    expect(await use(f, cookie, reference)).toBeNull();
  });

  it("when its form is sent again before it is used, or its page is opened, then the browser goes to the same path and no code is checked", async () => {
    const { f, cookie, reference } = await ready();
    await confirm(f, cookie, reference, await codeFor());
    for (const r of [await confirm(f, cookie, reference, "not a code"), await show(f, cookie, reference)]) expect([r.status, r.headers.get("location")]).toEqual([303, done(reference)]);
    expect(await guesses()).toBe(0);
    expect((await events()).filter((e) => e === "owner_confirmed")).toHaveLength(1);
  });

  it("when the code was used in the same 30 seconds to sign in, then the page says to wait and counts nothing, and the next code confirms it", async () => {
    const f = fermata();
    const cookie = sent(await step(f, (await grantsSession(f)).cookie, await codeFor()));
    const reference = await open(f, cookie);
    const r = await confirm(f, cookie, reference, await codeFor());
    expect(r.status).toBe(409);
    expect(await r.text()).toContain("Wait for the next code.");
    expect(await guesses()).toBe(0);
    later(30);
    expect((await confirm(f, cookie, reference, await codeFor())).status).toBe(303);
  });

  it("then opening its page and opening a Confirmation each count as a use of the session", async () => {
    const f = fermata();
    const { cookie } = await ownerSession(f, { begun: 1000, seen: 900 });
    const seen = async () => (await rows("owner_sessions"))[0]?.["last_seen"];
    const reference = await open(f, cookie);
    expect(await seen()).toBe(now());
    later(120);
    await show(f, cookie, reference);
    expect(await seen()).toBe(now());
  });
});

describe("security: given a Confirmation that no code may confirm", () => {
  it("when it is missing, foreign, malformed, repeated, used, expired or replaced, then its page and its form give one same answer and no code is counted", async () => {
    const f = fermata();
    const [mine, other] = [await ownerSession(f), await ownerSession(f)];
    const [foreign, replaced] = [await open(f, other.cookie), await open(f, mine.cookie)];
    const used = await open(f, mine.cookie);
    await confirm(f, mine.cookie, used, await codeFor());
    await use(f, mine.cookie, used);
    const answers = new Set<string>();
    for (const reference of [random(), foreign, replaced, used, "short", ""]) {
      const [page, posted] = [await show(f, mine.cookie, reference), await confirm(f, mine.cookie, reference, await codeFor(1))];
      expect([page.status, posted.status]).toEqual([410, 410]);
      answers.add(await page.text()).add(await posted.text());
    }
    const twice = await f.send(new Request(`${f.origin}${PATH}?c=${foreign}&c=${foreign}`, { headers: { cookie: mine.cookie } }));
    answers.add(await twice.text());
    expect(answers.size).toBe(1);
    expect([...answers][0]).toContain("There is nothing to confirm here");
    expect(await guesses()).toBe(0);
    expect((await rows("owner_confirmations")).filter((c) => c["confirmed_at"] !== null)).toHaveLength(1);
  });

  it("when ten minutes have passed since its opening, then neither a code nor a use works, on the last second it still does", async () => {
    // Begun ten minutes back, so that no time here lies ahead of D1's own clock, which the table refuses.
    later(-600);
    const { f, cookie, reference } = await ready();
    later(599);
    expect((await show(f, cookie, reference)).status).toBe(200);
    expect((await confirm(f, cookie, reference, await codeFor())).status).toBe(303);
    later(1);
    expect(await use(f, cookie, reference)).toBeNull();
    expect((await show(f, cookie, reference)).status).toBe(410);
  });

  it("when the form holds another field, no code, two codes or too much, then nothing is counted", async () => {
    const { f, cookie, reference } = await ready();
    const code = await codeFor();
    for (const body of [`c=${reference}`, `c=${reference}&code=${code}&code=${code}`, `c=${reference}&code=${code}&digest=${DIGEST}`, `code=${code}`, `c=${reference}&code=${"1".repeat(600)}`]) {
      const r = await f.send(new Request(`${f.origin}${PATH}`, { method: "POST", headers: { cookie, origin: f.origin, "content-type": "application/x-www-form-urlencoded" }, body }));
      expect(r.status, body.slice(0, 80)).toBe(410);
    }
    expect(await guesses()).toBe(0);
  });

  it("when the POST comes from another site, or with a null Origin, then it is refused and no code is counted", async () => {
    const { f, cookie, reference } = await ready();
    for (const origin of ["https://elsewhere.example.test", "null"]) expect((await confirm(f, cookie, reference, await codeFor(), origin)).status).toBe(403);
    expect(await guesses()).toBe(0);
    expect(await rows("owner_confirmations")).toMatchObject([{ confirmed_at: null }]);
  });

  it("when the method is another one, then it is refused", async () => {
    const { f, cookie } = await ready();
    const r = await f.send(new Request(`${f.origin}${PATH}`, { method: "PUT", headers: { cookie, origin: f.origin } }));
    expect([r.status, r.headers.get("allow")]).toEqual([405, "GET, POST"]);
  });
});

describe("given no live Owner session", () => {
  it("when a Confirmation's page is opened, then it says 'You are not signed in here.' and links to the sign-in page, whatever the reference", async () => {
    const { f, reference } = await ready();
    const { cookie: visitor } = await grantsSession(f, subjectId("Visitor"));
    const expired = await ownerSession(f, { begun: 4000, seen: 3600 });
    const pages = new Set<string>();
    for (const cookie of ["", visitor, `${OWNER_COOKIE}=${random()}`, expired.cookie]) for (const c of [reference, random()]) pages.add(await (await show(f, cookie, c)).text());
    expect(pages.size).toBe(1);
    expect([...pages][0]).toContain("You are not signed in here.");
    expect([...pages][0]).toContain('href="/oauth/grants"');
    expect([...pages][0]).not.toContain(FIELD);
  });

  it("security: when a code is posted, then nothing is confirmed or counted", async () => {
    const { f, reference } = await ready();
    expect((await confirm(f, (await grantsSession(f)).cookie, reference, await codeFor())).status).toBe(403);
    expect(await guesses()).toBe(0);
    expect(await rows("owner_confirmations")).toMatchObject([{ confirmed_at: null }]);
  });
});

describe("security: given wrong codes on a Confirmation", () => {
  it("when one is entered, then the page says so at the field, keeps what was typed, and the guess counts", async () => {
    const { f, cookie, reference } = await ready();
    const typed = await wrong();
    const r = await confirm(f, cookie, reference, typed);
    const page = await r.text();
    expect(r.status).toBe(400);
    for (const words of [WORDS, 'aria-invalid="true"', `value="${typed}"`, "That code didn&#39;t work."]) expect(page).toContain(words);
    expect(await guesses()).toBe(1);
    expect(await events()).toContain("owner_totp_failed");
    expect((await confirm(f, cookie, reference, await codeFor())).status).toBe(303);
  });

  it("when they reach the hour's limit with those on the Grants page, then the lockout ends the Confirmation, is mailed, and holds everywhere", async () => {
    const { f, cookie, reference } = await ready();
    const grants = (await grantsSession(f)).cookie;
    const bad = await wrong();
    for (let i = 0; i < 2; i++) await step(f, grants, bad);
    for (let i = 0; i < 2; i++) expect((await confirm(f, cookie, reference, bad)).status).toBe(400);
    const fifth = await confirm(f, cookie, reference, bad);
    expect(fifth.status).toBe(429);
    expect(await fifth.text()).toContain("Too many codes were wrong in the last hour, so this has ended.");
    expect(await rows("owner_confirmations")).toEqual([]);
    expect(f.mail.sent.map((m) => m.subject)).toEqual(["Wrong codes on your own pages on Example Site (staging)"]);
    expect(await events()).toContain("owner_view_denied");
    expect((await step(f, grants, await codeFor())).status).toBe(429);
    const next = await open(f, cookie);
    expect((await confirm(f, cookie, next, await codeFor())).status).toBe(429);
    expect(await rows("owner_confirmations")).toEqual([]);
  });
});

describe("given a backup code typed for a Confirmation", () => {
  const CODE = "ABCD-EFGH-JKMN-PQRS";
  const over = { OWNER_BACKUP_PEPPER: btoa("p".repeat(32)).replace(/=+$/, "") };
  async function liveSet(f: F): Promise<string> {
    const key = await ownerBackupKeyFrom(f.env);
    if (key === null) throw new Error("no pepper");
    await db.prepare("INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES (?1, ?2, ?3)").bind("d".repeat(32), OWNER, now()).run();
    await db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) VALUES (?1, ?2)").bind(await backupCodeHash(key, CODE.replace(/-/g, "")), "d".repeat(32)).run();
    return CODE;
  }

  it("when it is unspent, then it confirms at once, also right after a sign-in, and is logged and mailed", async () => {
    const { f, cookie, reference } = await ready(over);
    await db.prepare("INSERT INTO owner_totp_state (owner_subject, last_used_step) VALUES (?1, ?2)").bind(OWNER, Math.floor(now() / 30)).run();
    expect((await confirm(f, cookie, reference, await liveSet(f))).status).toBe(303);
    expect(await rows("owner_backup_codes")).toMatchObject([{ spent_at: now() }]);
    expect(await events()).toEqual(expect.arrayContaining(["owner_confirmed", "owner_backup_code_used"]));
    expect(f.mail.sent.map((m) => m.text).join()).toContain("One of your backup codes was just used to confirm something on your own pages");
  });

  it("security: when it was spent before, then it is refused, counted and mailed as a used code, and nothing is confirmed", async () => {
    const { f, cookie, reference } = await ready(over);
    const code = await liveSet(f);
    expect((await confirm(f, cookie, reference, code)).status).toBe(303);
    f.mail.sent.length = 0;
    const next = await open(f, cookie);
    expect((await confirm(f, cookie, next, code)).status).toBe(400);
    expect(await guesses()).toBe(1);
    expect(await rows("owner_confirmations")).toMatchObject([{ confirmed_at: null }]);
    expect(f.mail.sent.map((m) => m.subject)).toEqual(["A used backup code was entered on Example Site (staging)"]);
    expect(f.mail.sent[0]?.text).toContain("A backup code that was already used was entered again to confirm something on your own pages");
  });

  it("security: when its safety log entry can't be written, then it isn't spent, nothing is confirmed and the answer says to try again", async () => {
    const { f, cookie, reference } = await ready({ ...over, SAFETY_LOG: FULL_LOG });
    const r = await confirm(f, cookie, reference, await liveSet(f));
    expect([r.status, await r.text()]).toEqual([503, expect.stringContaining("Try again later")]);
    expect(await rows("owner_backup_codes")).toMatchObject([{ spent_at: null }]);
    expect(await rows("owner_confirmations")).toMatchObject([{ confirmed_at: null }]);
  });
});

describe("security: given a right code that loses to another request", () => {
  /** The first batch reserves the guess and the second commits: `before` runs in between. */
  const racing = async (before: (s: { cookie: string; hash: string; reference: string }) => Promise<unknown>) => {
    const s = await ready();
    s.f.env["DB"] = beforeBatch(2, () => before(s));
    return s;
  };

  it.each([
    ["the Owner signs out", async (s: { hash: string }) => db.prepare("DELETE FROM owner_sessions WHERE session_hash = ?1").bind(s.hash).run()],
    ["a newer Confirmation replaces it", async (s: { cookie: string }) => open(fermata(), s.cookie)],
  ])("when %s before the commit, then the code is not spent, nothing is confirmed, and it isn't logged as a wrong one", async (_name, before) => {
    const { f, cookie, reference } = await racing(before);
    const r = await confirm(f, cookie, reference, await codeFor());
    expect([r.status, await r.text()]).toEqual([410, expect.stringContaining("This changed or ended before your code arrived")]);
    expect(await steps()).toBe(0);
    expect(await guesses()).toBe(1);
    expect(await events()).not.toEqual(expect.arrayContaining(["owner_totp_failed"]));
    expect(await events()).not.toContain("owner_confirmed");
    expect((await rows("owner_confirmations")).filter((c) => c["confirmed_at"] !== null)).toEqual([]);
  });

  it("when two presses send the same code at once, then it is confirmed once and both land on the same page", async () => {
    const { f, cookie, reference } = await racing(async (s) => confirm(fermata(), s.cookie, s.reference, await codeFor()));
    const r = await confirm(f, cookie, reference, await codeFor());
    expect([r.status, r.headers.get("location")]).toEqual([303, done(reference)]);
    expect((await events()).filter((e) => e === "owner_confirmed")).toHaveLength(1);
    expect(await events()).not.toContain("owner_totp_failed");
  });

  it("when two different codes arrive at once, then the second is not spent", async () => {
    const { f, cookie, reference } = await racing(async (s) => confirm(fermata(), s.cookie, s.reference, await codeFor()));
    expect((await confirm(f, cookie, reference, await codeFor(1))).status).toBe(303);
    expect(await rows("owner_totp_state")).toMatchObject([{ last_used_step: Math.floor(now() / 30) }]);
  });

  it("when the same code is used elsewhere first, then it is refused as today and the Confirmation stays open", async () => {
    const { f, cookie, reference } = await racing(async () => {
      const g = fermata();
      return step(g, (await grantsSession(g)).cookie, await codeFor());
    });
    expect((await confirm(f, cookie, reference, await codeFor())).status).toBe(400);
    expect(await events()).toContain("owner_totp_failed");
    expect(await rows("owner_confirmations")).toMatchObject([{ confirmed_at: null }]);
  });

  it("when two uses arrive at once, then one gets it", async () => {
    const { f, cookie, reference } = await ready();
    await confirm(f, cookie, reference, await codeFor());
    const got = await Promise.all([use(f, cookie, reference), use(f, cookie, reference), use(f, cookie, reference)]);
    expect(got.filter((g) => g !== null)).toEqual([{ kind: KIND, digest: DIGEST }]);
  });
});

describe("given a Confirmation is opened or used", () => {
  it("when it is opened, then it is stored once for that session, and a second one of its kind replaces it, confirmed or not", async () => {
    const { f, cookie, hash, reference } = await ready();
    expect(await rows("owner_confirmations")).toMatchObject([{ session_hash: hash, kind: KIND, digest: DIGEST, opened_at: now(), confirmed_at: null }]);
    await confirm(f, cookie, reference, await codeFor());
    const next = await open(f, cookie, { digest: "cd".repeat(32) });
    expect(await rows("owner_confirmations")).toMatchObject([{ digest: "cd".repeat(32), confirmed_at: null }]);
    expect(await use(f, cookie, reference)).toBeNull();
    expect(await use(f, cookie, next)).toBeNull();
  });

  it("security: when its kind, digest or counts aren't ones Counterpoint takes, or there is no session, then nothing is stored", async () => {
    const f = fermata();
    const { cookie } = await ownerSession(f);
    for (const bad of [{ kind: "publish_blog" }, { digest: "short" }, { digest: DIGEST.toUpperCase() }, { counts: { publish: 1 } }, { counts: { ...COUNTS, publish: 1 } }, { counts: { ...COUNTS, extra: 1 } }]) expect(await tryOpen(f, cookie, bad)).toBeNull();
    for (const none of [null, "", `${OWNER_COOKIE}=${random()}`, (await grantsSession(f)).cookie]) expect(await tryOpen(f, none)).toBeNull();
    expect(await rows("owner_confirmations")).toEqual([]);
  });

  it("security: when it isn't confirmed, or another session asks, or it is asked for as another kind, then it is refused and not used up", async () => {
    const { f, cookie, reference } = await ready();
    expect(await use(f, cookie, reference)).toBeNull();
    await confirm(f, cookie, reference, await codeFor());
    const other = await ownerSession(f);
    expect(await use(f, other.cookie, reference)).toBeNull();
    expect((await show(f, other.cookie, reference)).status).toBe(410);
    for (const kind of ["publish_blog", "", "Lessons_review"]) expect(await use(f, cookie, reference, kind)).toBeNull();
    expect(await rows("owner_confirmations")).toMatchObject([{ used_at: null }]);
    expect(await use(f, cookie, reference)).toEqual({ kind: KIND, digest: DIGEST });
  });

  it("security: when storage can't answer, then it is refused, and the page is unavailable rather than signed out", async () => {
    const { f, cookie, reference } = await ready();
    await confirm(f, cookie, reference, await codeFor());
    for (const table of ["owner_sessions", "owner_confirmations"]) {
      f.env["DB"] = without(table);
      expect(await use(f, cookie, reference)).toBeNull();
      expect(await tryOpen(f, cookie)).toBeNull();
      expect((await show(f, cookie, reference)).status).toBe(503);
      expect((await confirm(f, cookie, reference, await codeFor())).status).toBe(503);
    }
    f.env["DB"] = db;
    expect(await use(f, cookie, reference)).not.toBeNull();
  });

  it("security: then no session id, reference, digest or code is in a log line, and the row holds no reference", async () => {
    const f = fermata();
    const s = await ownerSession(f);
    const [code, bad] = [await codeFor(), await wrong()];
    const { result: reference, lines } = await captured(async () => {
      const r = await open(f, s.cookie);
      await confirm(f, s.cookie, r, bad);
      await confirm(f, s.cookie, r, code);
      await use(f, s.cookie, r);
      return r;
    });
    const row = JSON.stringify(await rows("owner_confirmations"));
    const hash = String((await rows("owner_confirmations"))[0]?.["reference_hash"]);
    expect(row).not.toContain(reference);
    expect(row).not.toContain(s.id);
    // Hashed under its own prefix: a session's id can never stand in for a reference, nor the other way round.
    expect(hash).toBe(await hashOf(f, `owner-confirmation:${reference}`));
    expect(JSON.stringify(lines)).toContain("owner_confirmed");
    for (const secret of [reference, hash, s.id, s.hash, DIGEST, code, bad]) expect(JSON.stringify(lines)).not.toContain(secret);
  });
});

describe("security: given the session a Confirmation was opened in ends", () => {
  it("when the Owner signs out, then its Confirmations end with it, and another browser's stay", async () => {
    const { f, cookie, reference } = await ready();
    const other = await ownerSession(f);
    const theirs = await open(f, other.cookie);
    await confirm(f, cookie, reference, await codeFor());
    await post(f, "/oauth/grants/sign-out", cookie);
    expect(await use(f, cookie, reference)).toBeNull();
    expect(await rows("owner_confirmations")).toMatchObject([{ session_hash: other.hash }]);
    expect((await show(f, other.cookie, theirs)).status).toBe(200);
  });

  it("when a new session takes its place in that browser, then the old one's Confirmations go", async () => {
    const f = fermata();
    const old = await ownerSession(f, { begun: 5000, seen: 0 });
    await open(f, old.cookie);
    await step(f, `${(await grantsSession(f)).cookie}; ${old.cookie}`, await codeFor());
    expect(await rows("owner_confirmations")).toEqual([]);
  });

  it("when Lockdown turns on, then no code confirms one and no use works, also after the clear", async () => {
    const { f, cookie, reference } = await ready();
    const other = await ownerSession(f);
    const confirmed = await open(f, other.cookie);
    await confirm(f, other.cookie, confirmed, await codeFor());
    later(30);
    await press();
    for (const after of [async () => undefined, clear]) {
      await after();
      expect((await confirm(f, cookie, reference, await codeFor())).status).toBe(403);
      expect(await use(f, other.cookie, confirmed)).toBeNull();
      expect(await tryOpen(f, cookie)).toBeNull();
    }
    expect(await guesses()).toBe(0);
  });

  it("when the switch is turned off, then the page is a 404, nothing is opened, confirmed or used, and no code is counted", async () => {
    const { cookie, reference } = await ready();
    const off = fermata({ OWNER_PAGES: "off" });
    expect((await show(off, cookie, reference)).status).toBe(404);
    expect((await confirm(off, cookie, reference, await codeFor())).status).toBe(404);
    expect(await tryOpen(off, cookie)).toBeNull();
    expect(await use(off, cookie, reference)).toBeNull();
    expect(await guesses()).toBe(0);
    // Sign-out still ends both.
    await post(off, "/oauth/grants/sign-out", cookie);
    expect(await rows("owner_confirmations")).toEqual([]);
  });
});
