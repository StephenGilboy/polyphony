// FER-0008 PR 2 (D-36): a backup code works wherever the Owner's TOTP code
// is asked for: the held Owner grant and the Owner's all-Grants view. A
// refused backup code stays in its field (D-123) on a no-store page and is
// never in a URL or a log line (plan review must-do 2). On real local D1
// and KV.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { backupCodeHash, ownerBackupKeyFrom } from "../../src/shell/owner_grant/backup.ts";
import { insertGrantsSession } from "../../src/shell/storage/index.ts";
import { identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor, registered, rows, waitingForm } from "./harness.ts";

freshStorePerTest();

// Synthetic secrets and codes for these tests only, never anyone's.
const FIXTURE_TOTP = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const FIXTURE_PEPPER = "c".repeat(43);
const CODE = ["ABCD", "EFGH", "JKLM", "NPQR"].join("-");
const WRONG = ["ZZZZ", "ZZZZ", "ZZZZ", "ZZZ2"].join("-");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;

type F = ReturnType<typeof fermataFor>;
const owner = (over: Record<string, unknown> = {}): F => fermataFor({ email: OWNER_EMAIL, over: { OWNER_TOTP_SECRET: FIXTURE_TOTP, OWNER_BACKUP_PEPPER: FIXTURE_PEPPER, ...over } });

/** The Owner's live set holding CODE. */
async function liveSet(): Promise<void> {
  const k = await ownerBackupKeyFrom({ OWNER_BACKUP_PEPPER: FIXTURE_PEPPER });
  if (k === null) throw new Error("fixture pepper refused");
  await db.prepare("INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES (?1, ?2, unixepoch() - 60)").bind("f".repeat(32), OWNER).run();
  await db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) VALUES (?1, ?2)").bind(await backupCodeHash(k, CODE.replace(/-/g, "")), "f".repeat(32)).run();
}

async function held(f: F): Promise<{ clientId: string; cookie: string }> {
  const clientId = await registered(f);
  const { challenge } = await pkce();
  const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
  const c = r.headers.getSetCookie().find((s) => s.startsWith(`${OWNER_GRANT_COOKIE}=`));
  if (r.status !== 200 || c === undefined) throw new Error(`not held: ${r.status}`);
  return { clientId, cookie: c.split(";")[0] ?? "" };
}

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

const spent = async () => (await rows("owner_backup_codes")).filter((c) => c["spent_at"] !== null).length;

describe("given a held Owner grant, when the Owner enters a backup code as shown", () => {
  it("then the Grant is released, the pending records a backup release, and the code is spent", async () => {
    await liveSet();
    const f = owner();
    const { cookie } = await held(f);
    const r = await post(f, "/oauth/owner-grant", cookie, CODE);
    expect(f.client.codeFrom(r)).not.toBeNull();
    expect((await rows("pending_owner_grants"))[0]).toMatchObject({ end_reason: "released", released_step: 0 });
    expect(await spent()).toBe(1);
    expect((await rows("owner_code_failures")).length).toBe(0);
  });

  it("then the same code on the next held grant is refused and stays in the field, and the code is spent only once", async () => {
    await liveSet();
    const f = owner();
    expect(f.client.codeFrom(await post(f, "/oauth/owner-grant", (await held(f)).cookie, CODE))).not.toBeNull();
    const again = await post(f, "/oauth/owner-grant", (await held(f)).cookie, CODE);
    expect(again.status).toBe(400);
    expect(await again.text()).toContain(`value="${CODE}"`);
    expect(await spent()).toBe(1);
  });
});

describe("given the Owner's Grants page, when the Owner enters a backup code at the step", () => {
  it("then the session is verified and the code is spent", async () => {
    await liveSet();
    const f = owner();
    const r = await post(f, "/oauth/grants/owner", await grantsSession(f), CODE.toLowerCase());
    expect(r.status).toBe(303);
    expect((await rows("grants_sessions"))[0]?.["owner_verified"]).toBe(1);
    expect(await spent()).toBe(1);
  });
});

describe("security: a refused backup code (plan review must-do 2)", () => {
  it("then the page is no-store, its URL and Location hold no code, and no log line or Audit entry has the code, its normal form or its hash", async () => {
    await liveSet();
    const f = owner();
    const { cookie } = await held(f);
    const { result: r, lines } = await captured(() => post(f, "/oauth/owner-grant", cookie, WRONG));
    expect(r.status).toBe(400);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("location")).toBeNull();
    const k = await ownerBackupKeyFrom({ OWNER_BACKUP_PEPPER: FIXTURE_PEPPER });
    if (k === null) throw new Error("fixture pepper refused");
    const forms = [WRONG, WRONG.replace(/-/g, ""), await backupCodeHash(k, WRONG.replace(/-/g, ""))];
    const stored = JSON.stringify([await rows("audit_log"), await rows("owner_code_failures"), await rows("owner_alerts")]);
    for (const s of forms) {
      expect(lines.join("\n")).not.toContain(s);
      expect(stored).not.toContain(s);
    }
    expect(f.mail.sent.map((m) => `${m.subject}\n${m.text}`).join("\n")).not.toContain(WRONG.replace(/-/g, ""));
  });

  it("then without OWNER_BACKUP_PEPPER a real code is refused like a wrong one, spends nothing, and still counts", async () => {
    await liveSet();
    const f = owner({ OWNER_BACKUP_PEPPER: undefined });
    const r = await post(f, "/oauth/owner-grant", (await held(f)).cookie, CODE);
    expect(r.status).toBe(400);
    expect(await spent()).toBe(0);
    expect((await rows("owner_code_failures")).length).toBe(1);
  });
});
