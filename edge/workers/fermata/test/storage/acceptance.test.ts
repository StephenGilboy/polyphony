// FER-0002 acceptance, in the Workers runtime against real local D1 (D-27),
// with Fermata's migrations applied (setup.ts). Synthetic `example.test`
// addresses and fixture SubjectIds only.
import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { type AuditEntry, makeAuditEntry, makeAuditQuery } from "../../src/domain/audit/audit.ts";
import { makeSubject } from "../../src/domain/subject/subject.ts";
import {
  appendAudit,
  consumeSignInLink,
  consumeSignInLinkFrom,
  insertSignInLink,
  insertSignInLinkRequest,
  readAudit,
  recordGranted,
  recordLastUsed,
  recordSubject,
} from "../../src/shell/storage/index.ts";
import { identityOf } from "../fixtures/config.ts";
import { CLIENT, OTHER_CLIENT, SCOPES, d1Now, db, email, rows, subjectId, tokenHash, freshStorePerTest } from "./fixtures.ts";

freshStorePerTest();

const VISITOR = subjectId("Visitor");
const OTHER = subjectId("Other");
const OWNER = identityOf("staging").ownerSubjectId;

function entry(input: Parameters<typeof makeAuditEntry>[0]): AuditEntry {
  const r = makeAuditEntry(input);
  if (!r.ok) throw new Error(`refused: ${r.error.code} ${r.error.field}`);
  return r.value;
}

function granted(subject: string, grantId: string, client = CLIENT, scopes = SCOPES): AuditEntry {
  return entry({ event: "granted", subjectId: subject, grantId, client, scopes });
}

async function ok<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(`storage refused: ${JSON.stringify(r.error)}`);
  return r.value;
}

async function lastUsedOf(grantId: string): Promise<number | null | undefined> {
  const r = await db.prepare("SELECT last_used_at FROM last_used WHERE grant_id = ?1").bind(grantId).first<{ last_used_at: number | null }>();
  return r === null ? undefined : r.last_used_at;
}

describe("given a Visitor signs in for the first time", () => {
  it("given a new Subject, when it is recorded, then one row holds their SubjectId and email", async () => {
    const s = makeSubject(email("visitor"), VISITOR);
    if (!s.ok) throw new Error("fixture");
    expect(await recordSubject(db, s.value)).toEqual({ ok: true, value: { subjectId: VISITOR, email: email("visitor") } });
    const all = await rows("subjects");
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ subject_id: VISITOR, email: email("visitor") });
    expect(typeof all[0]?.["created_at"]).toBe("number");
  });

  it("given the Subject was recorded, when they sign in again, then the same row is reused and nothing is added", async () => {
    const s = makeSubject(email("visitor"), VISITOR);
    if (!s.ok) throw new Error("fixture");
    await ok(recordSubject(db, s.value));
    const before = await rows("subjects");
    expect(await recordSubject(db, s.value)).toEqual({ ok: true, value: { subjectId: VISITOR, email: email("visitor") } });
    expect(await rows("subjects")).toEqual(before);
  });
});

describe("given a Grant's tokens were accepted", () => {
  it("given a Grant is made, when it is recorded, then its granted entry and its last-used row (no time yet) are written", async () => {
    await ok(recordGranted(db, granted(VISITOR, "grant-a"), 0));
    expect(await lastUsedOf("grant-a")).toBeNull();
    const audit = await rows("audit_log");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ event: "granted", subject_id: VISITOR, grant_id: "grant-a" });
  });

  it("given two Grants, when last-used is recorded for one, then its time is updated and the other's is not", async () => {
    await ok(recordGranted(db, granted(VISITOR, "grant-a"), 0));
    await ok(recordGranted(db, granted(VISITOR, "grant-b"), 0));
    expect(await recordLastUsed(db, "grant-a", 2_000_000_000)).toEqual({ ok: true, value: true });
    expect(await lastUsedOf("grant-a")).toBe(2_000_000_000);
    expect(await lastUsedOf("grant-b")).toBeNull();
  });

  it("given a later last-used time, when recorded, then it moves the time on; an earlier or equal one never moves it back", async () => {
    await ok(recordGranted(db, granted(VISITOR, "grant-a"), 0));
    await ok(recordLastUsed(db, "grant-a", 2_000_000_100));
    expect(await recordLastUsed(db, "grant-a", 2_000_000_050)).toEqual({ ok: true, value: false });
    expect(await recordLastUsed(db, "grant-a", 2_000_000_100)).toEqual({ ok: true, value: false });
    expect(await lastUsedOf("grant-a")).toBe(2_000_000_100);
    expect(await recordLastUsed(db, "grant-a", 2_000_000_200)).toEqual({ ok: true, value: true });
    expect(await lastUsedOf("grant-a")).toBe(2_000_000_200);
  });

  it("given a report inside a minute of the last one (another isolate's), when recorded, then nothing changes; a minute on, it moves (D-09)", async () => {
    await ok(recordGranted(db, granted(VISITOR, "grant-a"), 0));
    await ok(recordLastUsed(db, "grant-a", 2_000_000_000));
    expect(await recordLastUsed(db, "grant-a", 2_000_000_059)).toEqual({ ok: true, value: false });
    expect(await lastUsedOf("grant-a")).toBe(2_000_000_000);
    expect(await recordLastUsed(db, "grant-a", 2_000_000_060)).toEqual({ ok: true, value: true });
    expect(await lastUsedOf("grant-a")).toBe(2_000_000_060);
  });
});

describe("given a Grant is made", () => {
  it("given its last-used row can't be written, when it is recorded, then its granted entry isn't written either (one batch)", async () => {
    await ok(recordGranted(db, granted(VISITOR, "grant-a"), 0));
    const before = await rows("audit_log");
    // The same Grant id again: the last-used insert (second statement) fails.
    const again = await recordGranted(db, granted(VISITOR, "grant-a", OTHER_CLIENT), 0);
    expect(again.ok).toBe(false);
    expect(await rows("audit_log")).toEqual(before);
  });

  it("given an entry that is not `granted`, when recorded as a Grant made, then it is refused and nothing is written", async () => {
    const r = await recordGranted(db, entry({ event: "refreshed", subjectId: VISITOR, grantId: "grant-a", client: CLIENT, scopes: SCOPES }), 0);
    expect(r).toEqual({ ok: false, error: { code: "not_granted" } });
    expect(await rows("audit_log")).toEqual([]);
    expect(await rows("last_used")).toEqual([]);
  });
});

describe("given a Grant is granted, refreshed, revoked or expires", () => {
  it("when Fermata records each, then an Audit entry holds the event, the SubjectId, the client, the Scopes and D1's time", async () => {
    const t0 = await d1Now();
    await ok(recordGranted(db, granted(VISITOR, "grant-a", CLIENT, "public private:notes"), 0));
    // A Grant ends once (FER-0004's audit_log_one_end): revoked for one Grant, expired for another.
    await ok(recordGranted(db, granted(VISITOR, "grant-b", CLIENT, "public private:notes"), 0));
    for (const [event, grantId] of [["refreshed", "grant-a"], ["revoked", "grant-a"], ["expired", "grant-b"]] as const) {
      await ok(appendAudit(db, entry({ event, subjectId: VISITOR, grantId, client: CLIENT, scopes: "public private:notes" })));
    }
    const t1 = await d1Now();
    const audit = await rows("audit_log");
    expect(audit.map((r) => [r["event"], r["grant_id"]])).toEqual([["granted", "grant-a"], ["granted", "grant-b"], ["refreshed", "grant-a"], ["revoked", "grant-a"], ["expired", "grant-b"]]);
    for (const r of audit) {
      expect(r).toMatchObject({ subject_id: VISITOR, client_id: CLIENT.id, client_name: CLIENT.name, scopes: "public private:notes" });
      expect(r["at"]).toBeGreaterThanOrEqual(t0);
      expect(r["at"]).toBeLessThanOrEqual(t1);
    }
  });
});

describe("given the Owner grant events of D-34", () => {
  it("when they are recorded, then they use the same Audit log with their own event names", async () => {
    await ok(appendAudit(db, entry({ event: "owner_grant_requested", subjectId: OWNER, client: CLIENT, scopes: "private:notes" })));
    await ok(appendAudit(db, entry({ event: "owner_totp_failed", subjectId: OWNER })));
    await ok(appendAudit(db, entry({ event: "owner_backup_code_used", subjectId: OWNER })));
    await ok(appendAudit(db, entry({ event: "owner_grant_denied", subjectId: OWNER, client: CLIENT, scopes: "private:notes" })));
    await ok(appendAudit(db, entry({ event: "owner_grant_expired", subjectId: OWNER, client: CLIENT, scopes: "private:notes" })));
    await ok(recordGranted(db, granted(OWNER, "grant-owner", CLIENT, "private:notes"), 0));
    await ok(appendAudit(db, entry({ event: "owner_grant_released", subjectId: OWNER, grantId: "grant-owner", client: CLIENT, scopes: "private:notes" })));
    const page = await ok(readAudit(db, await ok(Promise.resolve(makeAuditQuery({ subjectId: OWNER })))));
    expect(page.entries.map((e) => e.event)).toEqual([
      "owner_grant_released",
      "granted",
      "owner_grant_expired",
      "owner_grant_denied",
      "owner_backup_code_used",
      "owner_totp_failed",
      "owner_grant_requested",
    ]);
  });
});

describe("given an Audit log", () => {
  async function seed(): Promise<void> {
    await ok(recordGranted(db, granted(VISITOR, "grant-a"), 0));
    await ok(recordGranted(db, granted(OTHER, "grant-b"), 0));
    await ok(recordGranted(db, granted(VISITOR, "grant-c"), 0));
    await ok(appendAudit(db, entry({ event: "refreshed", subjectId: VISITOR, grantId: "grant-a", client: CLIENT, scopes: SCOPES })));
    await ok(appendAudit(db, entry({ event: "revoked", subjectId: OTHER, grantId: "grant-b", client: CLIENT, scopes: SCOPES })));
  }
  const query = (q: Parameters<typeof makeAuditQuery>[0]) => {
    const r = makeAuditQuery(q);
    if (!r.ok) throw new Error("fixture");
    return r.value;
  };
  const summary = (p: { entries: readonly { event: string; grantId: string | null }[] }) => p.entries.map((e) => `${e.event}:${e.grantId}`);

  it("when the Owner's view reads it, then every entry comes back newest first with its fields", async () => {
    await seed();
    const page = await ok(readAudit(db, query({})));
    expect(summary(page)).toEqual(["revoked:grant-b", "refreshed:grant-a", "granted:grant-c", "granted:grant-b", "granted:grant-a"]);
    expect(page.next).toBeNull();
    const top = page.entries[0];
    expect(top).toMatchObject({ event: "revoked", subjectId: OTHER, grantId: "grant-b", client: CLIENT, scopes: SCOPES });
    expect(typeof top?.id).toBe("number");
    expect(typeof top?.at).toBe("number");
  });

  it("when the connection page reads one Subject's, then only that Subject's entries come back, newest first", async () => {
    await seed();
    expect(summary(await ok(readAudit(db, query({ subjectId: VISITOR }))))).toEqual(["refreshed:grant-a", "granted:grant-c", "granted:grant-a"]);
  });

  it("when filtered by Grant, or by Subject and Grant, then only that Grant's entries come back", async () => {
    await seed();
    expect(summary(await ok(readAudit(db, query({ grantId: "grant-a" }))))).toEqual(["refreshed:grant-a", "granted:grant-a"]);
    expect(summary(await ok(readAudit(db, query({ subjectId: VISITOR, grantId: "grant-a" }))))).toEqual(["refreshed:grant-a", "granted:grant-a"]);
    expect(summary(await ok(readAudit(db, query({ subjectId: OTHER, grantId: "grant-a" }))))).toEqual([]);
  });

  it("when read a page at a time, then the cursor carries on where the last page stopped, with no entry twice or missed", async () => {
    await seed();
    const first = await ok(readAudit(db, query({ limit: 2 })));
    expect(summary(first)).toEqual(["revoked:grant-b", "refreshed:grant-a"]);
    expect(first.next).not.toBeNull();
    const second = await ok(readAudit(db, query({ limit: 2, before: first.next ?? 0 })));
    expect(summary(second)).toEqual(["granted:grant-c", "granted:grant-b"]);
    const third = await ok(readAudit(db, query({ limit: 2, before: second.next ?? 0 })));
    expect(summary(third)).toEqual(["granted:grant-a"]);
    expect(third.next).toBeNull();
  });
});

describe("given a Sign-in link record", () => {
  it("when it is consumed, then the caller gets its email and creation time once", async () => {
    await ok(insertSignInLink(db, { tokenHash: tokenHash(1), email: email("visitor"), createdAt: 2_000_000_000 }));
    expect(await consumeSignInLink(db, tokenHash(1), 2_000_000_060)).toEqual({ ok: true, value: { email: email("visitor"), createdAt: 2_000_000_000 } });
    const [row] = await rows("sign_in_links");
    expect(row).toMatchObject({ token_hash: tokenHash(1), used_at: 2_000_000_060 });
  });

  it("when it is consumed a second time, then the answer is the same as for a link that never existed", async () => {
    await ok(insertSignInLink(db, { tokenHash: tokenHash(1), email: email("visitor"), createdAt: 2_000_000_000 }));
    await ok(consumeSignInLink(db, tokenHash(1), 2_000_000_060));
    const second = await consumeSignInLink(db, tokenHash(1), 2_000_000_061);
    const unknown = await consumeSignInLink(db, tokenHash(2), 2_000_000_061);
    expect(second).toEqual({ ok: true, value: null });
    expect(unknown).toEqual(second);
  });
});

describe("security: given a Sign-in link kept with its asking browser's hash (FER-0003 PR 2, D-266)", () => {
  const browser = "b".repeat(64);
  const other = "c".repeat(64);
  const link = { tokenHash: tokenHash(1), email: email("visitor"), createdAt: 2_000_000_000 };
  it("when another browser's hash consumes it, then nothing is consumed; when the asking browser's does, it is consumed once", async () => {
    await ok(insertSignInLinkRequest(db, link, { authQuery: "client_id=c&state=s", browserHash: browser }));
    expect(await consumeSignInLinkFrom(db, tokenHash(1), other, 2_000_000_060)).toEqual({ ok: true, value: null });
    expect((await rows("sign_in_links"))[0]).toMatchObject({ used_at: null });
    expect(await consumeSignInLinkFrom(db, tokenHash(1), browser, 2_000_000_061)).toEqual({ ok: true, value: { email: email("visitor"), createdAt: 2_000_000_000 } });
    expect((await rows("sign_in_links"))[0]).toMatchObject({ used_at: 2_000_000_061 });
    expect(await consumeSignInLinkFrom(db, tokenHash(1), browser, 2_000_000_062)).toEqual({ ok: true, value: null });
  });

  it("when a link was stored without a request, then no browser can consume it", async () => {
    await ok(insertSignInLink(db, link));
    expect(await consumeSignInLinkFrom(db, tokenHash(1), browser, 2_000_000_060)).toEqual({ ok: true, value: null });
    expect((await rows("sign_in_links"))[0]).toMatchObject({ used_at: null });
  });
});

describe("Grant state is never stored in these tables (D-26)", () => {
  it("no table has a column for a Grant's expiry, revocation, status or liveness", async () => {
    for (const table of ["subjects", "last_used", "audit_log", "sign_in_links"]) {
      const cols = (await db.prepare("SELECT name FROM pragma_table_info(?1)").bind(table).all<{ name: string }>()).results.map((c) => c.name);
      expect(cols.length, table).toBeGreaterThan(0);
      for (const c of cols) expect(c, `${table}.${c}`).not.toMatch(/expir|revok|status|live|active|valid|state|ttl/i);
    }
  });

  it("the last-used table holds only the Grant id, its SubjectId and the time", async () => {
    const cols = (await db.prepare("SELECT name FROM pragma_table_info('last_used')").all<{ name: string }>()).results.map((c) => c.name);
    expect(cols.sort()).toEqual(["grant_id", "last_used_at", "subject_id"]);
  });
});

describe("Fermata's D1 migrations (D-47)", () => {
  it("create every table empty", async () => {
    for (const table of ["subjects", "last_used", "audit_log", "sign_in_links"] as const) {
      expect(await rows(table), table).toEqual([]);
    }
  });

  it("applying them again changes nothing, by the migrations table or statement by statement", async () => {
    const schema = async () => (await db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY name").all()).results;
    const before = await schema();
    const migrations = (env as unknown as { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] }).TEST_MIGRATIONS;
    await applyD1Migrations(db, migrations);
    for (const m of migrations) for (const q of m.queries) await db.prepare(q).run();
    expect(await schema()).toEqual(before);
    for (const table of ["subjects", "last_used", "audit_log", "sign_in_links", "sign_in_link_requests", "grants_link_requests", "grants_sessions"] as const) expect(await rows(table)).toEqual([]);
  });

  it("are the planned files, in order (FER-0004 adds the one-end index, FER-0003 the links' requests, FER-0005 the Grants page's, FER-0007 the Owner grants' and their used-step guard, FER-0008 the backup codes, FU-725 the retired refresh tokens, FER-0009 Lockdown, FER-0010 the retention indexes, the alert about a jump in Sign-in mail, FER-0013 the Owner sessions and confirmations, FER-0019 the held requests, and FER-0027 the Owner notices)", () => {
    const migrations = (env as unknown as { TEST_MIGRATIONS: { name: string }[] }).TEST_MIGRATIONS;
    expect(migrations.map((m) => m.name)).toEqual(["0001_fermata_storage.sql", "0002_sign_in_links.sql", "0003_audit_one_end.sql", "0004_sign_in_link_request.sql", "0005_grants.sql", "0006_owner_grants.sql", "0007_guard_owner_grants.sql", "0008_owner_backup_codes.sql", "0010_retired_refresh_tokens.sql", "0011_lockdown.sql", "0012_retention.sql", "0013_owner_totp_enrolments.sql", "0014_sign_in_volume_alert.sql", "0015_owner_sessions.sql", "0016_owner_confirmations.sql", "0017_owner_held_requests.sql", "0018_owner_notices.sql"]);
  });
});
