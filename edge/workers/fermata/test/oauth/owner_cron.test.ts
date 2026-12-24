// FER-0007 PR 4b: Fermata's hourly cron (D-331). Each run sends every
// Owner alert digest whose 24-hour window has ended, once, only to
// OWNER_EMAIL, and ends every Pending owner grant past its time with one
// owner_grant_expired. A failed send is tried again by the next run; two
// runs at once send one digest and end each pending once. The test calls
// the Worker's scheduled() directly. On real local D1 and KV.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { TEST_SENDER, identityOf } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor, recordingMail, registered, rows } from "./harness.ts";

freshStorePerTest();

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
const FIXTURE_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;
const DAY = 24 * 60 * 60;

type F = ReturnType<typeof fermataFor>;

async function owner(): Promise<{ f: F; clientId: string }> {
  const f = fermataFor({ email: OWNER_EMAIL, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
  return { f, clientId: await registered(f, { client_name: "Totally Your Laptop" }) };
}

async function held(f: F, clientId: string): Promise<string> {
  const { challenge } = await pkce();
  const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
  const c = r.headers.getSetCookie().find((s) => s.startsWith(`${OWNER_GRANT_COOKIE}=`));
  if (r.status !== 200 || c === undefined) throw new Error(`not held: ${r.status}`);
  return c;
}

/** Runs Fermata's scheduled handler as the hourly trigger would. */
async function cron(f: F): Promise<void> {
  const ctx = createExecutionContext();
  const controller = { scheduledTime: Date.now(), cron: "17 * * * *", noRetry: () => undefined };
  await f.app.scheduled(controller, f.env, ctx);
  await waitOnExecutionContext(ctx);
}

const endLive = () => db.prepare("UPDATE pending_owner_grants SET ended_at = created_at, end_reason = 'expired' WHERE ended_at IS NULL").run();
const ageWindows = (secs: number) => db.prepare("UPDATE owner_alerts SET window_start = window_start - ?1").bind(secs).run();
const agePendings = async (secs: number) => {
  // The pending's fields are fixed by trigger, so the test lifts it to age the row.
  await db.batch([db.prepare("DROP TRIGGER IF EXISTS pending_owner_grants_fixed")]);
  await db.prepare("UPDATE pending_owner_grants SET created_at = created_at - ?1 WHERE ended_at IS NULL").bind(secs).run();
};
/** Makes every live pending exactly secs old by the clock the cron reads next: set at the start of a fresh second, so the cron runs in the same one. */
const pendingsAgedNow = async (secs: number) => {
  await new Promise((r) => setTimeout(r, 1000 - (Date.now() % 1000)));
  await db.batch([db.prepare("DROP TRIGGER IF EXISTS pending_owner_grants_fixed")]);
  await db.prepare("UPDATE pending_owner_grants SET created_at = ?1 WHERE ended_at IS NULL").bind(Math.floor(Date.now() / 1000) - secs).run();
};
const expiredEntries = async () => (await rows("audit_log")).filter((e) => e.event === "owner_grant_expired");

/** One immediate alert, then a second hold that becomes the window's digest line. */
async function windowWithLine(f: F, clientId: string): Promise<void> {
  await held(f, clientId);
  await endLive();
  await held(f, clientId);
  await endLive();
}

describe("given an Owner alert window whose 24 hours have ended", () => {
  it("when the cron runs, then its digest is sent once, only to OWNER_EMAIL, listing each line", async () => {
    const { f, clientId } = await owner();
    await windowWithLine(f, clientId);
    await ageWindows(DAY);
    await cron(f);
    expect(f.mail.sent).toHaveLength(2);
    const digest = f.mail.sent[1];
    expect(digest?.to).toBe(OWNER_EMAIL);
    expect(digest?.from).toBe(TEST_SENDER);
    expect(digest?.text).toContain('App: "Totally Your Laptop" (the name it gave itself, not checked)');
    expect(digest?.text).toContain("daily summary for staging");
    expect(digest?.text).toContain("fugue:write");
    expect(digest?.text).toContain(`Returns to: ${new URL(TEST_REDIRECT_URI).host.replaceAll(".", "[.]")}\n`);
    expect(digest?.subject).not.toContain("Totally Your Laptop");
    expect((await rows("owner_alerts"))[0]?.sent).toBe(1);
    await cron(f);
    expect(f.mail.sent).toHaveLength(2);
  });

  it("with no lines, when the cron runs, then nothing is mailed and the window is done", async () => {
    const { f, clientId } = await owner();
    await held(f, clientId);
    await ageWindows(DAY);
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
    expect((await rows("owner_alerts"))[0]?.sent).toBe(1);
  });

  it("when its send fails, then the next run sends it", async () => {
    const { f, clientId } = await owner();
    await windowWithLine(f, clientId);
    await ageWindows(DAY);
    const working = f.env["SIGN_IN_MAIL"];
    (f.env as Record<string, unknown>)["SIGN_IN_MAIL"] = recordingMail({ code: "E_INTERNAL_SERVER_ERROR" });
    await cron(f);
    expect((await rows("owner_alerts"))[0]?.sent).toBe(0);
    (f.env as Record<string, unknown>)["SIGN_IN_MAIL"] = working;
    await cron(f);
    expect(f.mail.sent).toHaveLength(2);
    expect((await rows("owner_alerts"))[0]?.sent).toBe(1);
  });

  it("security: then the digest carries no code, secret, SubjectId or cookie", async () => {
    const { f, clientId } = await owner();
    const first = await held(f, clientId);
    await endLive();
    const second = await held(f, clientId);
    await endLive();
    await ageWindows(DAY);
    await cron(f);
    const text = JSON.stringify(f.mail.sent);
    for (const s of [FIXTURE_SECRET, OWNER, first.split(";")[0] ?? "", second.split(";")[0] ?? ""]) expect(text).not.toContain(s);
    expect(f.mail.sent.every((m) => m.to === OWNER_EMAIL)).toBe(true);
  });
});

describe("given an ended window whose digest reached its cap", () => {
  it("when the cron runs, then the digest lists the lines it kept and says how many more were counted", async () => {
    const { f } = await owner();
    const T = Math.floor(Date.now() / 1000) - 2 * DAY;
    const line = { kind: "locked", at: T, client: "Laptop", host: "app.example.test", scopes: "fugue:write" };
    await db.prepare("INSERT INTO owner_alerts (window_start, digest) VALUES (?1, ?2)").bind(T, JSON.stringify([line, line, { kind: "more", count: 48 }])).run();
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
    expect(f.mail.sent[0]?.text.match(/A code was posted during the lockout/g)).toHaveLength(2);
    expect(f.mail.sent[0]?.text).toContain("48 more after these were counted but not listed.");
    expect(f.mail.sent[0]?.text).not.toContain("could not be read");
  });
});

describe("given an Owner alert window still open", () => {
  it("when the cron runs, then its digest waits", async () => {
    const { f, clientId } = await owner();
    await windowWithLine(f, clientId);
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
    expect((await rows("owner_alerts"))[0]?.sent).toBe(0);
  });

  it("when it opened a minute short of 24 hours ago, then its digest still waits (the window is a day, not an hour)", async () => {
    const { f, clientId } = await owner();
    await windowWithLine(f, clientId);
    await ageWindows(DAY - 60);
    await cron(f);
    expect(f.mail.sent).toHaveLength(1);
    expect((await rows("owner_alerts"))[0]?.sent).toBe(0);
  });
});

describe("given Pending owner grants", () => {
  it("when the cron runs, then each one past its time is ended once with owner_grant_expired and a live one is left", async () => {
    const { f, clientId } = await owner();
    await held(f, clientId);
    await agePendings(600);
    await cron(f);
    expect((await rows("pending_owner_grants"))[0]).toMatchObject({ end_reason: "expired" });
    expect(await expiredEntries()).toHaveLength(1);
    expect((await expiredEntries())[0]).toMatchObject({ subject_id: OWNER, client_id: clientId, scopes: "fugue:write" });
    await held(f, clientId);
    await cron(f);
    expect((await rows("pending_owner_grants"))[1]?.ended_at).toBeNull();
    expect(await expiredEntries()).toHaveLength(1);
  });

  it("when one is a second short of its 10 minutes, then the cron leaves it live and writes nothing", async () => {
    const { f, clientId } = await owner();
    await held(f, clientId);
    await pendingsAgedNow(599);
    await cron(f);
    expect((await rows("pending_owner_grants"))[0]?.ended_at).toBeNull();
    expect(await expiredEntries()).toEqual([]);
  });

  it("security: when two runs overlap, then the Owner gets one digest and each stale pending gets one owner_grant_expired", async () => {
    const { f, clientId } = await owner();
    await windowWithLine(f, clientId);
    await ageWindows(DAY);
    await held(f, clientId);
    await agePendings(600);
    await Promise.all([cron(f), cron(f), cron(f)]);
    // The hold's own alert opened a new window at once; only the ended one is a digest.
    expect(f.mail.sent.filter((m) => m.subject.includes("daily summary"))).toHaveLength(1);
    expect(await expiredEntries()).toHaveLength(1);
  });
});
