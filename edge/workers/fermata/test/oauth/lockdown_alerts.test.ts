// FER-0009 PR 5b (D-37, D-360; acceptance 6, security 5): after a press,
// every Grant gets its end entry and the library's record goes, best
// effort (the cutoff already refuses them all). Every Lockdown row, from
// the web or the terminal, is mailed to OWNER_EMAIL: at once after a web
// switch, and by the hourly cron for any row whose alert hasn't gone out.
// A sent alert sets the row's alerted_at; a failed send leaves it for the
// next run. On real local D1 and KV, with a recording send_email binding.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { describe, expect, it } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { lockdownMail } from "../../src/domain/lockdown/alert.ts";
import { revokeAll } from "../../src/shell/lockdown/revoke_all.ts";
import { fermataLog } from "../../src/shell/oauth/log.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { captured } from "../helpers.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { identityOf } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, auditFor, db, fermataFor, grantOf, holdClockPerTest, recordingMail, registered, rows } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// A synthetic secret for these tests only, never anyone's.
const FIXTURE_TOTP = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;

type F = ReturnType<typeof fermataFor>;
const owner = (over: Record<string, unknown> = {}): F => fermataFor({ email: OWNER_EMAIL, over: { OWNER_TOTP_SECRET: FIXTURE_TOTP, ...over } });

async function totpAt(offset: number): Promise<string> {
  const bytes = decodeOwnerTotpSecret(FIXTURE_TOTP);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000) + offset);
}

async function session(f: F): Promise<string> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await db
    .prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, 1)")
    .bind(await keyedHash(p.key, grantsSessionHashInput(id)), OWNER, Math.floor(Date.now() / 1000))
    .run();
  return `${GRANTS_COOKIE}=${id}`;
}

const switchTo = (f: F, cookie: string, state: string, code: string) =>
  f.send(new Request(`${f.origin}/oauth/grants/lockdown`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie }, body: new URLSearchParams({ state, code }).toString() }));

async function cron(f: F): Promise<void> {
  const ctx = createExecutionContext();
  await f.app.scheduled({ scheduledTime: Date.now(), cron: "17 * * * *" }, f.env, ctx);
  await waitOnExecutionContext(ctx);
}

const alerted = async () => (await rows("lockdown_events")).map((r) => r["alerted_at"] !== null);
const lockdownMails = (f: F) => f.mail.sent.filter((m) => m.subject.includes("Lockdown"));

describe("given the Owner presses the panic button, then clears it", () => {
  it("then each switch is mailed to the Owner at once, and its row says the alert went", async () => {
    const f = owner();
    const cookie = await session(f);
    expect((await switchTo(f, cookie, "on", await totpAt(-1))).status).toBe(303);
    expect((await switchTo(f, cookie, "off", await totpAt(0))).status).toBe(303);
    const sent = lockdownMails(f);
    expect(sent.map((m) => m.to)).toEqual([OWNER_EMAIL, OWNER_EMAIL]);
    expect(sent[0]?.subject).toBe("Lockdown was turned on for Example Site (staging)");
    expect(sent[1]?.subject).toBe("Lockdown was turned off for Example Site (staging)");
    expect(sent[0]?.text).toContain("from the Owner's Grants page");
    expect(await alerted()).toEqual([true, true]);
  });

  it("then a mail names no SubjectId and no other person's address", async () => {
    const f = owner();
    await switchTo(f, await session(f), "on", await totpAt(0));
    const text = JSON.stringify(lockdownMails(f));
    expect(text).not.toContain(OWNER);
    expect(text).not.toContain(VISITOR_EMAIL);
  });
});

describe("FU-980: given a Lockdown switched on or off, from the web or the terminal", () => {
  it("then its mail names the environment it came from, in the subject and the text, and never the other", () => {
    for (const state of ["on", "off"] as const)
      for (const via of ["web", "cli"] as const)
        for (const [environment, other] of [["staging", "production"], ["production", "staging"]] as const) {
          const m = lockdownMail({ to: OWNER_EMAIL, from: "sign-in@example.test", siteName: "Example Site", environment, alert: { state, via, at: 1_797_000_000 } });
          expect(m.subject).toContain(`Example Site (${environment})`);
          expect(m.text).toContain(`Example Site (${environment})`);
          expect(`${m.subject}${m.text}`).not.toContain(other);
        }
  });
});

describe("given a Lockdown row from the terminal (lockdown.sh)", () => {
  it("then the hourly cron mails it once, and a second run sends nothing", async () => {
    const f = owner();
    await db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'cli')").run();
    await cron(f);
    expect(lockdownMails(f)).toHaveLength(1);
    expect(lockdownMails(f)[0]?.text).toContain("from the terminal");
    expect(await alerted()).toEqual([true]);
    await cron(f);
    expect(lockdownMails(f)).toHaveLength(1);
  });

  it("FU-980: turned on and off again before the cron runs, then both mails say what happened and neither subject says what the state is", async () => {
    const f = owner();
    await db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'cli')").run();
    await db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('off', 'cli')").run();
    await cron(f);
    const subjects = lockdownMails(f).map((m) => m.subject);
    expect(subjects).toEqual(["Lockdown was turned on for Example Site (staging)", "Lockdown was turned off for Example Site (staging)"]);
    for (const s of subjects) expect(s).not.toMatch(/\bis\b|\bnow\b/);
    expect(lockdownMails(f)[1]?.text).toContain("People could sign in again from then.");
  });

  it("given the send fails, then the row stays un-alerted and the next run sends it", async () => {
    const broken = owner({ SIGN_IN_MAIL: recordingMail({ code: "E_DELIVERY_FAILED" }) });
    await db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'cli')").run();
    await cron(broken);
    expect(await alerted()).toEqual([false]);
    const f = owner();
    await cron(f);
    expect(lockdownMails(f)).toHaveLength(1);
    expect(await alerted()).toEqual([true]);
  });
});

describe("security: after a press, every Grant is revoked as a record (acceptance 6)", () => {
  it("then a Visitor's Grant and the Owner's own each get a revoked_by_owner entry and leave the library", async () => {
    const visitor = fermataFor();
    const v = await visitor.client.signInAndRedeem(await registered(visitor));
    const f = owner();
    const o = await f.client.signInAndRedeem(await registered(f));
    await switchTo(f, await session(f), "on", await totpAt(0));
    for (const token of [v.tokens.access_token, o.tokens.access_token]) {
      const id = grantOf(token);
      expect((await auditFor(id)).map((e) => e["event"])).toEqual(["granted", "revoked_by_owner"]);
      expect((await f.kv.list({ prefix: `grant:` })).keys.some((k) => k.name.endsWith(`:${id}`))).toBe(false);
    }
  });

  it("then a Grant that had already ended gets no second end entry", async () => {
    const f = owner();
    const clientId = await registered(f);
    const first = await f.client.signInAndRedeem(clientId);
    const id = grantOf(first.tokens.access_token);
    await db.prepare("INSERT INTO audit_log (event, subject_id, grant_id, client_id, client_name, scopes) SELECT 'revoked', subject_id, grant_id, client_id, client_name, scopes FROM audit_log WHERE grant_id = ?1 AND event = 'granted'").bind(id).run();
    await switchTo(f, await session(f), "on", await totpAt(0));
    expect((await auditFor(id)).map((e) => e["event"])).toEqual(["granted", "revoked"]);
  });
});

describe("given a Subject whose Grants fill more than one library page (PR 5b review)", () => {
  it("then revoke-all follows the cursor and ends every Grant, and a library that throws is logged, not thrown", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const ids = [grantOf((await f.client.signInAndRedeem(clientId)).tokens.access_token), grantOf((await f.client.signInAndRedeem(clientId)).tokens.access_token)];
    const subjectId = String((await rows("audit_log")).find((e) => e["event"] === "granted")?.["subject_id"]);
    const revoked: string[] = [];
    const item = (id: string) => ({ id, userId: subjectId, clientId, scope: [], metadata: {}, createdAt: 0 });
    const paged = {
      listUserGrants: async (_s: string, o?: { cursor?: string }) => (o?.cursor === "next" ? { items: [item(ids[1] ?? "")] } : { items: [item(ids[0] ?? "")], cursor: "next" }),
      revokeGrant: async (id: string) => void revoked.push(id),
    } as unknown as OAuthHelpers;
    const { lines } = await captured(() => revokeAll(db, paged, fermataLog("staging")));
    expect(revoked).toEqual(ids);
    for (const id of ids) expect((await auditFor(id)).map((e) => e["event"])).toEqual(["granted", "revoked_by_owner"]);
    expect(lines.join("\n")).toContain('"outcome":"lockdown_revoked_all"');

    const broken = { listUserGrants: async () => Promise.reject(new Error("library down")) } as unknown as OAuthHelpers;
    const after = await captured(() => revokeAll(db, broken, fermataLog("staging")));
    expect(after.lines.join("\n")).toContain('"outcome":"lockdown_revoke_failed"');
  });
});
