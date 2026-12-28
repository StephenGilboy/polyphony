// FER-0008 PR 3 (D-36): every use of a backup code is loud. A backup code
// that releases a Pending owner grant or opens the all-Grants view emails
// the Owner at once, naming how many codes the live set has left, and
// writes owner_backup_code_used; it is never folded into the digest while
// the send works. A spent code entered again is refused, counted and
// emailed at once too. A send that fails becomes a digest line. No mail,
// digest line or log line carries a code, its hash, the pepper or a
// SubjectId. On real local D1 and KV.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { type AlertFacts, digestLine, ownerAlertMail, ownerDigestMail } from "../../src/domain/owner_grant/alert.ts";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { backupCodeHash, ownerBackupKeyFrom } from "../../src/shell/owner_grant/backup.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { insertGrantsSession } from "../../src/shell/storage/index.ts";
import { TEST_SENDER, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor, holdClockPerTest, recordingMail, registered, rows, waitingForm } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// Synthetic secrets and codes for these tests only, never anyone's.
const FIXTURE_TOTP = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const FIXTURE_PEPPER = "g".repeat(43);
const CODES = [
  ["ABCD", "EFGH", "JKLM", "NPQR"].join("-"),
  ["BCDE", "FGHJ", "KLMN", "PQRS"].join("-"),
  ["CDEF", "GHJK", "LMNP", "QRST"].join("-"),
] as const;
const FIRST = CODES[0];
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;
const SET_ID = "e".repeat(32);

type F = ReturnType<typeof fermataFor>;
const owner = (over: Record<string, unknown> = {}): F => fermataFor({ email: OWNER_EMAIL, over: { OWNER_TOTP_SECRET: FIXTURE_TOTP, OWNER_BACKUP_PEPPER: FIXTURE_PEPPER, ...over } });

async function totpNow(): Promise<string> {
  const bytes = decodeOwnerTotpSecret(FIXTURE_TOTP);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000));
}

const plain = (code: string) => code.replace(/-/g, "");

async function hashOf(code: string): Promise<string> {
  const k = await ownerBackupKeyFrom({ OWNER_BACKUP_PEPPER: FIXTURE_PEPPER });
  if (k === null) throw new Error("fixture pepper refused");
  return backupCodeHash(k, plain(code));
}

/** The Owner's live set holding the first `n` fixture codes. */
async function liveSet(n: number): Promise<void> {
  await db.prepare("INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES (?1, ?2, unixepoch() - 60)").bind(SET_ID, OWNER).run();
  for (const code of CODES.slice(0, n)) await db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) VALUES (?1, ?2)").bind(await hashOf(code), SET_ID).run();
}

async function held(f: F): Promise<string> {
  const clientId = await registered(f, { client_name: "Totally Your Laptop" });
  const { challenge } = await pkce();
  const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
  const c = r.headers.getSetCookie().find((s) => s.startsWith(`${OWNER_GRANT_COOKIE}=`));
  if (r.status !== 200 || c === undefined) throw new Error(`not held: ${r.status}`);
  return c.split(";")[0] ?? "";
}

/** Ends the live pending so the next hold is allowed. */
const endLive = () => db.prepare("UPDATE pending_owner_grants SET ended_at = created_at, end_reason = 'expired' WHERE ended_at IS NULL").run();

const post = async (f: F, path: string, cookie: string, code: string) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie }, body: path === "/oauth/owner-grant" ? await waitingForm(f, cookie, code) : new URLSearchParams({ code }).toString() }));

async function grantsSession(f: F): Promise<string> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const made = await insertGrantsSession(db, { sessionHash: await keyedHash(p.key, grantsSessionHashInput(id)), subjectId: OWNER, createdAt: Math.floor(Date.now() / 1000) });
  if (!made.ok) throw new Error(made.error.code);
  return `${GRANTS_COOKIE}=${id}`;
}

const events = async () => (await rows("audit_log")).map((e) => e["event"]);
type Line = { kind: string; left?: number; place?: string };
const lines = async () => (await rows("owner_alerts")).flatMap((w) => JSON.parse(w["digest"] as string) as Line[]);
const subjects = (f: F) => f.mail.sent.map((m) => m.subject);
const backupMail = (f: F) => f.mail.sent.find((m) => m.subject.startsWith("A backup code was used"));
const reuseMail = (f: F) => f.mail.sent.find((m) => m.subject.startsWith("A used backup code was entered"));

describe("given a held Owner grant, when a backup code releases it", () => {
  it("then the Owner is emailed at once, even inside the hold's alert window, naming the app and how many codes are left, and the Audit log says a backup code was used", async () => {
    await liveSet(3);
    const f = owner();
    const r = await post(f, "/oauth/owner-grant", await held(f), FIRST);
    expect(f.client.codeFrom(r)).not.toBeNull();
    expect(subjects(f)).toHaveLength(2);
    const m = backupMail(f);
    expect(m?.to).toBe(OWNER_EMAIL);
    expect(m?.subject).toBe("A backup code was used on Example Site (staging)");
    expect(m?.text).toContain('calls itself "Totally Your Laptop"');
    expect(m?.text).toContain("2 backup codes are left");
    expect(m?.text).toContain("\nIt gets: fugue:write\n");
    expect(await events()).toEqual(expect.arrayContaining(["owner_grant_released", "owner_backup_code_used"]));
    expect((await lines()).map((l) => l.kind)).not.toContain("backup_used");
  });

  it("then when it was the last one, the email says so", async () => {
    await liveSet(1);
    const f = owner();
    await post(f, "/oauth/owner-grant", await held(f), FIRST);
    expect(backupMail(f)?.text).toContain("That was your last backup code.");
  });

  it("then a TOTP code that releases sends no backup email and writes no backup entry", async () => {
    await liveSet(1);
    const f = owner();
    const r = await post(f, "/oauth/owner-grant", await held(f), await totpNow());
    expect(f.client.codeFrom(r)).not.toBeNull();
    expect(backupMail(f)).toBeUndefined();
    expect(await events()).not.toContain("owner_backup_code_used");
  });
});

describe("given the Owner's Grants page, when a backup code opens the all-Grants view", () => {
  it("then the Owner is emailed at once naming the connections page and no app, and the Audit log says a backup code was used", async () => {
    await liveSet(2);
    const f = owner();
    const r = await post(f, "/oauth/grants/owner", await grantsSession(f), FIRST);
    expect(r.status).toBe(303);
    const m = backupMail(f);
    expect(m?.text).toContain("on your connections page");
    expect(m?.text).not.toContain("The app calls itself");
    expect(m?.text).toContain("1 backup code is left");
    expect(await events()).toEqual(expect.arrayContaining(["owner_view_verified", "owner_backup_code_used"]));
  });
});

describe("given a spent backup code, when it is entered again", () => {
  it("then it is refused and counted, nothing is released, and the Owner is emailed at once that a used code was entered", async () => {
    await liveSet(2);
    const f = owner();
    await post(f, "/oauth/owner-grant", await held(f), FIRST);
    await endLive();
    const again = await post(f, "/oauth/owner-grant", await held(f), FIRST);
    expect(again.status).toBe(400);
    expect(f.client.codeFrom(again)).toBeNull();
    expect((await rows("owner_code_failures")).length).toBe(1);
    const m = reuseMail(f);
    expect(m?.subject).toBe("A used backup code was entered on Example Site (staging)");
    expect(m?.text).toContain("It was refused");
    expect(m?.text).toContain("\nIt was waiting to get: fugue:write\n");
    expect((await events()).filter((e) => e === "owner_backup_code_used")).toHaveLength(1);
  });

  it("as the guess that enters the lockout, then both the lockout and the reuse are emailed", async () => {
    await liveSet(2);
    const f = owner();
    await post(f, "/oauth/owner-grant", await held(f), FIRST);
    await endLive();
    const cookie = await held(f);
    for (let i = 0; i < 4; i++) await post(f, "/oauth/owner-grant", cookie, ["ZZZZ", "ZZZZ", "ZZZZ", `ZZZ${i + 2}`].join(""));
    await post(f, "/oauth/owner-grant", cookie, FIRST);
    expect(subjects(f).some((s) => s.includes("was denied after wrong codes"))).toBe(true);
    // The request has ended, so nothing in the mail may promise what a right code would do.
    expect(reuseMail(f)?.text).toContain("\nIt was waiting to get: fugue:write\n");
    expect(f.mail.sent.find((m) => m.subject.includes("was denied after wrong codes"))?.text).toContain("\nIt would have got: fugue:write\n");
  });

  it("then a code that is merely wrong sends no reuse email", async () => {
    await liveSet(1);
    const f = owner();
    await post(f, "/oauth/owner-grant", await held(f), CODES[2]);
    expect(reuseMail(f)).toBeUndefined();
  });
});

describe("given the backup alert can't be sent", () => {
  it("then it becomes a digest line that keeps how many codes are left", async () => {
    await liveSet(3);
    const f = owner();
    const cookie = await held(f);
    (f.env as Record<string, unknown>)["SIGN_IN_MAIL"] = recordingMail({ code: "E_INTERNAL_SERVER_ERROR" });
    await post(f, "/oauth/owner-grant", cookie, FIRST);
    expect(await lines()).toContainEqual(expect.objectContaining({ kind: "backup_used", left: 2 }));
  });

  it("with no window open, then the line opens one", async () => {
    await liveSet(2);
    const f = owner({ SIGN_IN_MAIL: undefined });
    await post(f, "/oauth/grants/owner", await grantsSession(f), FIRST);
    expect(await lines()).toContainEqual(expect.objectContaining({ kind: "backup_used", left: 1, place: "grants" }));
  });
});

describe("security: given a backup code is used or reused", () => {
  it("then no mail, digest line, Audit entry or log line holds the code, its plain form, its hash, the pepper or the Owner's SubjectId", async () => {
    await liveSet(2);
    const f = owner();
    const { lines: logged } = await captured(async () => {
      await post(f, "/oauth/owner-grant", await held(f), FIRST);
      await endLive();
      await post(f, "/oauth/owner-grant", await held(f), FIRST);
    });
    expect(backupMail(f)).toBeDefined();
    expect(reuseMail(f)).toBeDefined();
    const everything = JSON.stringify([f.mail.sent, await rows("owner_alerts"), logged]);
    for (const s of [FIRST, plain(FIRST), FIRST.toLowerCase(), await hashOf(FIRST), FIXTURE_PEPPER, OWNER]) expect(everything).not.toContain(s);
    expect(f.mail.sent.map((m) => m.to).every((to) => to === OWNER_EMAIL)).toBe(true);
  });
});

describe("the backup alert's parts", () => {
  const facts: AlertFacts = { kind: "backup_used", at: 1_797_000_000, client: "Laptop", host: "app.example.test", scopes: "fugue:write", country: "NZ", browser: "Safari", left: 4 };
  const mail = (f: Partial<AlertFacts>) => ownerAlertMail({ to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging", facts: { ...facts, ...f } });

  it("names how many are left, or says it couldn't count them", () => {
    expect(mail({})?.text).toContain("4 backup codes are left");
    expect(mail({ left: 1 })?.text).toContain("1 backup code is left");
    expect(mail({ left: 0 })?.text).toContain("That was your last backup code.");
    expect(mail({ left: null })?.text).toContain("couldn't count");
  });

  it("Given a backup code was used, when the Owner is emailed, then the email says how many are left and where to make a new set", () => {
    for (const left of [4, 1, 0, null]) {
      const text = mail({ left })?.text ?? "";
      expect(text).toContain('To make a new set, sign in to your connections page on Example Site (staging, /oauth/grants), then use "Make new backup codes" under Backup codes.');
      expect(text).toContain("A new set replaces every old code, used or not.");
      expect(text).not.toMatch(/https?:\/\//);
    }
    expect(mail({ place: "grants", client: "", host: "", scopes: "" })?.text).toContain("under Backup codes");
    expect(mail({ kind: "backup_spent_reuse" })?.text).not.toContain("To make a new set");
  });

  it("is built for a reuse at the hold or on the Grants page", () => {
    expect(mail({ kind: "backup_spent_reuse" })?.subject).toBe("A used backup code was entered on Example Site (staging)");
    expect(mail({ kind: "backup_spent_reuse", client: "", host: "", scopes: "", place: "grants" })?.text).toContain("on your connections page");
  });

  it("keeps codes left in its digest line, and the digest reads both kinds back", () => {
    const used = JSON.parse(digestLine(facts));
    expect(used).toEqual({ kind: "backup_used", at: 1_797_000_000, client: "Laptop", host: "app.example.test", scopes: "fugue:write", left: 4 });
    const reuse = JSON.parse(digestLine({ ...facts, kind: "backup_spent_reuse", left: null }));
    expect(reuse).not.toHaveProperty("left");
    const digest = ownerDigestMail({ to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging", now: facts.at + 60, lines: [used, reuse, { ...used, left: -1 }] });
    expect(digest?.text).toContain("A backup code was used (4 left)");
    expect(digest?.text).toContain("A used backup code was entered again");
    expect(digest?.text).toContain("1 more could not be read.");
  });

  it("a new authenticator (FER-0012) is built with no secret, says when backup codes were replaced too, and reads back from a digest", () => {
    const enrolled: AlertFacts = { kind: "totp_enrolled", at: facts.at, client: "", host: "", scopes: "", country: "NZ", browser: "Safari", place: "grants" };
    expect(ownerAlertMail({ to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging", facts: enrolled })?.subject).toBe("A new authenticator was set up on Example Site (staging)");
    expect(ownerAlertMail({ to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging", facts: enrolled })?.text).not.toContain("backup codes no longer work");
    const replaced = ownerAlertMail({ to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging", facts: { ...enrolled, backupReplaced: true } });
    expect(replaced?.text).toContain("The old backup codes no longer work.");
    const NEW_SET = "Then make a new set of backup codes there at once, because they have seen the new ones.";
    expect(replaced?.text).toContain(`then press Lockdown on your connections page. ${NEW_SET}`);
    expect(ownerAlertMail({ to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging", facts: enrolled })?.text).not.toContain(NEW_SET);
    const line = JSON.parse(digestLine({ ...enrolled, backupReplaced: true }));
    expect(line).toMatchObject({ kind: "totp_enrolled", backupReplaced: true });
    const digest = ownerDigestMail({ to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging", now: facts.at + 60, lines: [line, { ...line, kind: "backup_used" }] });
    expect(digest?.text).toContain("A new authenticator was set up on your connections page (new backup codes too)");
    expect(digest?.text).toContain(`then press Lockdown on your connections page. ${NEW_SET}`);
    const plain = ownerDigestMail({ to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging", now: facts.at + 60, lines: [JSON.parse(digestLine(enrolled))] });
    expect(plain?.text).toContain("authenticator reset");
    expect(plain?.text).not.toContain(NEW_SET);
    expect(digest?.text).toContain("1 more could not be read.");
  });
});
