// FER-0008 PR 4 (D-36, D-353): the Owner makes a new backup set on the
// Grants page. The verified all-Grants view says how many codes are left
// (or that there are none) and offers a form that takes one more Owner
// code. Since FER-0019 PR 3 that code only asks: a code mailed to the Owner
// replaces the live set, shows the ten new codes once on a no-store page and
// alerts the Owner. Only keyed hashes are stored. On real local D1 and KV.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { backupCodeHash, drawBackupSet, ownerBackupKeyFrom } from "../../src/shell/owner_grant/backup.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor, holdClockPerTest, registered, rows, waitingForm } from "./harness.ts";
import { mailedCode } from "./owner_harness.ts";

freshStorePerTest();
holdClockPerTest();

// Synthetic secrets and codes for these tests only, never anyone's.
const FIXTURE_TOTP = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const FIXTURE_PEPPER = "k".repeat(43);
const OLD = ["ABCD", "EFGH", "JKLM", "NPQR"].join("-");
const OLD_TOO = ["BCDE", "FGHJ", "KLMN", "PQRS"].join("-");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;
// A Visitor's SubjectId, made up for these tests.
const VISITOR = "v".repeat(43);
const OLD_SET = "a".repeat(32);
const MAKE = "/oauth/grants/backup-codes";
const SHOWN = /\b[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}\b/g;

type F = ReturnType<typeof fermataFor>;
const owner = (over: Record<string, unknown> = {}): F => fermataFor({ email: OWNER_EMAIL, over: { OWNER_TOTP_SECRET: FIXTURE_TOTP, OWNER_BACKUP_PEPPER: FIXTURE_PEPPER, ...over } });

async function key(): Promise<CryptoKey> {
  const k = await ownerBackupKeyFrom({ OWNER_BACKUP_PEPPER: FIXTURE_PEPPER });
  if (k === null) throw new Error("fixture pepper refused");
  return k;
}

const plain = (code: string) => code.replace(/-/g, "");

async function totpNow(offset = 0): Promise<string> {
  const bytes = decodeOwnerTotpSecret(FIXTURE_TOTP);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000) + offset);
}

/** The Owner's live set holding the given codes. */
async function liveSet(codes: readonly string[] = [OLD, OLD_TOO]): Promise<void> {
  await db.prepare("INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES (?1, ?2, unixepoch() - 60)").bind(OLD_SET, OWNER).run();
  for (const c of codes) await db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) VALUES (?1, ?2)").bind(await backupCodeHash(await key(), plain(c)), OLD_SET).run();
}

/** A live Grants session for subjectId, verified at the Owner step when asked. */
async function session(f: F, subjectId = OWNER, verified = true): Promise<string> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await db
    .prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, ?4)")
    .bind(await keyedHash(p.key, grantsSessionHashInput(id)), subjectId, Math.floor(Date.now() / 1000), verified ? 1 : 0)
    .run();
  return `${GRANTS_COOKIE}=${id}`;
}

const page = (f: F, cookie: string) => f.send(new Request(`${f.origin}/oauth/grants`, { redirect: "manual", headers: { cookie } }));
const send = (f: F, path: string, cookie: string, body: Record<string, string>, headers: Record<string, string>) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie, ...headers }, body: new URLSearchParams(body).toString() }));
const waiting = async () => (await rows("owner_held_requests")).filter((r) => r["used_at"] === null).length;
/** Asks with an Owner code and, when that is taken, types the code the mail brought: the answer that ended it. */
async function make(f: F, cookie: string, code: string, headers: Record<string, string> = { origin: f.origin }): Promise<Response> {
  const asked = await send(f, MAKE, cookie, { code }, headers);
  return asked.status === 303 && (await waiting()) > 0 ? send(f, "/oauth/grants/inbox-code", cookie, { purpose: "backup_codes", code: mailedCode(f) }, headers) : asked;
}

/** Whether a backup code releases a fresh held Owner grant. */
async function releases(f: F, code: string): Promise<boolean> {
  await db.prepare("UPDATE pending_owner_grants SET ended_at = created_at, end_reason = 'expired' WHERE ended_at IS NULL").run();
  const clientId = await registered(f);
  const { challenge } = await pkce();
  const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
  const cookie = (r.headers.getSetCookie().find((s) => s.startsWith(`${OWNER_GRANT_COOKIE}=`)) ?? "").split(";")[0] ?? "";
  const answer = await f.send(new Request(`${f.origin}/oauth/owner-grant`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie }, body: await waitingForm(f, cookie, code) }));
  return f.client.codeFrom(answer) !== null;
}

const sets = async () => (await rows("owner_backup_sets")).map((s) => ({ id: s["set_id"] as string, replaced: s["replaced_at"] !== null }));
const failures = async () => (await rows("owner_code_failures")).length;
const events = async () => (await rows("audit_log")).map((e) => e["event"]);

describe("given the Owner's verified Grants page", () => {
  it("Given no backup set was ever made, when the Owner opens the Owner's Grants page, then it says so and offers to make one", async () => {
    const f = owner();
    const html = await (await page(f, await session(f))).text();
    expect(html).toContain("You have no backup codes yet.");
    expect(html).toContain(`<form method="post" action="${MAKE}" novalidate aria-label="Make new backup codes">`);
    expect(html).toContain('<input id="backup-code" name="code" type="text" autocomplete="one-time-code"');
  });

  it("with two codes left, then it says how many and to make a new set soon", async () => {
    await liveSet();
    const f = owner();
    const html = await (await page(f, await session(f))).text();
    expect(html).toContain("2 backup codes left.");
    expect(html).toContain("Make a new set soon");
  });

  it("before the code step, or for a Visitor, then there is no backup section", async () => {
    const f = owner();
    expect(await (await page(f, await session(f, OWNER, false))).text()).not.toContain(MAKE);
    expect(await (await page(f, await session(f, VISITOR))).text()).not.toContain("backup codes");
  });
});

describe("given the Owner makes a new backup set", () => {
  it("Given the Owner enters a valid Owner code on the Owner's Grants page, when the Owner makes a new backup set, then ten codes are shown once and every code from the old set stops working", async () => {
    await liveSet();
    const f = owner();
    const r = await make(f, await session(f), await totpNow());
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const shown = [...new Set((await r.text()).match(SHOWN) ?? [])];
    expect(shown).toHaveLength(10);
    const s = await sets();
    expect(s.filter((x) => !x.replaced)).toHaveLength(1);
    expect(s.find((x) => x.id === OLD_SET)?.replaced).toBe(true);
    expect(await releases(f, OLD)).toBe(false);
    expect(await releases(f, shown[0] ?? "")).toBe(true);
    const again = await (await page(f, await session(f))).text();
    expect(again).toContain("9 backup codes left. You have used 1 since this set was made: make a new set below to replace it.");
    expect(again.match(SHOWN)).toBeNull();
    expect(await events()).toContain("owner_backup_set_made");
  });

  it("Given a backup set exists, when Fermata stores it, then only keyed hashes are stored", async () => {
    const f = owner();
    const shown = ((await (await make(f, await session(f), await totpNow())).text()).match(SHOWN) ?? []) as string[];
    const codes = await rows("owner_backup_codes");
    expect(codes).toHaveLength(10);
    const k = await key();
    const hashes = await Promise.all(shown.map((c) => backupCodeHash(k, plain(c))));
    expect(codes.map((c) => c["code_hash"]).sort()).toEqual([...hashes].sort());
    const stored = JSON.stringify([codes, await rows("owner_backup_sets"), await rows("audit_log")]);
    for (const c of shown) for (const form of [c, plain(c), c.toLowerCase()]) expect(stored).not.toContain(form);
  });

  it("Given a new set is made, then the Owner is alerted at once, with no code in the mail", async () => {
    const f = owner();
    const shown = ((await (await make(f, await session(f), await totpNow())).text()).match(SHOWN) ?? []) as string[];
    const m = f.mail.sent.find((x) => x.subject === "New backup codes were made on Example Site (staging)");
    expect(m?.to).toBe(OWNER_EMAIL);
    expect(m?.text).toContain("The old ones no longer work.");
    for (const c of shown) expect(`${m?.subject}\n${m?.text}`).not.toContain(plain(c).slice(0, 8));
  });

  it("with one of the old backup codes, then the set is made and that use is alerted too", async () => {
    await liveSet();
    const f = owner();
    const r = await make(f, await session(f), OLD);
    expect(r.status).toBe(200);
    expect(f.mail.sent.map((m) => m.subject)).toEqual(expect.arrayContaining(["New backup codes were made on Example Site (staging)", "A backup code was used on Example Site (staging)"]));
    expect(await events()).toEqual(expect.arrayContaining(["owner_backup_code_used", "owner_backup_set_made"]));
    expect(await releases(f, OLD_TOO)).toBe(false);
  });
});

describe("security: making a set", () => {
  it("Given someone without a valid code, when they ask to generate a new backup set, then it is refused and the old set still works", async () => {
    await liveSet();
    const f = owner();
    const wrong = (await totpNow(-4)) === "000000" ? "000001" : "000000";
    const r = await make(f, await session(f), wrong);
    expect(r.status).toBe(400);
    const html = await r.text();
    expect(html).toContain('<a href="#backup-code">');
    expect(html).toContain(`id="backup-code" name="code" type="text" autocomplete="one-time-code" spellcheck="false" value="${wrong}"`);
    expect(html.match(SHOWN)).toBeNull();
    expect(await failures()).toBe(1);
    expect((await sets()).filter((s) => !s.replaced).map((s) => s.id)).toEqual([OLD_SET]);
    expect(await releases(f, OLD)).toBe(true);
  });

  it("when the code enters the lockout, then the page says so, the Owner is alerted and the Audit log has the denial", async () => {
    await liveSet();
    const f = owner();
    const cookie = await session(f);
    let last: Response | undefined;
    for (let i = 0; i < 5; i++) last = await make(f, cookie, String(200000 + i));
    expect(last?.status).toBe(429);
    expect(await events()).toContain("owner_view_denied");
    const mail = f.mail.sent.find((m) => m.subject === "Wrong codes on your connections page on Example Site (staging)");
    expect(mail?.text).toContain("They could see everyone's connections and end them.");
  });

  it("when the session isn't the verified Owner's, the request is cross-site or a GET, then nothing is made and nothing is counted", async () => {
    await liveSet();
    const f = owner();
    const code = await totpNow();
    for (const r of [
      await make(f, await session(f, OWNER, false), code),
      await make(f, await session(f, VISITOR), code),
      await make(f, await session(f), code, { origin: "https://elsewhere.example.test" }),
      await make(f, "", code),
      await f.send(new Request(`${f.origin}${MAKE}`, { headers: { cookie: await session(f) } })),
    ])
      expect([303, 403, 405]).toContain(r.status);
    expect(await failures()).toBe(0);
    expect((await sets()).map((s) => s.id)).toEqual([OLD_SET]);
  });

  it("Given the pepper is missing or malformed, then no set can be made and no code is counted", async () => {
    for (const pepper of [undefined, "short"]) {
      const f = owner({ OWNER_BACKUP_PEPPER: pepper });
      const r = await make(f, await session(f), await totpNow());
      expect(r.status).toBe(503);
    }
    expect(await failures()).toBe(0);
    expect(await rows("owner_backup_sets")).toEqual([]);
  });

  it("Given making a new set fails partway, then the old set still works and nothing of the new set is kept", async () => {
    await liveSet();
    const f = owner();
    await db.prepare(`CREATE TRIGGER test_refuse_new_codes BEFORE INSERT ON owner_backup_codes WHEN NEW.set_id <> '${OLD_SET}' BEGIN SELECT RAISE(ABORT, 'test refuses'); END`).run();
    try {
      const r = await make(f, await session(f), await totpNow());
      expect(r.status).toBe(503);
    } finally {
      await db.prepare("DROP TRIGGER test_refuse_new_codes").run();
    }
    expect(await sets()).toEqual([{ id: OLD_SET, replaced: false }]);
    expect(await events()).not.toContain("owner_backup_set_made");
    expect(await releases(f, OLD)).toBe(true);
  });

  it("then no log line, Audit entry or alert holds a new code, its hash or the pepper", async () => {
    const f = owner();
    const { result: r, lines } = await captured(async () => make(f, await session(f), await totpNow()));
    const shown = ((await r.text()).match(SHOWN) ?? []) as string[];
    expect(shown).toHaveLength(10);
    const k = await key();
    const everything = JSON.stringify([lines, f.mail.sent, await rows("audit_log"), await rows("owner_alerts")]);
    for (const c of shown) for (const s of [c, plain(c), await backupCodeHash(k, plain(c))]) expect(everything).not.toContain(s);
    expect(everything).not.toContain(FIXTURE_PEPPER);
  });
});

describe("drawing a set (PR 2 code review note 3: code_hash is the key across sets)", () => {
  it("then ten distinct codes in their shown form, each hashing to its stored form", async () => {
    let n = 0;
    const drawn = await drawBackupSet(db, await key(), () => new Uint8Array(10).fill(n++));
    if (!drawn.ok || drawn.value === null) throw new Error("no set drawn");
    expect(drawn.value.shown).toHaveLength(10);
    expect(new Set(drawn.value.shown).size).toBe(10);
    expect(drawn.value.shown[0]).toBe(["AAAA", "AAAA", "AAAA", "AAAA"].join("-"));
    expect(drawn.value.hashes[0]).toBe(await backupCodeHash(await key(), "A".repeat(16)));
  });

  it("when a drawn code is already stored, then the set is drawn again", async () => {
    await liveSet(["A".repeat(16)]);
    // The first set holds the stored code (all-zero bytes); the second doesn't.
    let calls = 0;
    const drawn = await drawBackupSet(db, await key(), () => new Uint8Array(10).fill(calls++));
    expect(calls).toBe(20);
    if (!drawn.ok || drawn.value === null) throw new Error("no set drawn");
    expect(drawn.value.shown).not.toContain(["AAAA", "AAAA", "AAAA", "AAAA"].join("-"));
  });

  it("when every draw collides, then it gives up and answers null", async () => {
    await liveSet(["A".repeat(16)]);
    let calls = 0;
    const drawn = await drawBackupSet(db, await key(), () => new Uint8Array(10).fill(calls++ % 10));
    expect(drawn).toEqual({ ok: true, value: null });
  });
});
