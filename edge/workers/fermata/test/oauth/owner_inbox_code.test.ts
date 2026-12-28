// FER-0019 PR 2 (D-441): an Owner code asks for a new authenticator, and a
// code mailed to the Owner makes it, typed in the Grants session that asked.
// On real local D1 and KV, with the mail binding a recording.
import { describe, expect, it } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { inboxCodeMail } from "../../src/domain/owner_grant/inbox_code.ts";
import { grantsPage } from "../../src/shell/grants_view/page.ts";
import { backupCodeHash, ownerBackupKeyFrom } from "../../src/shell/owner_grant/backup.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { FULL_LOG, db, fermataFor, holdClockPerTest, recordingMail, rows } from "./harness.ts";
import { OWNER, beforeBatch, clear, events, hashOf, mailedCode, press, random } from "./owner_harness.ts";

freshStorePerTest();
holdClockPerTest();

// Synthetic secrets and codes for these tests only.
const DEPLOY_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const RESET_SECRET = ["MFRGGZDFMZTWQ2LK", "MFRGGZDFMZTWQ2LK"].join("");
const SEAL_KEY = ["QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNk", "ZWY"].join("");
const OLD_BACKUP = ["ABCD", "EFGH", "JKLM", "NPQR"].join("-");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const ASK = "/oauth/grants/authenticator";
const CONFIRM = "/oauth/grants/authenticator/confirm";
const INBOX = "/oauth/grants/inbox-code";
const ENDED = "<p>That code can't be used any more. Start again.</p>";
const FIELD = `<form method="post" action="${INBOX}" novalidate aria-label="Enter the code we emailed you">`;
const SUBJECT = "Your code for a new authenticator on Example Site (staging)";

type F = ReturnType<typeof fermataFor> & { readonly clock: { now: number } };

function owner(over: Record<string, unknown> = {}, at = Math.floor(Date.now() / 1000)): F {
  const clock = { now: at };
  const f = fermataFor({
    email: OWNER_EMAIL,
    grants: grantsPage({ verify: async () => true, now: () => clock.now, random }),
    over: { OWNER_TOTP_SECRET: DEPLOY_SECRET, OWNER_TOTP_KEY: SEAL_KEY, OWNER_BACKUP_PEPPER: "k".repeat(43), ...over },
  });
  return { ...f, clock };
}

/** The time `n` minutes from now: a used step is never used again, so each round of a test has its own. */
const inMinutes = (n: number) => Math.floor(Date.now() / 1000) + 60 * n;

async function session(f: F, verified = true): Promise<{ cookie: string; hash: string }> {
  const id = random();
  const hash = await hashOf(f, grantsSessionHashInput(id));
  await db.prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, ?4)").bind(hash, OWNER, f.clock.now, verified ? 1 : 0).run();
  return { cookie: `${GRANTS_COOKIE}=${id}`, hash };
}

async function totp(f: F, secret = DEPLOY_SECRET): Promise<string> {
  const bytes = decodeOwnerTotpSecret(secret);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(f.clock.now / 30));
}

const post = (f: F, path: string, cookie: string, body: Record<string, string>, origin = f.origin) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin }, body: new URLSearchParams(body).toString() }));
const page = async (f: F, cookie: string) => (await f.send(new Request(`${f.origin}/oauth/grants`, { redirect: "manual", headers: { cookie } }))).text();
const type = (f: F, cookie: string, code: string, purpose = "authenticator") => post(f, INBOX, cookie, { purpose, code });

/** Asks for a new authenticator, and answers the code the mail brought. */
async function ask(f: F, cookie: string, code?: string): Promise<string> {
  const r = await post(f, ASK, cookie, { code: code ?? (await totp(f)) });
  if (r.status !== 303) throw new Error(`not asked for: ${r.status}`);
  return mailedCode(f);
}
const secretIn = (html: string) => /Setup key: <code>([A-Z2-7 ]+)<\/code>/.exec(html)?.[1]?.replace(/ /g, "") ?? null;
/** A code of the right shape that isn't this one. */
const other = (code: string) => `${code.startsWith("A") ? "B" : "A"}${code.slice(1)}`;
const made = async () => (await rows("owner_totp_enrolments")).length;
const live = async () => (await rows("owner_totp_enrolments")).filter((e) => e["confirmed_at"] !== null).length;
const requests = () => rows("owner_held_requests");

async function backupSet(): Promise<void> {
  const k = await ownerBackupKeyFrom({ OWNER_BACKUP_PEPPER: "k".repeat(43) });
  if (k === null) throw new Error("pepper");
  await db.prepare("INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES (?1, ?2, unixepoch() - 60)").bind("a".repeat(32), OWNER).run();
  await db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) VALUES (?1, ?2)").bind(await backupCodeHash(k, OLD_BACKUP.replace(/-/g, "")), "a".repeat(32)).run();
}

/** The one refusal, the same words and status whatever the reason, and no authenticator made. */
async function refused(r: Response): Promise<void> {
  expect(r.status).toBe(400);
  expect(await r.text()).toContain(ENDED);
}

describe("a new authenticator takes a code from the Owner's inbox", () => {
  it("Given a valid Owner code to set up a new authenticator, when it is entered, then a short code is mailed to the Owner's address, the page asks for it, and nothing new is made or shown yet", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const r = await post(f, ASK, cookie, { code: await totp(f) });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/oauth/grants");
    expect(f.mail.sent.map((m) => [m.to, m.subject])).toEqual([[OWNER_EMAIL, SUBJECT]]);
    const html = await page(f, cookie);
    expect(html).toContain(FIELD);
    expect(html.indexOf("You asked for a new authenticator.")).toBeLessThan(html.indexOf('id="inbox-code" name="code"'));
    expect(html).toContain("<title>Your connections: enter the code we emailed you");
    expect(secretIn(html)).toBeNull();
    expect(await made()).toBe(0);
    expect(await events()).toContain("owner_authenticator_asked");
  });

  it("Given that mailed code, when the Owner types it within ten minutes in the session that asked, then the setup goes on as it did, however its case, spaces and dash are typed", async () => {
    const typed = [(c: string) => c, (c: string) => c.toLowerCase(), (c: string) => ` ${c.replace("-", " ")} `];
    for (const [i, as] of typed.entries()) {
      const f = owner({}, inMinutes(i));
      const { cookie } = await session(f);
      const r = await type(f, cookie, as(await ask(f, cookie)));
      expect(r.status).toBe(200);
      expect(r.headers.get("cache-control")).toBe("no-store");
      const secret = secretIn(await r.text()) ?? "";
      expect(secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(await page(f, cookie)).not.toContain(FIELD);
      f.clock.now += 30;
      if (i === typed.length - 1) expect((await post(f, CONFIRM, cookie, { code: await totp(f, secret) })).status).toBe(200);
    }
  });

  it("Given the mail can't be sent, or no mail or sender is set up, then the page says so, nothing changes, and the old authenticator and backup codes still work", async () => {
    await backupSet();
    for (const [i, over] of [{ SIGN_IN_MAIL: recordingMail({ code: "E_FIXTURE" }) }, { SIGN_IN_MAIL: undefined }, { SIGN_IN_SENDER: undefined }].entries()) {
      const g = owner(over, inMinutes(i));
      const { cookie } = await session(g);
      const r = await post(g, ASK, cookie, { code: await totp(g) });
      expect(r.status).toBe(503);
      const html = await r.text();
      expect(html).toContain("We couldn&#39;t send the email with your code, so nothing has changed");
      expect(html).not.toContain(FIELD);
      expect(await made()).toBe(0);
      expect((await requests()).every((x) => x["used_at"] !== null)).toBe(true);
    }
    // Both still pass the Owner step.
    const f = owner({}, inMinutes(3));
    for (const code of [await totp(f), OLD_BACKUP]) {
      const fresh = await session(f, false);
      const r = await post(f, "/oauth/grants/owner", fresh.cookie, { code });
      expect(r.headers.getSetCookie().some((c) => c.startsWith(`${GRANTS_COOKIE}=`))).toBe(true);
    }
  });

  it("Given the page and the mail, then both say what to do when no mail comes and that nothing has changed yet", async () => {
    const f = owner();
    const { cookie } = await session(f);
    await ask(f, cookie);
    expect(await page(f, cookie)).toContain("If the email doesn't come, look in your spam folder. Nothing has changed yet, and your authenticator and backup codes still work.");
    expect(f.mail.sent[0]?.text).toContain("Until then nothing has changed.");
  });

  it("Given the mail never came, when the Owner starts again with a new code, then the newer mail's code works and the older one's doesn't", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const first = await ask(f, cookie);
    f.clock.now += 30;
    const second = await ask(f, cookie);
    expect((await type(f, cookie, first)).status).toBe(400);
    expect((await type(f, cookie, second)).status).toBe(200);
  });
});

describe("the mail", () => {
  const facts = { purpose: "authenticator", beganWith: "totp", code: "ABCD-EFGH", at: 1_800_000_000, country: "US", browser: "Firefox", lockdownOn: false } as const;
  const mail = (over: Partial<Parameters<typeof inboxCodeMail>[0]["facts"]> = {}, more: Record<string, string> = {}) =>
    inboxCodeMail({ to: "owner@example.test", from: "signin@example.test", siteName: "Example Site", environment: "staging", ...more, facts: { ...facts, ...over } });

  it("Given the mail, then it says what was asked for and, above the code, what to do if the Owner didn't ask, and that whoever has the code can make their own lasting way in", () => {
    const text = mail()?.text ?? "";
    const code = text.indexOf("ABCD-EFGH");
    for (const words of ["Someone asked for a new authenticator", "From: Firefox, country US", "If you didn't ask for this, don't type this code anywhere.", "Press Lockdown on your connections page (/oauth/grants)", "Whoever has this code can make their own way in as you, and it keeps working.", "No other page asks for it."]) {
      expect(text).toContain(words);
      expect(text.indexOf(words)).toBeLessThan(code);
    }
    expect(text).not.toContain("old backup codes");
  });

  it("Given a setup begun with a backup code, or new backup codes, then it also says that the old backup codes stop working", () => {
    expect(mail({ beganWith: "backup" })?.text).toContain("your old backup codes stop working");
    expect(mail({ purpose: "backup_codes" })?.text).toContain("your old backup codes stop working");
  });

  it("Given Lockdown is already on, then the mail says so instead of telling the Owner to press it", async () => {
    expect(mail({ lockdownOn: true })?.text).toContain("Lockdown is already on.");
    expect(mail({ lockdownOn: true })?.text).not.toContain("Press Lockdown");
    await press();
    const f = owner();
    await ask(f, (await session(f)).cookie);
    expect(f.mail.sent[0]?.text).toContain("Lockdown is already on.");
    await clear();
    const g = owner({}, f.clock.now + 30);
    await ask(g, (await session(g)).cookie);
    expect(g.mail.sent[0]?.text).toContain("Press Lockdown");
  });

  it("security: Given the mail, then it holds no link and no host, and its subject doesn't hold the code", () => {
    const m = mail({ lockdownOn: true });
    expect(m?.text).not.toMatch(/https?:|www\.|\.test/);
    expect(m?.subject).not.toContain("ABCD");
  });

  it("security: Given a part with a line break, or a recipient that isn't an address, then there is no mail", () => {
    expect(mail({ browser: "x\r\nBcc: a@example.test" })).toBeNull();
    expect(mail({}, { siteName: "x\ny" })).toBeNull();
    expect(mail({}, { to: "nobody" })).toBeNull();
  });
});

describe("security: the mailed code", () => {
  it("Given one captured Owner code and a live Grants session, but not the inbox, then no authenticator can be made with them", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const code = await totp(f);
    await ask(f, cookie, code);
    expect((await type(f, cookie, code)).status).toBe(400);
    expect((await type(f, cookie, "")).status).toBe(400);
    expect((await post(f, CONFIRM, cookie, { code })).status).toBe(303);
    expect(await made()).toBe(0);
    // Another kind of code's shape counted no try.
    expect((await requests())[0]?.["tries"]).toBe(0);
  });

  it("Given a mailed code typed in another session, signed out, used before, older than ten minutes or for another purpose, then nothing is made and the answer is the same for each", async () => {
    const f = owner();
    const mine = await session(f);
    const answers: string[] = [];
    const say = async (r: Response) => {
      expect(r.status).toBe(400);
      answers.push(await r.text());
    };
    const code = await ask(f, mine.cookie);
    await say(await type(f, (await session(f)).cookie, code));
    await say(await type(f, (await session(f, false)).cookie, code));
    await say(await type(f, "", code));
    await say(await type(f, mine.cookie, code, "backup_codes"));
    await say(await type(f, mine.cookie, code, "passkey"));
    await say(await post(f, INBOX, mine.cookie, { code }));
    expect(await made()).toBe(0);
    expect((await type(f, mine.cookie, code)).status).toBe(200);
    await say(await type(f, mine.cookie, code));
    expect(await made()).toBe(1);
    f.clock.now += 30;
    const late = await ask(f, mine.cookie);
    // Ten minutes on, in a session of its own: the next test keeps the session.
    const old = owner({}, f.clock.now);
    old.clock.now += 600;
    await db.prepare("DELETE FROM grants_sessions").run();
    const id = random();
    await db.prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, 1)").bind(await hashOf(old, grantsSessionHashInput(id)), OWNER, old.clock.now).run();
    await say(await type(old, `${GRANTS_COOKIE}=${id}`, late));
    expect(await made()).toBe(1);
    expect(new Set(answers).size).toBe(1);
    expect(answers[0]).toContain(ENDED);
  });

  it("Given a request ten minutes old in a session that is still live, then its code makes nothing, and a second before it does", async () => {
    for (const [i, [age, status]] of ([[600, 400], [599, 200]] as const).entries()) {
      const f = owner({}, inMinutes(i));
      const { cookie, hash } = await session(f);
      await ask(f, cookie);
      // The same request, asked for `age` seconds ago: its time is fixed, so it is put there again.
      const row = (await requests()).find((r) => r["session_hash"] === hash) ?? {};
      await db.prepare("DELETE FROM owner_held_requests").run();
      await db
        .prepare("INSERT INTO owner_held_requests (request_id, code_hash, owner_subject, session_hash, purpose, began_with, replaces_fp, lockdown_mark, created_at) VALUES (?1, ?2, ?3, ?4, 'authenticator', 'totp', ?5, 0, ?6)")
        .bind(row["request_id"], row["code_hash"], OWNER, hash, row["replaces_fp"], f.clock.now - age)
        .run();
      expect((await type(f, cookie, mailedCode(f))).status).toBe(status);
    }
  });

  it("Given five wrong inbox codes for one request, also at the same moment, then the request is over and the right code no longer works", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const code = await ask(f, cookie);
    const first = await type(f, cookie, other(code));
    expect(first.status).toBe(400);
    const html = await first.text();
    expect(html).toContain("You can try 4 more times.");
    expect(html).toContain('href="#inbox-code"');
    await Promise.all(Array.from({ length: 10 }, () => type(f, cookie, other(code))));
    expect((await requests())[0]).toMatchObject({ tries: 5 });
    await refused(await type(f, cookie, code));
    expect(await made()).toBe(0);
    expect((await events()).filter((e) => e === "owner_inbox_code_failed")).toHaveLength(1);
    // And none of them counts against the Owner code's hourly budget.
    expect(await rows("owner_code_failures")).toEqual([]);
  });

  it("Given four wrong codes and then the right one, then the fifth try works", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const code = await ask(f, cookie);
    for (let i = 0; i < 4; i++) expect(await (await type(f, cookie, other(code))).text()).toContain(i === 3 ? "You can try once more." : `You can try ${4 - i} more times.`);
    expect((await type(f, cookie, code)).status).toBe(200);
  });

  it("Given an open request, when Lockdown is turned on, from the page or the terminal, then it never works again, also after Lockdown is off", async () => {
    for (const [i, after] of [async () => undefined, clear].entries()) {
      const f = owner({}, inMinutes(i));
      const { cookie } = await session(f);
      const code = await ask(f, cookie);
      await press();
      await after();
      await refused(await type(f, cookie, code));
      expect(await page(f, cookie)).not.toContain(FIELD);
      await clear().catch(() => undefined);
    }
    expect(await made()).toBe(0);
    // The page's own button writes the same row, with the Owner's code.
    const f = owner({}, inMinutes(2));
    const { cookie } = await session(f);
    const code = await ask(f, cookie);
    f.clock.now += 30;
    expect((await post(f, "/oauth/grants/lockdown", cookie, { state: "on", code: await totp(f) })).headers.get("location")).toContain("lockdown=on");
    const again = await session(f);
    await refused(await type(f, cookie, code));
    await refused(await type(f, again.cookie, code));
    expect(await made()).toBe(0);
  });

  it("Given an authenticator setup not yet confirmed, when Lockdown is turned on, then it never works again, also after Lockdown is off, and also when the press lands just before the commit", async () => {
    for (const [i, when] of (["before", "cleared", "racing"] as const).entries()) {
      const f = owner({}, inMinutes(i));
      const { cookie } = await session(f);
      const secret = secretIn(await (await type(f, cookie, await ask(f, cookie))).text()) ?? "";
      f.clock.now += 30;
      if (when !== "racing") await press();
      if (when === "cleared") await clear();
      // The confirm's first batch reserves the guess and its second commits.
      const g = when === "racing" ? { ...f, send: owner({ DB: beforeBatch(2, press) }, f.clock.now).send } : f;
      const r = await post(g, CONFIRM, cookie, { code: await totp(f, secret) });
      expect(r.status).toBe(when === "racing" ? 503 : 400);
      if (when !== "racing") expect(await r.text()).toContain("That setup can&#39;t be finished any more.");
      expect(await live()).toBe(0);
      expect(await events()).not.toContain("owner_totp_enrolled");
      await clear().catch(() => undefined);
    }
  });

  it("Given a request and a setup begun during Lockdown, then they work, and still after it is cleared", async () => {
    await press();
    const f = owner();
    const { cookie } = await session(f);
    const code = await ask(f, cookie);
    await clear();
    const secret = secretIn(await (await type(f, cookie, code)).text()) ?? "";
    f.clock.now += 30;
    expect((await post(f, CONFIRM, cookie, { code: await totp(f, secret) })).status).toBe(200);
  });

  it("Given a Pending enrolment that no request made, then confirming it is refused and no code is counted", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const secret = secretIn(await (await type(f, cookie, await ask(f, cookie))).text()) ?? "";
    await db.prepare("DELETE FROM owner_held_requests").run();
    f.clock.now += 30;
    const r = await post(f, CONFIRM, cookie, { code: await totp(f, secret) });
    expect(r.status).toBe(400);
    expect(await live()).toBe(0);
    expect(await rows("owner_code_failures")).toEqual([]);
  });

  it("Given a request that was waiting when the bootstrap secret changed, then its code makes nothing", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const code = await ask(f, cookie);
    const after = owner({ OWNER_TOTP_SECRET: RESET_SECRET }, f.clock.now);
    await refused(await type(after, cookie, code));
    expect(await page(after, cookie)).not.toContain(FIELD);
    expect(await made()).toBe(0);
  });

  it("Given two sessions that each wait, when one makes a new authenticator, then the other's code makes nothing", async () => {
    const f = owner();
    const [one, two] = [await session(f), await session(f)];
    const waiting = await ask(f, one.cookie);
    f.clock.now += 30;
    expect((await type(f, two.cookie, await ask(f, two.cookie))).status).toBe(200);
    await refused(await type(f, one.cookie, waiting));
    expect(await made()).toBe(1);
  });

  it("Given the right code pressed twice at once, then one authenticator setup is made", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const code = await ask(f, cookie);
    const got = await Promise.all([type(f, cookie, code), type(f, cookie, code)]);
    expect(got.map((r) => r.status).toSorted()).toEqual([200, 400]);
    expect(await made()).toBe(1);
  });

  it("Given a sign-out or a press that lands just before the commit, then nothing is made", async () => {
    for (const [i, before] of [() => db.prepare("DELETE FROM grants_sessions").run(), press].entries()) {
      const f = owner({}, inMinutes(i));
      const { cookie } = await session(f);
      const code = await ask(f, cookie);
      const g = owner({ DB: beforeBatch(1, before) }, f.clock.now);
      await refused(await type(g, cookie, code));
      expect(await made()).toBe(0);
      await clear().catch(() => undefined);
    }
  });

  it("Given a stored request for new backup codes, then its code can't make an authenticator, and none of its tries is counted", async () => {
    const f = owner();
    const { cookie, hash } = await session(f);
    const code = await ask(f, cookie);
    const row = (await requests())[0] ?? {};
    await db.prepare("DELETE FROM owner_held_requests").run();
    await db
      .prepare("INSERT INTO owner_held_requests (request_id, code_hash, owner_subject, session_hash, purpose, began_with, replaces_fp, lockdown_mark, created_at) VALUES (?1, ?2, ?3, ?4, 'backup_codes', 'totp', ?5, 0, ?6)")
      .bind(row["request_id"], row["code_hash"], OWNER, hash, row["replaces_fp"], f.clock.now)
      .run();
    await refused(await type(f, cookie, code));
    await refused(await type(f, cookie, code, "backup_codes"));
    expect(await made()).toBe(0);
    expect(await rows("owner_backup_sets")).toEqual([]);
    expect((await requests())[0]?.["tries"]).toBe(0);
  });

  it("Given a stored request with a purpose nobody lists, then its code is refused, and the page still opens so the Owner can start again", async () => {
    const f = owner();
    const { cookie, hash } = await session(f);
    await db
      .prepare("INSERT INTO owner_held_requests (request_id, code_hash, owner_subject, session_hash, purpose, began_with, replaces_fp, lockdown_mark, created_at) VALUES (?1, ?2, ?3, ?4, 'passkey', 'totp', ?2, 0, ?5)")
      .bind("b".repeat(32), "c".repeat(64), OWNER, hash, f.clock.now)
      .run();
    await refused(await type(f, cookie, "ABCD-EFGH"));
    expect(await page(f, cookie)).toContain(`action="${ASK}"`);
    expect((await type(f, cookie, await ask(f, cookie))).status).toBe(200);
  });

  it("Given Fermata's storage can't answer at any step, then nothing is made", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const code = await ask(f, cookie);
    const real = db as unknown as { prepare(q: string): unknown; batch(s: unknown[]): Promise<unknown> };
    for (const fails of ["FROM owner_held_requests WHERE session_hash", "SET tries = tries + 1"]) {
      const DB = { prepare: (q: string) => { if (q.includes(fails)) throw new Error("no answer"); return real.prepare(q); }, batch: (s: unknown[]) => real.batch(s) };
      expect((await type(owner({ DB }, f.clock.now), cookie, code)).status).toBe(503);
    }
    const DB = { prepare: (q: string) => real.prepare(q), batch: () => Promise.reject(new Error("no answer")) };
    expect((await type(owner({ DB }, f.clock.now), cookie, code)).status).toBe(503);
    expect(await made()).toBe(0);
  });

  it("Given the safety log can't be written, when a backup code asks, then no code is spent, no request is stored and no mail is sent", async () => {
    await backupSet();
    const f = owner({ SAFETY_LOG: FULL_LOG });
    expect((await post(f, ASK, (await session(f)).cookie, { code: OLD_BACKUP })).status).toBe(503);
    expect((await rows("owner_backup_codes"))[0]?.["spent_at"]).toBeNull();
    expect(await requests()).toEqual([]);
    expect(f.mail.sent).toEqual([]);
  });

  it("Given a cross-site POST, then it is refused and no try is counted", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const code = await ask(f, cookie);
    expect((await post(f, INBOX, cookie, { purpose: "authenticator", code }, "https://elsewhere.example.test")).status).toBe(403);
    expect((await requests())[0]?.["tries"]).toBe(0);
  });

  it("Given the whole flow, then the code is in no address, Location header, log line, stored row or Audit entry, and a D1 export holds only a keyed hash of it", async () => {
    const seen: string[] = [];
    const f = owner();
    const { cookie } = await session(f);
    let code = "";
    const { lines } = await captured(async () => {
      const asked = await post(f, ASK, cookie, { code: await totp(f) });
      code = mailedCode(f);
      const wrong = await type(f, cookie, other(code));
      const right = await type(f, cookie, code);
      const again = await type(f, cookie, code);
      for (const r of [asked, wrong, right, again]) seen.push(r.headers.get("location") ?? "", JSON.stringify([...r.headers]));
      for (const r of [right, again]) seen.push(await r.text());
    });
    seen.push(JSON.stringify(lines), JSON.stringify(await requests()), JSON.stringify(await rows("audit_log")), JSON.stringify(await rows("owner_totp_enrolments")));
    expect(code).not.toBe("");
    for (const text of seen) {
      expect(text).not.toContain(code);
      expect(text.toUpperCase()).not.toContain(code.replace("-", ""));
    }
  });
});
