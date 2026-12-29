// FER-0019 PRs 2 and 3 (D-441): an Owner code asks for a new authenticator or
// new backup codes, and a code mailed to the Owner makes it, typed in the
// Grants session that asked. "Send it again" and "Cancel" act on that request.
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
const BACKUP = "/oauth/grants/backup-codes";
const INBOX = "/oauth/grants/inbox-code";
const AGAIN = "/oauth/grants/inbox-code/again";
const CANCEL = "/oauth/grants/inbox-code/cancel";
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

/** The two Owner proofs a mailed code makes: its purpose, and the form that asks for it. */
const BOTH = [["authenticator", ASK], ["backup_codes", BACKUP]] as const;
/** Asks for a new authenticator, or for `path`'s, and answers the code the mail brought. */
async function ask(f: F, cookie: string, code?: string, path: string = ASK): Promise<string> {
  const r = await post(f, path, cookie, { code: code ?? (await totp(f)) });
  if (r.status !== 303) throw new Error(`not asked for: ${r.status}`);
  return mailedCode(f);
}
const secretIn = (html: string) => /Setup key: <code>([A-Z2-7 ]+)<\/code>/.exec(html)?.[1]?.replace(/ /g, "") ?? null;
/** A code of the right shape that isn't this one. */
const other = (code: string) => `${code.startsWith("A") ? "B" : "A"}${code.slice(1)}`;
const made = async () => (await rows("owner_totp_enrolments")).length;
const live = async () => (await rows("owner_totp_enrolments")).filter((e) => e["confirmed_at"] !== null).length;
const requests = () => rows("owner_held_requests");
const sets = async () => (await rows("owner_backup_sets")).filter((s) => s["replaced_at"] === null).map((s) => s["set_id"]);
const SHOWN = /\b[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}\b/g;
const OLD_SET = "a".repeat(32);
/** How many of either proof there are: enrolments, and sets made after the fixture's own. */
const proofs = async () => (await made()) + (await rows("owner_backup_sets")).filter((s) => s["set_id"] !== OLD_SET).length;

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

  it("Given the mail can't be sent, or no mail or sender is set up, then the page says so, the request stays open for Send it again, nothing changes, and the old authenticator and backup codes still work", async () => {
    await backupSet();
    for (const [i, over] of [{ SIGN_IN_MAIL: recordingMail({ code: "E_FIXTURE" }) }, { SIGN_IN_MAIL: undefined }, { SIGN_IN_SENDER: undefined }].entries()) {
      const g = owner(over, inMinutes(i));
      const { cookie } = await session(g);
      const r = await post(g, ASK, cookie, { code: await totp(g) });
      expect(r.status).toBe(503);
      const html = await r.text();
      expect(html).toContain("We couldn't send the email with your code, so there is no code to type yet. Nothing has changed: your authenticator and backup codes still work. To get a code, press Send it again.");
      expect(html).toContain(FIELD);
      expect(html).toContain(`action="${AGAIN}"`);
      expect(await made()).toBe(0);
      expect((await requests()).filter((x) => x["used_at"] === null)).toHaveLength(i + 1);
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
    expect(f.mail.sent[0]?.text).toContain("Nothing changes until you type it.");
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
  const facts = { purpose: "authenticator", beganWith: "totp", code: "ABCD-EFGH", at: 1_800_000_000, again: false, country: "US", browser: "Firefox", lockdownOn: false } as const;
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
    expect(await proofs()).toBe(0);
    expect((await requests())[0]?.["tries"]).toBe(0);
    // Under its own purpose it makes backup codes, and still no authenticator.
    expect((await type(f, cookie, code, "backup_codes")).status).toBe(200);
    expect(await made()).toBe(0);
    expect(await sets()).toHaveLength(1);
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
    for (const [i, [purpose, path]] of BOTH.entries()) {
      const seen: string[] = [];
      const f = owner({}, inMinutes(i));
      const { cookie } = await session(f);
      const codes: string[] = [];
      const { lines } = await captured(async () => {
        const asked = await post(f, path, cookie, { code: await totp(f) });
        codes.push(mailedCode(f));
        const sent = await post(f, AGAIN, cookie, { purpose });
        codes.push(mailedCode(f));
        // A binding that fails after it was handed the mail: the answer that says so holds no code either.
        const lost = await post({ ...f, send: owner({ SIGN_IN_MAIL: { send: (m: (typeof f.mail.sent)[number]) => (f.mail.sent.push(m), Promise.reject(new Error("no answer"))) } }, f.clock.now).send }, AGAIN, cookie, { purpose });
        expect(lost.status).toBe(503);
        codes.push(mailedCode(f));
        const waits = await page(f, cookie);
        const code = codes[2] ?? "";
        const wrong = await type(f, cookie, other(code), purpose);
        const right = await type(f, cookie, code, purpose);
        const again = await type(f, cookie, code, purpose);
        for (const r of [asked, sent, lost, wrong, right, again]) seen.push(r.headers.get("location") ?? "", JSON.stringify([...r.headers]));
        seen.push(waits, await lost.text(), await right.text(), await again.text());
        expect(right.status).toBe(200);
      });
      seen.push(JSON.stringify(lines));
      for (const table of ["owner_held_requests", "audit_log", "owner_totp_enrolments", "owner_backup_sets", "owner_backup_codes", "owner_alerts"] as const) seen.push(JSON.stringify(await rows(table)));
      expect(new Set(codes).size).toBe(3);
      for (const text of seen)
        for (const code of codes) {
          expect(text).not.toContain(code);
          expect(text.toUpperCase()).not.toContain(code.replace("-", ""));
        }
    }
  });
});

describe("new backup codes take a code from the Owner's inbox too", () => {
  it("Given a valid Owner code to make new backup codes, when it is entered, then a short code is mailed, the page asks for it and says the old ones will stop, and the old set still works", async () => {
    await backupSet();
    const f = owner();
    const { cookie } = await session(f);
    const r = await post(f, BACKUP, cookie, { code: await totp(f) });
    expect([r.status, r.headers.get("location")]).toEqual([303, "/oauth/grants"]);
    expect(f.mail.sent.map((m) => [m.to, m.subject])).toEqual([[OWNER_EMAIL, "Your code for new backup codes on Example Site (staging)"]]);
    const html = await page(f, cookie);
    expect(html).toContain("You asked for new backup codes.");
    expect(html).toContain("When you finish, your old backup codes stop working and you get new ones.");
    expect(html.match(SHOWN)).toBeNull();
    expect(await sets()).toEqual([OLD_SET]);
    expect(await events()).toContain("owner_backup_set_asked");
    expect(await events()).not.toContain("owner_backup_set_made");
  });

  it("Given that mailed code, when it is typed in the session that asked, then ten new codes are shown once, the old set is replaced, and the Owner is alerted", async () => {
    await backupSet();
    const f = owner();
    const { cookie } = await session(f);
    const r = await type(f, cookie, await ask(f, cookie, undefined, BACKUP), "backup_codes");
    expect([r.status, r.headers.get("cache-control")]).toEqual([200, "no-store"]);
    expect(new Set((await r.text()).match(SHOWN) ?? []).size).toBe(10);
    expect(await sets()).toHaveLength(1);
    expect(await sets()).not.toContain(OLD_SET);
    expect(await events()).toContain("owner_backup_set_made");
    expect(f.mail.sent.map((m) => m.subject)).toContain("New backup codes were made on Example Site (staging)");
    const after = await page(f, cookie);
    expect(after).not.toContain(FIELD);
    expect(after.match(SHOWN)).toBeNull();
  });

  it("security: Given one captured Owner code and a live Grants session, but not the inbox, then no backup codes can be made with them", async () => {
    await backupSet();
    const f = owner();
    const { cookie } = await session(f);
    const code = await totp(f);
    await ask(f, cookie, code, BACKUP);
    for (const typed of [code, "", OLD_BACKUP]) expect((await type(f, cookie, typed, "backup_codes")).status).toBe(400);
    expect((await post(f, BACKUP, cookie, { code })).status).toBe(400);
    expect(await sets()).toEqual([OLD_SET]);
    expect((await requests())[0]?.["tries"]).toBe(0);
  });

  it("security: Given a mailed code for one thing, when it is typed for the other, then nothing is made", async () => {
    for (const [i, [purpose, path]] of BOTH.entries()) {
      const f = owner({}, inMinutes(i));
      const { cookie } = await session(f);
      const code = await ask(f, cookie, undefined, path);
      await refused(await type(f, cookie, code, purpose === "authenticator" ? "backup_codes" : "authenticator"));
      expect((await requests()).at(-1)?.["tries"]).toBe(0);
    }
    expect(await proofs()).toBe(0);
  });

  it("security: Given a request for backup codes, when Lockdown is turned on, the session is signed out, the bootstrap secret changes, or five wrong codes are typed, then its code makes nothing", async () => {
    await backupSet();
    const ends: ((f: F, cookie: string, code: string) => Promise<F>)[] = [
      async (f) => (await press(), f),
      async (f) => (await db.prepare("DELETE FROM grants_sessions").run(), f),
      async (f) => owner({ OWNER_TOTP_SECRET: RESET_SECRET }, f.clock.now),
      async (f, cookie, code) => {
        for (let n = 0; n < 5; n++) await type(f, cookie, other(code), "backup_codes");
        return f;
      },
    ];
    for (const [i, end] of ends.entries()) {
      const f = owner({}, inMinutes(i));
      const { cookie } = await session(f);
      const code = await ask(f, cookie, undefined, BACKUP);
      await refused(await type(await end(f, cookie, code), cookie, code, "backup_codes"));
      expect(await sets()).toEqual([OLD_SET]);
      await clear().catch(() => undefined);
    }
  });

  it("security: Given the right code pressed twice at once, or a press of Lockdown just before the commit, then at most one set is made", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const code = await ask(f, cookie, undefined, BACKUP);
    const got = await Promise.all([type(f, cookie, code, "backup_codes"), type(f, cookie, code, "backup_codes")]);
    expect(got.map((r) => r.status).toSorted()).toEqual([200, 400]);
    expect(await rows("owner_backup_sets")).toHaveLength(1);
    f.clock.now += 30;
    const next = await ask(f, cookie, undefined, BACKUP);
    await refused(await type(owner({ DB: beforeBatch(1, press) }, f.clock.now), cookie, next, "backup_codes"));
    expect(await rows("owner_backup_sets")).toHaveLength(1);
  });

  it("security: Given the safety log can't be written when the mailed code is typed, then no set is made, the old codes still work, and the same code works once it can be", async () => {
    await backupSet();
    const f = owner();
    const { cookie } = await session(f);
    const code = await ask(f, cookie, undefined, BACKUP);
    expect((await type(owner({ SAFETY_LOG: FULL_LOG }, f.clock.now), cookie, code, "backup_codes")).status).toBe(503);
    expect(await sets()).toEqual([OLD_SET]);
    const fresh = await session(f, false);
    expect((await post(f, "/oauth/grants/owner", fresh.cookie, { code: OLD_BACKUP })).headers.getSetCookie().some((c) => c.startsWith(`${GRANTS_COOKIE}=`))).toBe(true);
    expect((await type(f, cookie, code, "backup_codes")).status).toBe(200);
    expect(await sets()).not.toContain(OLD_SET);
  });

  it("Given the key that hashes backup codes is missing by then, then the answer is 503 and no try is counted", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const code = await ask(f, cookie, undefined, BACKUP);
    expect((await type(owner({ OWNER_BACKUP_PEPPER: undefined }, f.clock.now), cookie, code, "backup_codes")).status).toBe(503);
    expect((await requests())[0]?.["tries"]).toBe(0);
    expect(await sets()).toEqual([]);
  });
});

describe("Send it again", () => {
  const again = (f: F, cookie: string, purpose: string) => post(f, AGAIN, cookie, { purpose });

  it("Given an open request, when Send it again is pressed, then a new code is mailed with no new Owner code, only the newest works, and the ten minutes and the tries go on as they were", async () => {
    for (const [i, [purpose, path]] of BOTH.entries()) {
      const f = owner({}, inMinutes(i * 2));
      const { cookie, hash } = await session(f);
      const first = await ask(f, cookie, undefined, path);
      await type(f, cookie, other(first), purpose);
      const mine = async () => (await requests()).find((r) => r["session_hash"] === hash);
      const before = await mine();
      f.clock.now += 90;
      const r = await again(f, cookie, purpose);
      expect([r.status, r.headers.get("location")]).toEqual([303, "/oauth/grants"]);
      const second = mailedCode(f);
      expect(second).not.toBe(first);
      expect(await mine()).toEqual({ ...before, mails: 2, code_hash: expect.not.stringMatching(String(before?.["code_hash"])) as unknown });
      expect(f.mail.sent.at(-1)?.text).toContain("The code in an earlier email no longer works.");
      const times = f.mail.sent.map((m) => [/^ {2}(?:When|First asked): (.+)$/m.exec(m.text)?.[1], /It works until [^,]+/.exec(m.text)?.[0]]);
      expect(times[0]).not.toContain(undefined);
      expect(times[1]).toEqual(times[0]);
      expect(await page(f, cookie)).toContain("You have used 2 of 3 emails. Only the code in the newest one works.");
      const old = await type(f, cookie, first, purpose);
      expect(await old.text()).toContain("You can try 3 more times.");
      expect((await type(f, cookie, second, purpose)).status).toBe(200);
    }
  });

  it("security: Given three mails were sent, also when the presses come at once, then no fourth goes, the button is gone, and the third code works", async () => {
    const f = owner();
    const { cookie } = await session(f);
    await ask(f, cookie);
    expect(await page(f, cookie)).toContain(`<form method="post" action="${AGAIN}" aria-label="Send it again">`);
    const got = await Promise.all(Array.from({ length: 6 }, () => again(f, cookie, "authenticator")));
    expect(got.every((r) => r.status === 303)).toBe(true);
    expect(f.mail.sent).toHaveLength(3);
    expect((await requests())[0]).toMatchObject({ mails: 3, used_at: null });
    const html = await page(f, cookie);
    expect(html).toContain("You have used 3 of 3 emails.");
    expect(html).toContain("To get another email, start again below with a new code.");
    expect(html).not.toContain(`action="${AGAIN}"`);
    // Of the two sent at once, the row holds the later one's code.
    const codes = f.mail.sent.map((m) => /^ {2}Code: (\S+)$/m.exec(m.text)?.[1] ?? "");
    const works = [];
    for (const c of codes) works.push((await type(f, cookie, c)).status);
    expect(works.filter((s) => s === 200)).toHaveLength(1);
    expect(works[0]).toBe(400);
  });

  it("security: Given the request is ten minutes old, then Send it again sends nothing: the first mail's time still counts", async () => {
    const f = owner();
    const { cookie } = await session(f);
    await ask(f, cookie);
    f.clock.now += 300;
    await again(f, cookie, "authenticator");
    const code = mailedCode(f);
    // The session is as old as the request, so this moves the clock for both; the request's own limit is tested above.
    f.clock.now += 300;
    const r = await again(f, cookie, "authenticator");
    expect(f.mail.sent).toHaveLength(2);
    expect((await requests())[0]?.["mails"]).toBe(2);
    expect(r.status).not.toBe(200);
    expect((await type(f, cookie, code)).status).not.toBe(200);
    expect(await made()).toBe(0);
  });

  it("Given another browser presses Send it again, then the second mail says where the button was pressed, never that the request came from there", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const from = (path: string, agent: string, country: string, body: Record<string, string>) =>
      f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin: f.origin, "user-agent": agent }, cf: { country }, body: new URLSearchParams(body).toString() } as RequestInit));
    await from(ASK, "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", "NL", { code: await totp(f) });
    f.clock.now += 120;
    await from(AGAIN, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15", "US", { purpose: "authenticator" });
    const [first, second] = f.mail.sent.map((m) => m.text);
    expect(first).toContain("  From: Firefox, country NL");
    expect(second).toContain("  Send it again was pressed from: Safari, country US");
    expect(second).toContain("The first request may have come from another browser.");
    expect(second).not.toMatch(/^ {2}(From|When):/m);
  });

  it("Given a setup begun with a backup code, then each of its mails says that the old backup codes stop working", async () => {
    await backupSet();
    const f = owner();
    const { cookie } = await session(f);
    await ask(f, cookie, OLD_BACKUP);
    await again(f, cookie, "authenticator");
    const mails = f.mail.sent.filter((m) => m.subject === SUBJECT);
    expect(mails).toHaveLength(2);
    for (const m of mails) expect(m.text).toContain("your old backup codes stop working");
  });

  it("Given a mail that can't be sent again, then the page says so and the request stays open; the older code no longer works, and the next mail's does", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const first = await ask(f, cookie);
    const r = await again(owner({ SIGN_IN_MAIL: recordingMail({ code: "E_FIXTURE" }) }, f.clock.now), cookie, "authenticator");
    expect(r.status).toBe(503);
    expect(await r.text()).toContain("To get a code, press Send it again.");
    expect((await type(f, cookie, first)).status).toBe(400);
    expect((await again(f, cookie, "authenticator")).status).toBe(303);
    expect((await type(f, cookie, mailedCode(f))).status).toBe(200);
  });

  it("Given the third mail can't be sent, then the page says to start again, and offers no fourth", async () => {
    const f = owner();
    const { cookie } = await session(f);
    await ask(f, cookie);
    await again(f, cookie, "authenticator");
    const html = await (await again(owner({ SIGN_IN_MAIL: undefined }, f.clock.now), cookie, "authenticator")).text();
    expect(html).toContain("To get a code, start again below with a new code.");
    expect(html).not.toContain(`action="${AGAIN}"`);
  });
});

describe("Cancel", () => {
  it("Given an open request, when Cancel is pressed, then the emailed code no longer works, nothing is made, and the page says so", async () => {
    for (const [i, [purpose, path]] of BOTH.entries()) {
      const f = owner({}, inMinutes(i));
      const { cookie } = await session(f);
      const code = await ask(f, cookie, undefined, path);
      expect(await page(f, cookie)).toContain(`<form method="post" action="${CANCEL}" aria-label="Cancel">`);
      const r = await post(f, CANCEL, cookie, { purpose });
      expect([r.status, r.headers.get("location")]).toEqual([303, "/oauth/grants?inbox=cancelled"]);
      const html = await (await f.send(new Request(`${f.origin}/oauth/grants?inbox=cancelled`, { headers: { cookie } }))).text();
      expect(html).toContain("Cancelled. The emailed code no longer works, and nothing was made.");
      expect(html).not.toContain(FIELD);
      await refused(await type(f, cookie, code, purpose));
      await refused(await post(f, CANCEL, cookie, { purpose }));
    }
    expect(await proofs()).toBe(0);
  });

  it("Given a request still waits, then no address makes the page say it was cancelled", async () => {
    const f = owner();
    const { cookie } = await session(f);
    await ask(f, cookie);
    const html = await (await f.send(new Request(`${f.origin}/oauth/grants?inbox=cancelled`, { headers: { cookie } }))).text();
    expect(html).toContain(FIELD);
    expect(html).not.toContain("Cancelled.");
  });
});

describe("security: Send it again and Cancel", () => {
  it("Given another session, no session, another purpose, a finished request or a cross-site POST, then no mail goes and the request stays as it was", async () => {
    for (const path of [AGAIN, CANCEL]) {
      const f = owner({}, inMinutes(path === AGAIN ? 0 : 1));
      const { cookie, hash } = await session(f);
      const code = await ask(f, cookie);
      const mine = async () => (await requests()).find((r) => r["session_hash"] === hash);
      const before = await mine();
      const sent = f.mail.sent.length;
      for (const [who, body] of [[(await session(f)).cookie, "authenticator"], [(await session(f, false)).cookie, "authenticator"], ["", "authenticator"], [cookie, "backup_codes"], [cookie, "passkey"], [cookie, ""]] as const) await refused(await post(f, path, who, { purpose: body }));
      expect((await post(f, path, cookie, { purpose: "authenticator" }, "https://elsewhere.example.test")).status).toBe(403);
      expect((await f.send(new Request(`${f.origin}${path}`, { headers: { cookie } }))).status).toBe(405);
      expect(await mine()).toEqual(before);
      expect((await type(f, cookie, code)).status).toBe(200);
      await refused(await post(f, path, cookie, { purpose: "authenticator" }));
      expect(f.mail.sent).toHaveLength(sent);
    }
  });

  it("Given Lockdown was turned on since, then neither does anything", async () => {
    const f = owner();
    const { cookie } = await session(f);
    await ask(f, cookie);
    await press();
    for (const path of [AGAIN, CANCEL]) await refused(await post(f, path, cookie, { purpose: "authenticator" }));
    expect(f.mail.sent).toHaveLength(1);
  });

  it("Given storage can't answer, then each says so with a 503 and no mail goes", async () => {
    const f = owner();
    const { cookie } = await session(f);
    await ask(f, cookie);
    const real = db as unknown as { prepare(q: string): unknown; batch(s: unknown[]): Promise<unknown> };
    for (const [path, fails] of [[AGAIN, "SET mails = mails + 1"], [CANCEL, "UPDATE owner_held_requests SET used_at"]] as const) {
      const DB = { prepare: (q: string) => { if (q.includes(fails)) throw new Error("no answer"); return real.prepare(q); }, batch: (s: unknown[]) => real.batch(s) };
      const g = owner({ DB }, f.clock.now);
      expect((await post(g, path, cookie, { purpose: "authenticator" })).status).toBe(503);
      expect(g.mail.sent).toEqual([]);
    }
    expect((await requests())[0]).toMatchObject({ mails: 1, used_at: null });
  });
});

describe("the open request's page", () => {
  it("Given a form too long to read, then the page asks for the right shape and the request stays open, for the code still works", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const code = await ask(f, cookie);
    const r = await type(f, cookie, "A".repeat(5000));
    expect(r.status).toBe(400);
    const html = await r.text();
    expect(html).toContain('href="#inbox-code"');
    expect(html).not.toContain("AAAAAAAAAAAA");
    expect((await requests())[0]?.["tries"]).toBe(0);
    expect((await type(f, cookie, code)).status).toBe(200);
  });

  it("Given a request someone else may have made, then the page says what to do, also when Lockdown is already on", async () => {
    const f = owner();
    const { cookie } = await session(f);
    await ask(f, cookie);
    const words = "If you didn't ask for this, don't type the code anywhere.";
    const html = await page(f, cookie);
    expect(html).toContain(words);
    expect(html.indexOf(words)).toBeLessThan(html.indexOf('id="inbox-code" name="code"'));
    expect(html).toContain("Press Lockdown below, which also cancels this");
    await press();
    const g = owner({}, f.clock.now + 30);
    const second = await session(g);
    await ask(g, second.cookie);
    const locked = await page(g, second.cookie);
    expect(locked).toContain("Lockdown is already on: press Cancel");
    expect(locked).not.toContain("Press Lockdown below");
  });
});
