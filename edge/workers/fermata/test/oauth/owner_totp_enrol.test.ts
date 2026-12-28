// FER-0012 PR 2b (D-374): the verified Owner sets up a new authenticator on
// the Grants page. A fresh Owner code starts a Pending enrolment and shows
// its secret once (QR, text, otpauth link, no-store); a code from the new
// secret within 10 minutes makes it Live in one batch, the old secret stops
// working, the Owner is emailed at once, and a setup begun with a backup
// code replaces the backup set. One hourly budget and lockout for every
// Owner code. On real local D1 and KV.
import { describe, expect, it } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { OWNER_COOKIE, ownerSessionHashInput } from "../../src/domain/grants_view/owner_session.ts";
import { base32 } from "../../src/domain/owner_grant/enrolment.ts";
import { grantsPage } from "../../src/shell/grants_view/page.ts";
import { backupCodeHash, ownerBackupKeyFrom } from "../../src/shell/owner_grant/backup.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { confirmEnrolment } from "../../src/shell/storage/index.ts";
import { LIFETIMES, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { mailedCode } from "./owner_harness.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor, holdClockPerTest, rows } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// Synthetic secrets, keys and codes for these tests only, never anyone's.
const DEPLOY_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const SEAL_KEY = ["QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNk", "ZWY"].join("");
const PEPPER = "k".repeat(43);
const OLD_BACKUP = ["ABCD", "EFGH", "JKLM", "NPQR"].join("-");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;
const VISITOR = "v".repeat(43);
const START = "/oauth/grants/authenticator";
const CONFIRM = "/oauth/grants/authenticator/confirm";
const INBOX = "/oauth/grants/inbox-code";
const SHOWN = /\b[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}\b/g;
const FIRST_RUN = "Your authenticator is the one the setup script gave you. If you lose it, sign in, enter a backup code below and set up a new one here.";
// Grants sessions that outlive the 10 minutes (the fixture's own lifetime is shorter), within D-240's bounds.
const LONG_SESSIONS = { FERMATA_LIFETIMES: JSON.stringify({ ...LIFETIMES, sign_in_link: 900 }) };
const EXPIRED = "That setup took longer than 10 minutes and was cancelled. Start again with a new code.";

type F = ReturnType<typeof fermataFor>;

type G = F & { readonly clock: { now: number } };

/**
 * A Fermata whose Grants page reads `clock.now`: a test moves it a step (30
 * s) on after a start, as a person waits for the new app's next code, or
 * past the 10 minutes.
 */
function owner(over: Record<string, unknown> = {}, startAt = Math.floor(Date.now() / 1000)): G {
  const clock = { now: startAt };
  const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const f = fermataFor({
    email: OWNER_EMAIL,
    grants: grantsPage({ verify: async () => true, now: () => clock.now, random }),
    over: { OWNER_TOTP_SECRET: DEPLOY_SECRET, OWNER_TOTP_KEY: SEAL_KEY, OWNER_BACKUP_PEPPER: PEPPER, ...over },
  });
  return { ...f, clock };
}

/** The code of `secret` at the Fermata's clock, `offset` steps on. */
const codeNow = (f: G, secret: string, offset = 0) => codeOf(secret, offset, f.clock.now);

async function codeOf(secret: string, offset = 0, at = Date.now() / 1000): Promise<string> {
  const bytes = decodeOwnerTotpSecret(secret);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(at / 30) + offset);
}

/** A live Grants session for subjectId, verified at the Owner step when asked: its cookie and its keyed hash. */
async function session(f: F, subjectId = OWNER, verified = true): Promise<{ cookie: string; hash: string }> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const hash = await keyedHash(p.key, grantsSessionHashInput(id));
  // Made at the Fermata's clock: a wall-clock start a second past it reads as not yet live, and the Owner step then counts nothing.
  const at = "clock" in f ? (f as G).clock.now : Math.floor(Date.now() / 1000);
  await db.prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, ?4)").bind(hash, subjectId, at, verified ? 1 : 0).run();
  return { cookie: `${GRANTS_COOKIE}=${id}`, hash };
}

const form = (f: F, path: string, cookie: string, body: Record<string, string>, headers: Record<string, string> = { origin: f.origin }) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie, ...headers }, body: new URLSearchParams(body).toString() }));
const start = (f: F, cookie: string, code: string, headers?: Record<string, string>) => form(f, START, cookie, { code }, headers);
/** Asks with an Owner code, then types the code from the newest mail (FER-0019): the answer that shows the setup. */
async function begin(f: F, cookie: string, code: string): Promise<Response> {
  const asked = await start(f, cookie, code);
  if (asked.status !== 303) throw new Error(`not asked for: ${asked.status}`);
  return form(f, INBOX, cookie, { purpose: "authenticator", code: mailedCode(f) });
}
const confirm = (f: F, cookie: string, code: string, extra: Record<string, string> = {}, headers?: Record<string, string>) => form(f, CONFIRM, cookie, { code, ...extra }, headers);
const page = async (f: F, cookie: string) => (await f.send(new Request(`${f.origin}/oauth/grants`, { redirect: "manual", headers: { cookie } }))).text();

/** The setup key the enrol page shows, ungrouped, or null. */
const keyOn = (html: string): string | null => /Setup key: <code>([A-Z2-7 ]+)<\/code>/.exec(html)?.[1]?.replace(/ /g, "") ?? null;

/** Starts a setup with a deploy code and the mailed one: the page and its key. */
async function started(f: G, cookie: string): Promise<{ html: string; secret: string }> {
  const html = await (await begin(f, cookie, await codeNow(f, DEPLOY_SECRET))).text();
  const secret = keyOn(html);
  if (secret === null) throw new Error("no setup key shown");
  return { html, secret };
}

/** A step later, the new app's code confirms. */
async function confirmed(f: G, cookie: string, secret: string, extra: Record<string, string> = {}): Promise<Response> {
  f.clock.now += 30;
  return confirm(f, cookie, await codeNow(f, secret), extra);
}

/** Whether `code` passes the Owner step on a fresh unverified session. */
async function stepPasses(f: G, code: string): Promise<boolean> {
  const { cookie } = await session(f, OWNER, false);
  return (await form(f, "/oauth/grants/owner", cookie, { code })).status === 303;
}

const enrolments = async () => (await rows("owner_totp_enrolments")).map((r) => ({ began: r["began_with"], confirmed: r["confirmed_at"] !== null, replaced: r["replaced_at"] !== null, ref: r["session_ref"] }));
const failures = async () => (await rows("owner_code_failures")).length;
const events = async () => (await rows("audit_log")).map((e) => e["event"]);

async function oldBackupSet(): Promise<void> {
  const k = await ownerBackupKeyFrom({ OWNER_BACKUP_PEPPER: PEPPER });
  if (k === null) throw new Error("pepper");
  await db.prepare("INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES (?1, ?2, unixepoch() - 60)").bind("a".repeat(32), OWNER).run();
  await db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) VALUES (?1, ?2)").bind(await backupCodeHash(k, OLD_BACKUP.replace(/-/g, "")), "a".repeat(32)).run();
}

describe("the Authenticator panel", () => {
  it("Given no Authenticator enrolment, when the verified Owner opens the Grants page, then the Authenticator panel says the first-run text", async () => {
    const f = owner();
    const html = await page(f, (await session(f)).cookie);
    expect(html).toContain(FIRST_RUN);
    expect(html).toContain(`<form method="post" action="${START}" novalidate aria-label="Set up a new authenticator">`);
  });

  it("Given a Live enrolment, when the Owner opens the Grants page, then the panel says when it was set up", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    expect((await confirmed(f, cookie, secret)).status).toBe(200);
    const html = await page(f, cookie);
    expect(html).toMatch(/Your authenticator was set up here on \d{1,2} [A-Z][a-z]+ \d{4} at \d\d:\d\d UTC\./);
    expect(html).not.toContain(FIRST_RUN);
  });

  it("before the Owner step, or for a Visitor, then there is no Authenticator panel", async () => {
    const f = owner();
    expect(await page(f, (await session(f, OWNER, false)).cookie)).not.toContain(START);
    expect(await page(f, (await session(f, VISITOR)).cookie)).not.toContain(START);
  });
});

describe("setting up a new authenticator", () => {
  it("Given the verified Owner, when he enters an Owner code under Set up a new authenticator and then the mailed code, then a Pending enrolment is made and the page shows its QR, text and otpauth link once", async () => {
    const f = owner();
    const { cookie, hash } = await session(f);
    const r = await begin(f, cookie, await codeOf(DEPLOY_SECRET));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const html = await r.text();
    const secret = keyOn(html);
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(html).toContain('<svg role="img" aria-label="QR code for your authenticator app"');
    expect(html).toContain(`href="otpauth://totp/Example%20Site:Owner?secret=${secret}&amp;issuer=Example%20Site&amp;algorithm=SHA1&amp;digits=6&amp;period=30"`);
    expect(html).toContain(`<form method="post" action="${CONFIRM}" novalidate aria-label="Confirm your new authenticator">`);
    expect(await enrolments()).toEqual([{ began: "totp", confirmed: false, replaced: false, ref: hash }]);
    // Shown once: the Grants page never shows it again.
    expect(await page(f, cookie)).not.toContain(secret);
  });

  it("Given a Pending enrolment, when a code from it is entered within 10 minutes, then it becomes Live, the old secret stops working, owner_totp_enrolled is logged and the Owner is emailed at once", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    const r = await confirmed(f, cookie, secret);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const done = await r.text();
    expect(done).toContain("Your new authenticator is set up. Codes from the old one no longer work.");
    expect(done.match(SHOWN)).toBeNull();
    expect(await enrolments()).toEqual([expect.objectContaining({ confirmed: true, replaced: false })]);
    expect(await events()).toContain("owner_totp_enrolled");
    const m = f.mail.sent.find((x) => x.subject === "A new authenticator was set up on Example Site (staging)");
    expect(m?.to).toBe(OWNER_EMAIL);
    expect(m?.text).not.toContain("backup codes no longer work");
    f.clock.now += 30;
    expect(await stepPasses(f, await codeNow(f, DEPLOY_SECRET))).toBe(false);
    expect(await stepPasses(f, await codeNow(f, secret))).toBe(true);
  });

  it("and a second setup replaces the first: one Live enrolment, and only the newest secret works", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const first = (await started(f, cookie)).secret;
    await confirmed(f, cookie, first);
    f.clock.now += 30;
    const second = keyOn(await (await begin(f, cookie, await codeNow(f, first))).text()) ?? "";
    expect((await confirmed(f, cookie, second)).status).toBe(200);
    f.clock.now += 30;
    expect(await stepPasses(f, await codeNow(f, first))).toBe(false);
    const e = await enrolments();
    expect(e.filter((x) => x.confirmed && !x.replaced)).toHaveLength(1);
    expect(e.filter((x) => x.replaced)).toHaveLength(1);
    f.clock.now += 30;
    expect(await stepPasses(f, await codeNow(f, second))).toBe(true);
  });

  it("Given a Pending enrolment, when a wrong code is entered, then it is refused, counted toward the lockout, and the secret is not shown again", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    f.clock.now += 30;
    const wrong = (await codeNow(f, secret)) === "000000" ? "000001" : "000000";
    const r = await confirm(f, cookie, wrong);
    expect(r.status).toBe(400);
    const html = await r.text();
    expect(html).toContain('<a href="#confirm-code">');
    expect(html).toContain(`value="${wrong}"`);
    expect(html).not.toContain(secret);
    expect(html).not.toContain("<svg");
    expect(await failures()).toBe(1);
    expect(await enrolments()).toEqual([expect.objectContaining({ confirmed: false })]);
  });

  it("when the app's code is from the same 30 seconds as the code that started it, then the page says to wait and nothing is counted", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    const r = await confirm(f, cookie, await codeNow(f, secret));
    expect(r.status).toBe(409);
    expect(await r.text()).toContain("Wait for it to change, then enter the new one. Nothing was counted.");
    expect(await failures()).toBe(0);
    expect((await confirmed(f, cookie, secret)).status).toBe(200);
  });

  it("Given a Pending enrolment older than 10 minutes, when its code is entered, then nothing changes and the page says the expired text", async () => {
    const f = owner(LONG_SESSIONS);
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    f.clock.now += 600;
    const r = await confirm(f, cookie, await codeNow(f, secret));
    expect(r.status).toBe(400);
    expect(await r.text()).toContain(EXPIRED);
    expect(await enrolments()).toEqual([expect.objectContaining({ confirmed: false })]);
    expect(await failures()).toBe(0);
    expect(await events()).not.toContain("owner_totp_enrolled");
  });

  it("when the bootstrap reset changes the deploy secret between start and confirm, then nothing goes Live and the page says the expired text", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    // The reset's deploy: a new isolate with the new secret, the same D1 and Grants session.
    const after = owner({ OWNER_TOTP_SECRET: ["MFRGGZDFMZTWQ2LK", "MFRGGZDFMZTWQ2LK"].join("") }, f.clock.now + 30);
    const r = await confirm(after, cookie, await codeNow(after, secret));
    expect(r.status).toBe(400);
    expect(await r.text()).toContain(EXPIRED);
    expect(await enrolments()).toEqual([expect.objectContaining({ confirmed: false })]);
    expect(await failures()).toBe(0);
    expect(await events()).not.toContain("owner_totp_enrolled");
  });

  it("when the deploy secret is gone between start and confirm, then nothing goes Live and the page says it is unavailable", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    // A deploy without OWNER_TOTP_SECRET: a new isolate, the same D1 and Grants session.
    const after = owner({ OWNER_TOTP_SECRET: undefined }, f.clock.now + 30);
    const r = await confirm(after, cookie, await codeNow(after, secret));
    expect(r.status).toBe(503);
    const html = await r.text();
    expect(html).toContain("Setting up a new authenticator isn&#39;t available right now.");
    expect(html).not.toContain(EXPIRED);
    expect(await enrolments()).toEqual([expect.objectContaining({ confirmed: false })]);
    expect(await failures()).toBe(0);
    expect(await events()).not.toContain("owner_totp_enrolled");
  });

  it("at 599 seconds it still confirms", async () => {
    const f = owner(LONG_SESSIONS);
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    f.clock.now += 599;
    expect((await confirm(f, cookie, await codeNow(f, secret))).status).toBe(200);
  });

  it("Given the enrolment began with a backup code, when it is confirmed, then the backup set is replaced, the ten new codes are shown once, and the page and the email say the old codes stopped working", async () => {
    await oldBackupSet();
    const f = owner();
    const { cookie } = await session(f);
    const secret = keyOn(await (await begin(f, cookie, OLD_BACKUP)).text()) ?? "";
    expect(await enrolments()).toEqual([expect.objectContaining({ began: "backup" })]);
    // Begun with a backup code: no step was spent, so the app's code now confirms.
    const done = await (await confirm(f, cookie, await codeNow(f, secret))).text();
    expect(done).toContain("The old backup codes no longer work.");
    expect([...new Set(done.match(SHOWN) ?? [])]).toHaveLength(10);
    const sets = await rows("owner_backup_sets");
    expect(sets.filter((s) => s["replaced_at"] === null)).toHaveLength(1);
    expect(sets.find((s) => s["set_id"] === "a".repeat(32))?.["replaced_at"]).not.toBeNull();
    expect(await events()).toEqual(expect.arrayContaining(["owner_backup_code_used", "owner_totp_enrolled", "owner_backup_set_made"]));
    const m = f.mail.sent.find((x) => x.subject === "A new authenticator was set up on Example Site (staging)");
    expect(m?.text).toContain("The old backup codes no longer work.");
  });

  it("Given Lockdown is on, when the Owner re-enrols, then it succeeds and no Grant or token is issued", async () => {
    await db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'cli')").run();
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    expect((await confirmed(f, cookie, secret)).status).toBe(200);
    expect(await events()).not.toContain("granted");
    expect((await rows("lockdown_events")).map((r) => r["state"])).toEqual(["on"]);
  });

  it("Given OWNER_TOTP_KEY is absent, when re-enrolment starts, then the page says it is unavailable and nothing changes", async () => {
    for (const key of [undefined, "short"]) {
      const f = owner({ OWNER_TOTP_KEY: key });
      const r = await start(f, (await session(f)).cookie, await codeOf(DEPLOY_SECRET));
      expect(r.status).toBe(503);
      expect(await r.text()).toContain("Setting up a new authenticator isn&#39;t available right now.");
    }
    expect(await rows("owner_totp_enrolments")).toEqual([]);
    expect(await failures()).toBe(0);
    expect(await rows("owner_totp_state")).toEqual([]);
  });
});

describe("security: re-enrolment", () => {
  it("Given an attacker holding only the Owner's open Grants page session, when they try to re-enrol the authenticator, then nothing changes without a fresh Owner code", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const r = await start(f, cookie, "");
    expect(r.status).toBe(400);
    expect(keyOn(await r.text())).toBeNull();
    expect(await rows("owner_totp_enrolments")).toEqual([]);
  });

  it("Given a cross-site POST to either re-enrolment route, then it is refused and nothing is written", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const elsewhere = { origin: "https://elsewhere.example.test" };
    expect((await start(f, cookie, await codeOf(DEPLOY_SECRET), elsewhere)).status).toBe(403);
    const { secret } = await started(f, cookie);
    f.clock.now += 30;
    expect((await confirm(f, cookie, await codeNow(f, secret), {}, elsewhere)).status).toBe(403);
    expect(await enrolments()).toEqual([expect.objectContaining({ confirmed: false })]);
  });

  it("when the session isn't the verified Owner's, there is none, or it is a GET, then nothing is started and nothing is counted", async () => {
    const f = owner();
    const code = await codeOf(DEPLOY_SECRET);
    for (const r of [
      await start(f, (await session(f, OWNER, false)).cookie, code),
      await start(f, (await session(f, VISITOR)).cookie, code),
      await start(f, "", code),
      await confirm(f, (await session(f, VISITOR)).cookie, code),
      await f.send(new Request(`${f.origin}${START}`, { headers: { cookie: (await session(f)).cookie } })),
      await f.send(new Request(`${f.origin}${CONFIRM}`, { headers: { cookie: (await session(f)).cookie } })),
    ])
      expect([303, 405]).toContain(r.status);
    expect(await failures()).toBe(0);
    expect(await rows("owner_totp_enrolments")).toEqual([]);
  });

  it("Given an attacker holding D1's rows, when they read owner_totp_enrolments, then no TOTP secret is readable without OWNER_TOTP_KEY", async () => {
    const f = owner();
    const { secret } = await started(f, (await session(f)).cookie);
    const bytes = decodeOwnerTotpSecret(secret);
    if (bytes === null) throw new Error("secret");
    const stored = JSON.stringify(await rows("owner_totp_enrolments"));
    for (const s of [secret, secret.toLowerCase(), btoa(String.fromCharCode(...bytes)).replace(/=+$/, ""), [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")]) expect(stored).not.toContain(s);
    expect(base32(bytes)).toBe(secret);
  });

  it("Given a confirmed enrolment, when any page or route is asked for it, then the secret is never returned", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    const done = await (await confirmed(f, cookie, secret)).text();
    const after = [done, await page(f, cookie), await (await confirmed(f, cookie, secret)).text()];
    for (const html of after) expect(html).not.toContain(secret);
  });

  it("Given an attacker guessing confirm codes, when they pass five failures in an hour across every kind of Owner code, then the lockout holds and the Pending enrolment can't be confirmed", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    // Two wrong codes at the Owner step, three at confirm: one budget.
    for (let i = 0; i < 2; i++) await form(f, "/oauth/grants/owner", (await session(f, OWNER, false)).cookie, { code: String(300000 + i) });
    f.clock.now += 30;
    let last: Response | undefined;
    for (let i = 0; i < 3; i++) last = await confirm(f, cookie, String(200000 + i));
    expect(last?.status).toBe(429);
    expect((await confirm(f, cookie, await codeNow(f, secret))).status).toBe(429);
    expect(await enrolments()).toEqual([expect.objectContaining({ confirmed: false })]);
    expect(await events()).toContain("owner_view_denied");
    const mail = f.mail.sent.find((m) => m.subject.startsWith("Wrong codes on your connections page"));
    expect(mail?.text).toContain("They could see everyone's connections and end them.");
  });

  it.each([
    { name: "the code step", path: "/oauth/grants/owner", extra: {}, past: false },
    { name: "new backup codes", path: "/oauth/grants/backup-codes", extra: {}, past: true },
    { name: "Lockdown on", path: "/oauth/grants/lockdown", extra: { state: "on" }, past: true },
    { name: "a new authenticator", path: START, extra: {}, past: true },
  ])("given wrong codes enter the lockout at $name, then the mail says whether that sign-in had passed the code step", async ({ path, extra, past }) => {
    const f = owner();
    const { cookie } = await session(f, OWNER, past);
    let last: Response | undefined;
    for (let i = 0; i < 5; i++) last = await form(f, path, cookie, { code: String(200000 + i), ...extra });
    expect(last?.status).toBe(429);
    const mail = f.mail.sent.filter((m) => m.subject.startsWith("Wrong codes on your connections page"));
    expect(mail).toHaveLength(1);
    expect(mail[0]?.text.includes("by a sign-in that had already passed its code step")).toBe(past);
    expect(mail[0]?.text.includes("They could see everyone's connections and end them.")).toBe(past);
  });

  it("Given a Pending enrolment started in one Grants session, when another session or Subject posts a confirm code, then it is refused", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    const other = (await session(f)).cookie;
    expect((await confirmed(f, other, secret)).status).toBe(303);
    expect((await confirmed(f, (await session(f, VISITOR)).cookie, secret)).status).toBe(303);
    expect(await enrolments()).toEqual([expect.objectContaining({ confirmed: false })]);
  });

  it("Given a re-enrolment, then the secret, its base32 text and the otpauth URI appear in no log line, Audit entry, alert email, error page or URL", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { result, lines } = await captured(async () => {
      const s = await started(f, cookie);
      f.clock.now += 30;
      const wrong = (await codeNow(f, s.secret)) === "000000" ? "000001" : "000000";
      const error = await (await confirm(f, cookie, wrong)).text();
      const ok = await confirmed(f, cookie, s.secret);
      return { secret: s.secret, error, location: ok.headers.get("location") };
    });
    const everything = JSON.stringify([lines, f.mail.sent, await rows("audit_log"), await rows("owner_alerts"), result.error, result.location]);
    for (const s of [result.secret, `secret=${result.secret}`, result.secret.match(/.{1,4}/g)?.join(" ") ?? ""]) expect(everything).not.toContain(s);
    expect(everything).not.toContain("otpauth");
  });

  it("Given the enrol, confirm or done page, then it is served with cache-control: no-store", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const s = await begin(f, cookie, await codeNow(f, DEPLOY_SECRET));
    const secret = keyOn(await s.text()) ?? "";
    const early = await confirm(f, cookie, await codeNow(f, secret));
    expect(early.status).toBe(409);
    f.clock.now += 30;
    const wrong = (await codeNow(f, secret)) === "000000" ? "000001" : "000000";
    for (const r of [s, early, await confirm(f, cookie, wrong), await confirmed(f, cookie, secret)]) expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("Given a confirm form with a began_with or enrolment id field added, then it is ignored", async () => {
    await oldBackupSet();
    const f = owner();
    const { cookie, hash } = await session(f);
    const { secret } = await started(f, cookie);
    const r = await confirmed(f, cookie, secret, { began_with: "backup", enrolment_id: "f".repeat(32), session_ref: "0".repeat(64) });
    expect(r.status).toBe(200);
    expect((await r.text()).match(SHOWN)).toBeNull();
    expect(await enrolments()).toEqual([{ began: "totp", confirmed: true, replaced: false, ref: hash }]);
    expect((await rows("owner_backup_sets")).filter((x) => x["replaced_at"] === null).map((x) => x["set_id"])).toEqual(["a".repeat(32)]);
  });

  it("Given a confirm code was used, when it is entered again in its step, then it is refused", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    f.clock.now += 30;
    const code = await codeNow(f, secret);
    expect((await confirm(f, cookie, code)).status).toBe(200);
    expect(await stepPasses(f, code)).toBe(false);
  });

  it("when a stale confirm of a row replaced since is replayed at its own time, then the batch rolls back and the newer row stays Live", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const first = (await started(f, cookie)).secret;
    expect((await confirmed(f, cookie, first)).status).toBe(200);
    const [x] = await rows("owner_totp_enrolments");
    f.clock.now += 30;
    const second = keyOn(await (await begin(f, cookie, await codeNow(f, first))).text()) ?? "";
    expect((await confirmed(f, cookie, second)).status).toBe(200);
    // X's own statements again, at the very time X was confirmed: only the guard refuses them.
    const stale = confirmEnrolment(db, { owner: OWNER, enrolmentId: String(x?.["enrolment_id"]), now: Number(x?.["confirmed_at"]) });
    if (stale === null) throw new Error("statements");
    await expect(db.batch([...stale])).rejects.toThrow();
    const live = (await rows("owner_totp_enrolments")).filter((r) => r["confirmed_at"] !== null && r["replaced_at"] === null);
    expect(live.map((r) => r["enrolment_id"])).toHaveLength(1);
    expect(live[0]?.["enrolment_id"]).not.toBe(x?.["enrolment_id"]);
  });

  it("when a confirm races one that already won, then the batch rolls back and the Owner keeps one Live enrolment", async () => {
    const f = owner();
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    expect((await confirmed(f, cookie, secret)).status).toBe(200);
    const [row] = await rows("owner_totp_enrolments");
    const again = confirmEnrolment(db, { owner: OWNER, enrolmentId: String(row?.["enrolment_id"]), now: Math.floor(Date.now() / 1000) + 5 });
    if (again === null) throw new Error("statements");
    await expect(db.batch([...again])).rejects.toThrow();
    expect(await enrolments()).toEqual([expect.objectContaining({ confirmed: true, replaced: false })]);
  });
});

// FU-775: re-enrolling is the Owner's first step when a factor may be in someone else's hands, so it signs out every other Grants session of his.
describe("security: re-enrolment signs out the Owner's other Grants sessions", () => {
  const sessionHashes = async () => (await rows("grants_sessions")).map((r) => r["session_hash"]);

  it("Given the Owner has other Grants sessions, verified or not, when he confirms a new authenticator, then every other one of his is ended, his own and a Visitor's stay, and owner_sessions_ended is in the Audit", async () => {
    const f = owner();
    const mine = await session(f);
    const otherVerified = await session(f);
    const otherUnverified = await session(f, OWNER, false);
    const visitor = await session(f, VISITOR);
    const { secret } = await started(f, mine.cookie);
    expect((await confirmed(f, mine.cookie, secret)).status).toBe(200);
    expect((await sessionHashes()).sort()).toEqual([mine.hash, visitor.hash].sort());
    expect(await sessionHashes()).not.toContain(otherVerified.hash);
    expect(await sessionHashes()).not.toContain(otherUnverified.hash);
    const ended = (await rows("audit_log")).filter((e) => e["event"] === "owner_sessions_ended");
    expect(ended).toEqual([expect.objectContaining({ subject_id: OWNER, grant_id: null, client_id: null })]);
    // The session that confirmed still holds the verified Owner's page.
    expect(await page(f, mine.cookie)).toContain(START);
  });

  it("then an ended session can't start a re-enrolment, revoke or see the Owner's panels any more", async () => {
    const f = owner();
    const mine = await session(f);
    const other = await session(f);
    const { secret } = await started(f, mine.cookie);
    await confirmed(f, mine.cookie, secret);
    f.clock.now += 30;
    const r = await start(f, other.cookie, await codeNow(f, secret));
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/oauth/grants");
    expect(await page(f, other.cookie)).not.toContain(START);
    expect(await enrolments()).toHaveLength(1);
  });

  it("and the done page and the email say the other sessions were signed out", async () => {
    const f = owner({ OWNER_PAGES: "off" });
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    const done = await (await confirmed(f, cookie, secret)).text();
    expect(done).toContain("Every other browser signed in to this page was signed out.");
    const m = f.mail.sent.find((x) => x.subject === "A new authenticator was set up on Example Site (staging)");
    expect(m?.text).toContain("Every other browser signed in to your connections page was signed out.");
  });

  it("Given a wrong confirm code, an expired setup, or only a start, then no session is ended and nothing is written to the Audit about it", async () => {
    const f = owner(LONG_SESSIONS);
    const mine = await session(f);
    const other = await session(f);
    const { secret } = await started(f, mine.cookie);
    f.clock.now += 30;
    const wrong = (await codeNow(f, secret)) === "000000" ? "000001" : "000000";
    expect((await confirm(f, mine.cookie, wrong)).status).toBe(400);
    f.clock.now += 600;
    expect((await confirm(f, mine.cookie, await codeNow(f, secret))).status).toBe(400);
    expect((await sessionHashes()).sort()).toEqual([mine.hash, other.hash].sort());
    expect(await events()).not.toContain("owner_sessions_ended");
  });

  it("Given a confirm whose code releases but whose batch D1 refuses, then the old authenticator stays, every other session survives and nothing is in the Audit about it", async () => {
    const f = owner();
    const mine = await session(f);
    const otherVerified = await session(f);
    const otherUnverified = await session(f, OWNER, false);
    const { secret } = await started(f, mine.cookie);
    // D1 refuses the confirm's batch as a whole at its last write, after the sign-out's DELETE has run inside it.
    await db.prepare("CREATE TRIGGER fu775_refuse BEFORE INSERT ON audit_log WHEN NEW.event = 'owner_totp_enrolled' BEGIN SELECT RAISE(ABORT, 'refused for the test'); END").run();
    try {
      expect((await confirmed(f, mine.cookie, secret)).status).toBe(503);
    } finally {
      await db.prepare("DROP TRIGGER fu775_refuse").run();
    }
    expect((await sessionHashes()).sort()).toEqual([mine.hash, otherVerified.hash, otherUnverified.hash].sort());
    expect(await events()).not.toContain("owner_sessions_ended");
    expect(await enrolments()).toEqual([expect.objectContaining({ confirmed: false })]);
    // And the other verified session still holds the Owner's page, with the old authenticator.
    expect(await page(f, otherVerified.cookie)).toContain(START);
  });
});

// FER-0013 PR 2b (D-426): the Owner's own pages are signed out with them, whatever their switch says.
describe("security: re-enrolment ends the Owner's other Owner sessions", () => {
  async function ownPages(f: G): Promise<{ cookie: string; hash: string }> {
    const p = await pagesFor(f.env);
    if (p === null) throw new Error("pages unconfigured");
    const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const hash = await keyedHash(p.key, ownerSessionHashInput(id));
    await db.prepare("INSERT INTO owner_sessions (session_hash, subject_id, created_at, lockdown_mark, last_seen) VALUES (?1, ?2, ?3, 0, ?3)").bind(hash, OWNER, f.clock.now).run();
    return { cookie: `${OWNER_COOKIE}=${id}`, hash };
  }
  const left = async () => (await rows("owner_sessions")).map((r) => r["session_hash"]);

  it.each(["on", "off"])("Given Owner sessions in three browsers and the switch %s, when one confirms a new authenticator, then only its own is left", async (OWNER_PAGES) => {
    const f = owner({ OWNER_PAGES });
    const [mine, own] = [await session(f), await ownPages(f)];
    await ownPages(f);
    await ownPages(f);
    const cookies = `${mine.cookie}; ${own.cookie}`;
    const { secret } = await started(f, cookies);
    expect(await left()).toHaveLength(3);
    expect((await confirmed(f, cookies, secret)).status).toBe(200);
    expect(await left()).toEqual([own.hash]);
  });

  it.each([
    ["has no Owner session of its own", () => ""],
    ["sends two of the cookie, which reads as none", (c: string) => `; ${c}; ${c}`],
  ])("Given a browser that %s, when it confirms, then every Owner session ends", async (_, extra) => {
    const f = owner();
    const [mine, own] = [await session(f), await ownPages(f)];
    const cookies = `${mine.cookie}${extra(own.cookie)}`;
    const { secret } = await started(f, cookies);
    expect((await confirmed(f, cookies, secret)).status).toBe(200);
    expect(await left()).toEqual([]);
  });

  it.each([
    ["on", "Every other browser signed in to this page or to your own pages was signed out.", "Every other browser signed in to your connections page or to your own pages was signed out."],
    ["off", "Every other browser signed in to this page was signed out.", "Every other browser signed in to your connections page was signed out."],
  ])("then with the switch %s the done page says: %s And the email: %s", async (OWNER_PAGES, words, mailed) => {
    const f = owner({ OWNER_PAGES });
    const { cookie } = await session(f);
    const { secret } = await started(f, cookie);
    expect(await (await confirmed(f, cookie, secret)).text()).toContain(words);
    expect(f.mail.sent.find((m) => m.subject.startsWith("A new authenticator was set up"))?.text).toContain(mailed);
  });

  it("Given a wrong confirm code, or a batch that storage refuses, then no Owner session ends", async () => {
    const f = owner();
    const [mine, other] = [await session(f), await ownPages(f)];
    const { secret } = await started(f, mine.cookie);
    f.clock.now += 30;
    const wrong = (await codeNow(f, secret)) === "000000" ? "000001" : "000000";
    expect((await confirm(f, mine.cookie, wrong)).status).toBe(400);
    await db.prepare("CREATE TRIGGER fer0013_refuse BEFORE INSERT ON audit_log WHEN NEW.event = 'owner_totp_enrolled' BEGIN SELECT RAISE(ABORT, 'refused for the test'); END").run();
    try {
      expect((await confirmed(f, mine.cookie, secret)).status).toBe(503);
    } finally {
      await db.prepare("DROP TRIGGER fer0013_refuse").run();
    }
    expect(await left()).toEqual([other.hash]);
  });
});
