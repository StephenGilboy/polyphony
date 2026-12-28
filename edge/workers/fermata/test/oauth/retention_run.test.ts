// FER-0010 PR 2: the scheduled retention run on real local D1 (D-39, D-364).
// Rows are written with their times set back, the Audit log's own-time
// trigger dropped for the test (its year guard stays, so the run's cutoff
// is proven to pass it). Each acceptance and security line of the run has
// a test here; the cutoffs themselves are Counterpoint's (retention_rules.rs).
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { beforeEach, describe, expect, it } from "vitest";
import { fermataLog } from "../../src/shell/oauth/log.ts";
import { AUDIT_BATCHES_MAX, RETENTION_BATCH, SUBJECT_BATCH, SUBJECT_PAGES_MAX, retentionRun } from "../../src/shell/retention/run.ts";
import { recordLastUsed, recordSubject } from "../../src/shell/storage/index.ts";
import { captured } from "../helpers.ts";
import { d1Now, db, email, freshStorePerTest, rows, subjectId as fixtureId, tokenHash } from "../storage/fixtures.ts";

freshStorePerTest();

const H = 60 * 60;
const DAY = 24 * H;
const MAX_GRANT = 90 * DAY;
/** A canonical fixture SubjectId (32 bytes as base64url, so Counterpoint reads it). */
const subjectId = (tag: string): string => `${fixtureId(tag).slice(0, 42)}A`;
const OWNER = subjectId("RetentionOwner");
const VISITOR = subjectId("RetentionVisitor");

type Api = Pick<OAuthHelpers, "listUserGrants">;
const emptyLibrary: Api = { listUserGrants: async () => ({ items: [] }) } as unknown as Api;

let now = 0;
beforeEach(async () => {
  await db.prepare("DROP TRIGGER IF EXISTS audit_log_time_is_now").run();
  now = await d1Now();
});

async function run(api: Api = emptyLibrary): Promise<string[]> {
  const f = { log: fermataLog("staging"), ownerSubjectId: OWNER };
  return (await captured(() => retentionRun(f, db, api, now))).lines;
}

/** Each step's count, summed over every run the lines came from. */
function counts(lines: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of lines.map((x) => JSON.parse(x.slice(x.indexOf("{"))) as { outcome: string; reason?: string; count?: number })) {
    if (l.outcome === "retention_ran") out[l.reason ?? ""] = (out[l.reason ?? ""] ?? 0) + (l.count ?? 0);
  }
  return out;
}

async function link(n: number, mail: string, createdAt: number): Promise<void> {
  await db.prepare("INSERT INTO sign_in_links (token_hash, email, created_at) VALUES (?1, ?2, ?3)").bind(tokenHash(n), mail, createdAt).run();
}

async function entry(event: string, subject: string, grant: string, at: number): Promise<void> {
  await db.prepare("INSERT INTO audit_log (at, event, subject_id, grant_id, client_id, client_name, scopes) VALUES (?1, ?2, ?3, ?4, 'client-fixture-1', 'Fixture Client', 'public')").bind(at, event, subject, grant).run();
}

async function subject(id: string, mail: string, createdAt: number): Promise<void> {
  await db.prepare("INSERT INTO subjects (subject_id, email, created_at) VALUES (?1, ?2, ?3)").bind(id, mail, createdAt).run();
}

/** A Grant for sub: its granted entry at grantedAt, its last-used row, and its end entry at endedAt if any. */
async function grant(sub: string, id: string, grantedAt: number, endedAt: number | null): Promise<void> {
  await entry("granted", sub, id, grantedAt);
  await db.prepare("INSERT INTO last_used (grant_id, subject_id, last_used_at) VALUES (?1, ?2, NULL)").bind(id, sub).run();
  if (endedAt !== null) await entry("revoked", sub, id, endedAt);
}

async function has(table: "subjects" | "last_used", sub: string): Promise<boolean> {
  return (await rows(table)).some((r) => r["subject_id"] === sub);
}

describe("given the scheduled retention run", () => {
  it("then a Sign-in link older than 24 hours goes with its request, and one younger stays", async () => {
    await link(1, email("old"), now - DAY);
    await db.prepare("INSERT INTO sign_in_link_requests (token_hash, auth_query, browser_hash) VALUES (?1, 'response_type=code', ?2)").bind(tokenHash(1), tokenHash(9)).run();
    await link(2, email("young"), now - DAY + 60);
    expect(counts(await run())["sign_in_link"]).toBe(1);
    expect((await rows("sign_in_links")).map((r) => r["token_hash"])).toEqual([tokenHash(2)]);
    expect(await rows("sign_in_link_requests")).toEqual([]);
  });

  it("then a Grants session older than 24 hours goes, and one younger stays", async () => {
    for (const [n, at] of [[1, now - DAY - 1], [2, now - 60]] as const) {
      await db.prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at) VALUES (?1, ?2, ?3)").bind(tokenHash(n), VISITOR, at).run();
    }
    expect(counts(await run())["grants_session"]).toBe(1);
    expect((await rows("grants_sessions")).map((r) => r["session_hash"])).toEqual([tokenHash(2)]);
  });

  it("then an Owner session older than 24 hours goes, and one younger stays", async () => {
    for (const [n, at] of [[1, now - DAY - 1], [2, now - 60]] as const) {
      await db.prepare("INSERT INTO owner_sessions (session_hash, subject_id, created_at, lockdown_mark, last_seen) VALUES (?1, ?2, ?3, 0, ?3)").bind(tokenHash(n), OWNER, at).run();
    }
    expect(counts(await run())["owner_session"]).toBe(1);
    expect((await rows("owner_sessions")).map((r) => r["session_hash"])).toEqual([tokenHash(2)]);
  });

  it("then a Held owner request asked more than 24 hours ago goes and is counted, ended or not, and a younger one stays", async () => {
    for (const [n, at, used] of [[1, now - DAY - 2, null], [2, now - DAY - 1, now - DAY], [3, now - 60, null]] as const) {
      await db.batch([
        db.prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, 1)").bind(tokenHash(n), OWNER, at),
        db.prepare("INSERT INTO owner_held_requests (request_id, code_hash, owner_subject, session_hash, purpose, began_with, replaces_fp, lockdown_mark, created_at) VALUES (?1, ?2, ?3, ?2, 'authenticator', 'totp', ?2, 0, ?4)").bind(tokenHash(n).slice(32), tokenHash(n), OWNER, at),
        db.prepare("UPDATE owner_held_requests SET used_at = ?2 WHERE request_id = ?1").bind(tokenHash(n).slice(32), used),
      ]);
    }
    expect(counts(await run())["owner_held_request"]).toBe(2);
    expect((await rows("owner_held_requests")).map((r) => r["session_hash"])).toEqual([tokenHash(3)]);
  });

  it("then an Owner confirmation opened more than 24 hours ago goes and is counted, and a younger one stays", async () => {
    for (const [n, at] of [[1, now - DAY - 1], [2, now - 60]] as const) {
      await db.batch([
        db.prepare("INSERT INTO owner_sessions (session_hash, subject_id, created_at, lockdown_mark, last_seen) VALUES (?1, ?2, ?3, 0, ?3)").bind(tokenHash(n), OWNER, at),
        db.prepare("INSERT INTO owner_confirmations (reference_hash, session_hash, kind, digest, counts, opened_at) VALUES (?1, ?1, 'lessons_review', ?1, '{}', ?2)").bind(tokenHash(n), at),
      ]);
    }
    expect(counts(await run())["owner_confirmation"]).toBe(1);
    expect((await rows("owner_confirmations")).map((r) => r["reference_hash"])).toEqual([tokenHash(2)]);
  });

  it("then a Pending owner grant that ended more than 24 hours ago goes with its mark; a live or recently ended one stays", async () => {
    const hold = (n: number, created: number, ended: number | null) =>
      db
        .prepare("INSERT INTO pending_owner_grants (cookie_hash, owner_subject, auth_query, client_id, client_name, redirect_host, scopes, created_at, ended_at, end_reason) VALUES (?1, ?2, 'q=1', 'client-fixture-1', 'Fixture Client', 'example.test', 'public', ?3, ?4, ?5)")
        .bind(tokenHash(n), OWNER, created, ended, ended === null ? null : "denied")
        .run();
    await hold(1, now - 3 * DAY, now - 2 * DAY);
    await db.prepare("INSERT INTO pending_owner_grant_marks (cookie_hash, lockdown_mark) VALUES (?1, 0)").bind(tokenHash(1)).run();
    await hold(2, now - 3 * DAY, now - H);
    expect(counts(await run())["pending_owner_grant"]).toBe(1);
    expect((await rows("pending_owner_grants")).map((r) => r["cookie_hash"])).toEqual([tokenHash(2)]);
    expect(await rows("pending_owner_grant_marks")).toEqual([]);
  });

  it("then an Audit entry older than one year goes and one at 364 days stays, under the Audit log's own year guard", async () => {
    await entry("granted", VISITOR, "grant-old", now - 367 * DAY);
    await entry("granted", VISITOR, "grant-kept", now - 364 * DAY);
    expect(counts(await run())["audit_log"]).toBe(1);
    expect((await rows("audit_log")).map((r) => r["grant_id"])).toEqual(["grant-kept"]);
  });

  it("then a full Audit backlog drains up to the cap in one run, and the rest goes next run", async () => {
    const backlog = RETENTION_BATCH * AUDIT_BATCHES_MAX + 7;
    await db
      .prepare("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1) INSERT INTO audit_log (at, event, subject_id, grant_id) SELECT ?2, 'refreshed', ?3, 'grant-' || i FROM n")
      .bind(backlog, now - 400 * DAY, VISITOR)
      .run();
    expect(counts(await run())["audit_log"]).toBe(RETENTION_BATCH * AUDIT_BATCHES_MAX);
    expect(counts(await run())["audit_log"]).toBe(7);
    expect(await rows("audit_log")).toEqual([]);
  });

  it("then a retired refresh token of a Grant that ended or lapsed long enough ago goes, and a live Grant's stays", async () => {
    await grant(VISITOR, "g-ended", now - 10 * DAY, now - DAY - 1);
    await grant(VISITOR, "g-recent-end", now - 10 * DAY, now - H);
    await grant(VISITOR, "g-lapsed", now - MAX_GRANT - DAY - 1, null);
    await grant(VISITOR, "g-live", now - 10 * DAY, null);
    const retire = (n: number, g: string, at: number) => db.prepare("INSERT INTO retired_refresh_tokens (token_hash, grant_id, retired_at) VALUES (?1, ?2, ?3)").bind(tokenHash(n), g, at).run();
    await retire(1, "g-ended", now - 2 * DAY);
    await retire(2, "g-recent-end", now - 2 * DAY);
    await retire(3, "g-lapsed", now - 80 * DAY);
    await retire(4, "g-live", now - 2 * DAY);
    await retire(5, "g-gone", now - MAX_GRANT - DAY - 1);
    await retire(6, "g-gone-young", now - DAY);
    expect(counts(await run())["retired_refresh_token"]).toBe(3);
    expect((await rows("retired_refresh_tokens")).map((r) => r["grant_id"]).sort()).toEqual(["g-gone-young", "g-live", "g-recent-end"]);
  });

  it("then a Visitor whose last Grant ended more than 90 days ago loses their email, SubjectId row and last-used rows; their Audit entries stay", async () => {
    await subject(VISITOR, email("visitor"), now - 121 * DAY);
    await grant(VISITOR, "g-1", now - 120 * DAY, now - 119 * DAY);
    const lines = await run();
    expect(counts(lines)["subject"], lines.join("\n")).toBe(1);
    expect(await has("subjects", VISITOR)).toBe(false);
    expect(await has("last_used", VISITOR)).toBe(false);
    expect((await rows("audit_log")).map((r) => r["event"])).toEqual(["granted", "revoked"]);
  });

  it("then a Visitor whose Grant ended 89 days ago, or whose Grant has no end entry and was made 89 days ago, stays", async () => {
    const a = subjectId("RetentionRecentEnd");
    const b = subjectId("RetentionLiveGrant");
    await subject(a, email("a"), now - 300 * DAY);
    await grant(a, "g-a", now - 100 * DAY, now - 89 * DAY);
    await subject(b, email("b"), now - 300 * DAY);
    await grant(b, "g-b", now - 89 * DAY, null);
    expect(counts(await run())["subject"]).toBe(0);
    expect(await has("subjects", a)).toBe(true);
    expect(await has("subjects", b)).toBe(true);
  });

  it("then a Visitor whose only Grant lapsed by the longest Grant lifetime more than 90 days ago goes", async () => {
    await subject(VISITOR, email("lapsed"), now - 200 * DAY);
    await grant(VISITOR, "g-l", now - MAX_GRANT - 90 * DAY, null);
    expect(counts(await run())["subject"]).toBe(1);
    expect(await has("subjects", VISITOR)).toBe(false);
  });

  it("security: the configured Owner's Subject is never deleted, however old", async () => {
    await subject(OWNER, email("owner"), now - 500 * DAY);
    expect(counts(await run())["subject"]).toBe(0);
    expect(await has("subjects", OWNER)).toBe(true);
  });

  it("security: a Subject the OAuth library still lists a Grant for stays", async () => {
    await subject(VISITOR, email("listed"), now - 200 * DAY);
    const listing = { listUserGrants: async () => ({ items: [{ id: "g", userId: VISITOR }] }) } as unknown as Api;
    expect(counts(await run(listing))["subject"]).toBe(0);
    expect(await has("subjects", VISITOR)).toBe(true);
  });

  it("then old Subjects with a recent Grant can't fill the batch: a due Subject behind them goes in the first run (plan review round 1)", async () => {
    for (let i = 0; i < SUBJECT_BATCH + 10; i++) {
      const s = subjectId(`RetentionBusy${i}`);
      await subject(s, email(`busy${i}`), now - 400 * DAY);
      await entry("granted", s, `busy-${i}`, now - DAY);
    }
    await subject(VISITOR, email("due"), now - 300 * DAY);
    expect(counts(await run())["subject"]).toBe(1);
    expect(await has("subjects", VISITOR)).toBe(false);
  });

  it("security: given a step fails, then the others still run and the failure names only the kind; the next run finishes", async () => {
    await link(1, email("old"), now - 2 * DAY);
    await entry("granted", VISITOR, "grant-old", now - 400 * DAY);
    await db.prepare("ALTER TABLE grants_sessions RENAME TO grants_sessions_away").run();
    const lines = await run();
    expect(lines.join("\n")).toContain('"outcome":"retention_failed"');
    expect(lines.join("\n")).toContain('"reason":"grants_session"');
    expect(counts(lines)).toMatchObject({ sign_in_link: 1, audit_log: 1 });
    await db.prepare("ALTER TABLE grants_sessions_away RENAME TO grants_sessions").run();
    expect(counts(await run())).toMatchObject({ sign_in_link: 0, grants_session: 0, audit_log: 0, subject: 0 });
  });

  it("security: two overlapping runs delete each row once", async () => {
    for (let n = 1; n <= 20; n++) await link(n, email(`l${n}`), now - 2 * DAY);
    const f = { log: fermataLog("staging"), ownerSubjectId: OWNER };
    const { lines } = await captured(() => Promise.all([retentionRun(f, db, emptyLibrary, now), retentionRun(f, db, emptyLibrary, now)]));
    expect(counts(lines)["sign_in_link"]).toBe(20);
    expect(await rows("sign_in_links")).toEqual([]);
  });

  it("security: the run's logs carry no email and no SubjectId", async () => {
    await subject(VISITOR, email("secret-visitor"), now - 121 * DAY);
    await grant(VISITOR, "g-1", now - 120 * DAY, now - 119 * DAY);
    await link(1, email("secret-visitor"), now - 2 * DAY);
    const text = (await run()).join("\n");
    expect(text).not.toContain("example.test");
    expect(text).not.toContain(VISITOR);
    expect(text).not.toContain(OWNER);
  });

  it("security (FU-666): a last-used report after the Grant's end entry changes nothing", async () => {
    await grant(VISITOR, "g-ended", now - 10 * DAY, now - DAY);
    expect(await recordLastUsed(db, "g-ended", now)).toEqual({ ok: true, value: false });
    await grant(VISITOR, "g-live", now - 10 * DAY, null);
    expect(await recordLastUsed(db, "g-live", now)).toEqual({ ok: true, value: true });
  });
});

// FER-0010 PR 2b (PR 2's code review): kept Subjects ahead of a due one, and a sign-in in progress.
describe("given Subjects the run must keep ahead of a due one", () => {
  it("then a full batch of Subjects the library still lists, and the Owner, don't starve the due Subject behind them", async () => {
    await subject(OWNER, email("owner"), now - 600 * DAY);
    const listed = new Set<string>();
    for (let i = 0; i < SUBJECT_BATCH * 2; i++) {
      const s = subjectId(`RetentionKept${i}`);
      listed.add(s);
      await subject(s, email(`kept${i}`), now - 500 * DAY);
    }
    await subject(VISITOR, email("due"), now - 300 * DAY);
    const library = { listUserGrants: async (id: string) => ({ items: listed.has(id) ? [{ id: "g", userId: id }] : [] }) } as unknown as Api;
    expect(counts(await run(library))["subject"]).toBe(1);
    expect(await has("subjects", VISITOR)).toBe(false);
    expect(await has("subjects", OWNER)).toBe(true);
    expect((await rows("subjects")).length).toBe(SUBJECT_BATCH * 2 + 1);
  });

  it("then a run judges at most SUBJECT_PAGES_MAX pages, and a due Subject past them goes in a later run once those ahead are gone", async () => {
    expect(SUBJECT_PAGES_MAX * SUBJECT_BATCH).toBeLessThanOrEqual(1000);
    const listed = new Set<string>();
    for (let i = 0; i < SUBJECT_PAGES_MAX * SUBJECT_BATCH; i++) {
      const s = subjectId(`RetentionMany${i}`);
      listed.add(s);
      await subject(s, email(`many${i}`), now - 500 * DAY);
    }
    await subject(VISITOR, email("due"), now - 300 * DAY);
    const library = { listUserGrants: async (id: string) => ({ items: listed.has(id) ? [{ id: "g", userId: id }] : [] }) } as unknown as Api;
    expect(counts(await run(library))["subject"]).toBe(0);
    expect(counts(await run(emptyLibrary))["subject"]).toBe(SUBJECT_PAGES_MAX * SUBJECT_BATCH);
    expect(counts(await run(emptyLibrary))["subject"]).toBe(1);
    // FU-739: about 2 s alone; the default 5 s is too short under the full gate's parallel edge tests.
  }, 30_000);
});

describe("security: given an old Subject signing in again while the run judges it", () => {
  it("then its row stays while a Sign-in link for its address exists, so its new Grant keeps its address; once the link ages out it goes", async () => {
    const mail = email("returning");
    await subject(VISITOR, mail, now - 300 * DAY);
    await grant(VISITOR, "old-grant", now - 200 * DAY, now - 199 * DAY);
    await link(7, mail, now - H);
    expect(counts(await run())["subject"]).toBe(0);
    expect(await has("subjects", VISITOR)).toBe(true);
    expect(await has("last_used", VISITOR)).toBe(true);
    expect((await recordSubject(db, { subjectId: VISITOR, email: mail })).ok).toBe(true);
    await db.prepare("DELETE FROM sign_in_links").run();
    expect(counts(await run())["subject"]).toBe(1);
    expect(await has("subjects", VISITOR)).toBe(false);
  });
});
