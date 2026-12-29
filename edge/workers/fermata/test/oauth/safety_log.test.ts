// OPS-0005 PR 4 (D-398): the safety log. What a restore of an older copy
// must not undo is written to Fermata's own R2 bucket before the D1 change
// it is about, and a change whose entry can't be written isn't made, except
// a press of the panic button, which never waits. The hourly run adds what
// is missing. On real local D1, KV and R2.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { type R2Source, readR2 } from "@polyphony/backup";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { SAFETY_LOG_DAYS } from "../../src/domain/safety_log/entry.ts";
import { backup } from "../../src/shell/backup.ts";
import { grantsPage } from "../../src/shell/grants_view/page.ts";
import { backupCodeHash, ownerBackupKeyFrom } from "../../src/shell/owner_grant/backup.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { recordSubject } from "../../src/shell/storage/index.ts";
import { LIFETIMES, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { mailedCode } from "./owner_harness.ts";
import { FULL_LOG, VISITOR_EMAIL, db, fermataFor, registered, rows, safetyLog, waitingForm } from "./harness.ts";

freshStorePerTest();

// Synthetic secrets, keys and codes for these tests only, never anyone's.
const TOTP = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const SEAL_KEY = ["QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNk", "ZWY"].join("");
const PEPPER = "k".repeat(43);
const CODE = ["ABCD", "EFGH", "JKLM", "NPQR"].join("-");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;
const VISITOR = `${"v".repeat(42)}A`;
const SET = "f".repeat(32);
const DAY = 24 * 60 * 60;

type F = ReturnType<typeof fermataFor> & { readonly clock: { now: number } };
const seconds = () => Math.floor(Date.now() / 1000);
const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function owner(over: Record<string, unknown> = {}): F {
  const clock = { now: seconds() };
  const f = fermataFor({
    email: OWNER_EMAIL,
    grants: grantsPage({ verify: async () => true, now: () => clock.now, random }),
    over: { OWNER_TOTP_SECRET: TOTP, OWNER_TOTP_KEY: SEAL_KEY, OWNER_BACKUP_PEPPER: PEPPER, FERMATA_LIFETIMES: JSON.stringify({ ...LIFETIMES, sign_in_link: 900 }), ...over },
  });
  return { ...f, clock };
}

async function totp(f: F, secret = TOTP, offset = 0): Promise<string> {
  const bytes = decodeOwnerTotpSecret(secret);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(f.clock.now / 30) + offset);
}

async function liveSet(at = seconds() - 60): Promise<void> {
  const k = await ownerBackupKeyFrom({ OWNER_BACKUP_PEPPER: PEPPER });
  if (k === null) throw new Error("fixture pepper refused");
  await db.prepare("INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES (?1, ?2, ?3)").bind(SET, OWNER, at).run();
  await db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) VALUES (?1, ?2)").bind(await backupCodeHash(k, CODE.replace(/-/g, "")), SET).run();
}

async function session(f: F, subjectId = OWNER, verified = true): Promise<string> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  const id = random();
  await db
    .prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, ?4)")
    .bind(await keyedHash(p.key, grantsSessionHashInput(id)), subjectId, f.clock.now, verified ? 1 : 0)
    .run();
  return `${GRANTS_COOKIE}=${id}`;
}

const post = (f: F, path: string, cookie: string, body: Record<string, string>) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie }, body: new URLSearchParams(body).toString() }));

async function held(f: F): Promise<string> {
  const { challenge } = await pkce();
  const r = await f.client.authorize({ clientId: await registered(f), redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
  const c = r.headers.getSetCookie().find((s) => s.startsWith(`${OWNER_GRANT_COOKIE}=`));
  if (r.status !== 200 || c === undefined) throw new Error(`not held: ${r.status}`);
  return c.split(";")[0] ?? "";
}

async function cron(f: F): Promise<void> {
  const ctx = createExecutionContext();
  await f.app.scheduled({ scheduledTime: Date.now(), cron: "17 * * * *" }, f.env, ctx);
  await waitOnExecutionContext(ctx);
}

const kinds = async () => Object.keys(await safetyLog()).map((k) => k.split("/")[1]).toSorted();
const spent = async () => (await rows("owner_backup_codes")).filter((c) => c["spent_at"] !== null).length;
const problems = (lines: readonly string[]) => lines.filter((l) => l.includes("safety_log_failed")).length;

/** Starts a new authenticator with `code` and the mailed one (FER-0019), and answers its secret. */
async function start(f: F, cookie: string, code: string): Promise<string> {
  await post(f, "/oauth/grants/authenticator", cookie, { code });
  const text = await (await post(f, "/oauth/grants/inbox-code", cookie, { purpose: "authenticator", code: mailedCode(f) })).text();
  const secret = text.match(/secret=([A-Z2-7]{32})/)?.[1];
  if (secret === undefined) throw new Error("no secret shown");
  f.clock.now += 30;
  return secret;
}

/** Every change the log must hold first: how to make it, the entries it leaves, and whether D1 changed. */
const CHANGES = [
  {
    name: "Forget me",
    logged: ["forgotten"],
    async act(f: F) {
      await recordSubject(db, { subjectId: VISITOR, email: VISITOR_EMAIL });
      return post(f, "/oauth/grants/forget", await session(f, VISITOR, false), { confirm: "yes" });
    },
    changed: async () => (await rows("audit_log")).some((e) => e["event"] === "forgotten"),
  },
  {
    name: "a backup code spent on a held Owner grant",
    logged: ["backup-spent"],
    async act(f: F) {
      await liveSet();
      const cookie = await held(f);
      return post(f, "/oauth/owner-grant", cookie, Object.fromEntries(new URLSearchParams(await waitingForm(f, cookie, CODE))));
    },
    changed: async () => (await spent()) === 1,
  },
  {
    name: "a backup code spent at the Owner step",
    logged: ["backup-spent"],
    async act(f: F) {
      await liveSet();
      return post(f, "/oauth/grants/owner", await session(f, OWNER, false), { code: CODE });
    },
    changed: async () => (await spent()) === 1,
  },
  {
    name: "a backup code spent on starting a new authenticator",
    logged: ["backup-spent"],
    async act(f: F) {
      await liveSet();
      return post(f, "/oauth/grants/authenticator", await session(f), { code: CODE });
    },
    changed: async () => (await spent()) === 1,
  },
  {
    name: "a new backup set made with a backup code",
    logged: ["backup-set", "backup-spent"],
    async act(f: F) {
      await liveSet();
      const cookie = await session(f);
      const asked = await post(f, "/oauth/grants/backup-codes", cookie, { code: CODE });
      return asked.status === 303 ? post(f, "/oauth/grants/inbox-code", cookie, { purpose: "backup_codes", code: mailedCode(f) }) : asked;
    },
    changed: async () => (await rows("owner_backup_sets")).length === 2 || (await spent()) === 1,
  },
  {
    name: "a backup code spent on clearing Lockdown",
    // What follows the answer adds everything the log lacks: the set and the press this test put in D1 too.
    logged: ["backup-set", "backup-spent", "lockdown", "lockdown"],
    async act(f: F) {
      await liveSet();
      await db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'cli')").run();
      return post(f, "/oauth/grants/lockdown", await session(f), { state: "off", code: CODE });
    },
    changed: async () => (await rows("lockdown_events")).length === 2,
  },
] as const;

describe("given a change a restore must not undo", () => {
  it.each(CHANGES)("when it is $name, then the log holds it", async ({ act, changed, logged }) => {
    const r = await act(owner());
    expect(r.status).toBeLessThan(400);
    expect(await changed()).toBe(true);
    expect(await kinds()).toEqual(logged);
  });

  it.each(CHANGES)("when it is $name and the log can't be written, then it answers 503, says so once and changes nothing", async ({ act, changed }) => {
    const { result, lines } = await captured(() => act(owner({ SAFETY_LOG: FULL_LOG })));
    expect(result.status).toBe(503);
    expect(await changed()).toBe(false);
    expect(problems(lines)).toBe(1);
  });

  it("when the bucket isn't bound at all, then it answers 503 too", async () => {
    const r = await CHANGES[0].act(owner({ SAFETY_LOG: undefined }));
    expect(r.status).toBe(503);
    expect(await CHANGES[0].changed()).toBe(false);
  });

  it("when a TOTP step is used, then nothing is logged: a restore can't make it work again", async () => {
    const f = owner();
    expect((await post(f, "/oauth/grants/owner", await session(f, OWNER, false), { code: await totp(f) })).status).toBe(303);
    expect(await kinds()).toEqual([]);
  });
});

describe("given a new authenticator", () => {
  it("when it is confirmed, then the log names it and the starting secret it replaced, and the set it replaced when it began with a backup code", async () => {
    await liveSet();
    const f = owner();
    const cookie = await session(f);
    const secret = await start(f, cookie, CODE);
    expect((await post(f, "/oauth/grants/authenticator/confirm", cookie, { code: await totp(f, secret) })).status).toBe(200);
    const [enrolment] = await rows("owner_totp_enrolments");
    const log = await safetyLog();
    expect(log[`log/authenticator/${String(enrolment?.["enrolment_id"])}.json`]).toEqual({ v: 1, kind: "authenticator", at: f.clock.now, id: enrolment?.["enrolment_id"], replacesFp: enrolment?.["replaces_fp"] });
    const made = (await rows("owner_backup_sets")).find((s) => s["set_id"] !== SET);
    expect(log[`log/backup-set/${String(made?.["set_id"])}.json`]).toEqual({ v: 1, kind: "backup-set", at: f.clock.now, id: made?.["set_id"] });
    // The hourly run writes the same entries again from D1 when they are gone.
    await (owner().env["SAFETY_LOG"] as { delete(keys: string[]): Promise<void> }).delete(Object.keys(log));
    await cron(owner());
    expect(await safetyLog()).toMatchObject(log);
  });

  it("when the log can't be written, then the old authenticator stays", async () => {
    const f = owner();
    const cookie = await session(f);
    const secret = await start(f, cookie, await totp(f));
    f.env["SAFETY_LOG"] = FULL_LOG;
    expect((await post(f, "/oauth/grants/authenticator/confirm", cookie, { code: await totp(f, secret) })).status).toBe(503);
    expect((await rows("owner_totp_enrolments")).map((r) => r["confirmed_at"])).toEqual([null]);
  });
});

describe("given the panic button", () => {
  it("when it is pressed with a backup code, then the log gets the press and the code after it", async () => {
    await liveSet();
    const f = owner();
    expect((await post(f, "/oauth/grants/lockdown", await session(f), { state: "on", code: CODE })).headers.get("location")).toBe("/oauth/grants?lockdown=on");
    const [row] = await rows("lockdown_events");
    expect((await safetyLog())[`log/lockdown/${String(row?.["at"])}-1-on.json`]).toEqual({ v: 1, kind: "lockdown", at: row?.["at"], id: "1", state: "on" });
    expect(await kinds()).toEqual(["backup-set", "backup-spent", "lockdown"]);
  });

  it("when the log can't be written, then Lockdown is on all the same, and the next hourly run adds the entry", async () => {
    const f = owner();
    f.env["SAFETY_LOG"] = FULL_LOG;
    const { result, lines } = await captured(async () => post(f, "/oauth/grants/lockdown", await session(f), { state: "on", code: await totp(f) }));
    expect(result.headers.get("location")).toBe("/oauth/grants?lockdown=on");
    expect((await rows("lockdown_events")).length).toBe(1);
    expect(problems(lines)).toBe(1);
    expect(await kinds()).toEqual([]);
    await cron(owner());
    expect(await kinds()).toEqual(["lockdown"]);
  });
});

describe("given the panic button and a backup code, with the log down", () => {
  it("when it is pressed, then Lockdown is on without waiting, and the next hourly run adds the press and the code", async () => {
    await liveSet();
    const f = owner({ SAFETY_LOG: FULL_LOG });
    const { result } = await captured(async () => post(f, "/oauth/grants/lockdown", await session(f), { state: "on", code: CODE }));
    expect(result.headers.get("location")).toBe("/oauth/grants?lockdown=on");
    expect((await rows("lockdown_events")).length).toBe(1);
    await cron(owner());
    expect(await kinds()).toEqual(["backup-set", "backup-spent", "lockdown"]);
  });
});

describe("given the hourly run", () => {
  it("when D1 holds facts the log lacks, then it adds each once, a press from the terminal included", async () => {
    await liveSet();
    await db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'cli')").run();
    await cron(owner());
    const first = await safetyLog();
    expect(await kinds()).toEqual(["backup-set", "lockdown"]);
    const puts: string[] = [];
    const real = owner().env["SAFETY_LOG"] as { list(o: unknown): Promise<unknown> };
    await cron(owner({ SAFETY_LOG: { list: (o: unknown) => real.list(o), put: async (k: string) => void puts.push(k) } }));
    expect(puts).toEqual([]);
    expect(await safetyLog()).toEqual(first);
  });

  it("when the log takes more than one page to list, then an entry on a later page isn't written again", async () => {
    await liveSet();
    const puts: string[] = [];
    const pages: Record<string, unknown> = { "": { objects: [], truncated: true, cursor: "2" }, "2": { objects: [{ key: `log/backup-set/${SET}.json` }], truncated: false } };
    await cron(owner({ SAFETY_LOG: { list: async (o: { cursor?: string }) => pages[o.cursor ?? ""], put: async (k: string) => void puts.push(k) } }));
    expect(puts).toEqual([]);
  });

  it("when a fact is so old the bucket has deleted its entry, then it isn't put back", async () => {
    await liveSet(seconds() - SAFETY_LOG_DAYS * DAY);
    await cron(owner());
    expect(await kinds()).toEqual([]);
  });

  it("when D1 or the bucket can't be read, then it says so and the rest of the run goes on", async () => {
    await liveSet();
    const { lines } = await captured(() => cron(owner({ SAFETY_LOG: FULL_LOG })));
    expect(problems(lines)).toBe(1);
    expect(lines.some((l) => l.includes("retention_ran"))).toBe(true);
  });
});

describe("security: what the log holds", () => {
  it("when every kind of entry is written, then none holds an email, a code or a hash of one", async () => {
    await liveSet();
    const f = owner();
    const cookie = await session(f);
    const secret = await start(f, cookie, CODE);
    await post(f, "/oauth/grants/authenticator/confirm", cookie, { code: await totp(f, secret) });
    await CHANGES[0].act(f);
    await db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'cli')").run();
    await cron(f);
    expect([...new Set(await kinds())]).toEqual(["authenticator", "backup-set", "backup-spent", "forgotten", "lockdown"]);
    const all = JSON.stringify(await safetyLog());
    const hashes = (await rows("owner_backup_codes")).map((c) => String(c["code_hash"]));
    for (const secretValue of ["@", CODE, CODE.replace(/-/g, ""), secret, TOTP, ...hashes]) expect(all).not.toContain(secretValue);
    for (const [key, entry] of Object.entries(await safetyLog())) {
      const own = { forgotten: ["subject"], authenticator: ["replacesFp"], "backup-set": [], "backup-spent": [], lockdown: ["state"] }[String(entry["kind"])];
      expect(Object.keys(entry), key).toEqual(["v", "kind", "at", "id", ...(own ?? [])]);
    }
  });

  it("when Fermata is copied, then the log goes with it", async () => {
    const f = owner();
    await CHANGES[0].act(f);
    const store = backup.stores.find((s) => s.store === "safety");
    if (store?.kind !== "r2") throw new Error("no safety log declared");
    const { part } = await readR2(store, f.env["SAFETY_LOG"] as R2Source);
    expect(part.entries.map((e) => e.key)).toEqual(Object.keys(await safetyLog()));
    expect(part.entries).toHaveLength(1);
  });
});
