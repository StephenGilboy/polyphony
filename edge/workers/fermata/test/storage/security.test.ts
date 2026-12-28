// FER-0002 security lines and attacker scenarios (D-35), in the Workers
// runtime against real local D1 with Fermata's migrations applied. The
// tamper attempts issue raw SQL, as an attacker with a SQL path or a stray
// change would: storage itself must refuse them, not only Fermata's code.
import { describe, expect, it } from "vitest";
import { type AuditEntry, makeAuditEntry } from "../../src/domain/audit/audit.ts";
import { makeSubject } from "../../src/domain/subject/subject.ts";
import { appendAudit, consumeSignInLink, insertSignInLink, recordGranted, recordLastUsed, recordSubject } from "../../src/shell/storage/index.ts";
import { captured } from "../helpers.ts";
import { CLIENT, SCOPES, d1Now, db, email, refusal, rows, subjectId, tokenHash, freshStorePerTest } from "./fixtures.ts";

freshStorePerTest();

const VISITOR = subjectId("Visitor");

function entry(input: Parameters<typeof makeAuditEntry>[0]): AuditEntry {
  const r = makeAuditEntry(input);
  if (!r.ok) throw new Error(`refused: ${r.error.code} ${r.error.field}`);
  return r.value;
}

async function ok<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(`storage refused: ${JSON.stringify(r.error)}`);
  return r.value;
}

/** One Audit entry, written the way Fermata writes it; answers its stored row. */
async function oneEntry(): Promise<Record<string, unknown>> {
  await ok(recordGranted(db, entry({ event: "granted", subjectId: VISITOR, grantId: "grant-a", client: CLIENT, scopes: SCOPES }), 0));
  const all = await rows("audit_log");
  expect(all).toHaveLength(1);
  return all[0] as Record<string, unknown>;
}

const HOSTILE = [
  "'; DROP TABLE subjects; --",
  "\" OR 1=1 --",
  "Robert'); DELETE FROM audit_log; --",
  "a\\'b\"c`d",
  "x' || (SELECT email FROM subjects) || '",
] as const;

describe("security: hostile text is bound as a parameter and read back unchanged", () => {
  it("given an email holding SQL, quotes or control characters, when the Subject is stored, then it reads back byte for byte", async () => {
    const values = [...HOSTILE.map((h) => `${h}@example.test`), "nul\u0000and\u0007bell\r\n@example.test"];
    for (const [i, value] of values.entries()) {
      const s = makeSubject(value, subjectId(`Hostile${i}`));
      if (!s.ok) throw new Error(`fixture ${i}`);
      expect(await recordSubject(db, s.value)).toEqual({ ok: true, value: { subjectId: subjectId(`Hostile${i}`), email: value } });
      const back = await db.prepare("SELECT email FROM subjects WHERE subject_id = ?1").bind(subjectId(`Hostile${i}`)).first<{ email: string }>();
      expect(back?.email).toBe(value);
    }
    expect(await rows("subjects")).toHaveLength(values.length);
  });

  it("given a client name or Scope string holding SQL or quotes, when the entry is stored, then it reads back unchanged and nothing else changed", async () => {
    for (const [i, h] of HOSTILE.entries()) {
      await ok(appendAudit(db, entry({ event: "owner_grant_requested", subjectId: VISITOR, client: { id: `c-${i}`, name: h }, scopes: h })));
    }
    const back = await rows("audit_log");
    expect(back.map((r) => r["client_name"])).toEqual([...HOSTILE]);
    expect(back.map((r) => r["scopes"])).toEqual([...HOSTILE]);
    expect((await db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'subjects'").first<{ n: number }>())?.n).toBe(1);
  });

  it("given a Sign-in link email holding SQL or quotes, when stored and consumed, then it comes back unchanged", async () => {
    const value = `${HOSTILE[0]}@example.test`;
    await ok(insertSignInLink(db, { tokenHash: tokenHash(7), email: value, createdAt: 2_000_000_000 }));
    expect(await consumeSignInLink(db, tokenHash(7), 2_000_000_001)).toEqual({ ok: true, value: { email: value, createdAt: 2_000_000_000 } });
  });
});

describe("security: the Audit log refuses to rewrite history (D-245)", () => {
  it("given an entry, when anything updates it, then storage refuses and the entry reads back unchanged", async () => {
    const e = await oneEntry();
    for (const sql of [
      "UPDATE audit_log SET event = 'revoked'",
      "UPDATE audit_log SET at = at - 40000000",
      "UPDATE audit_log SET subject_id = subject_id",
    ]) {
      const err = await refusal(() => db.prepare(sql).run());
      expect(err.message).toMatch(/append-only/);
    }
    expect(await rows("audit_log")).toEqual([e]);
  });

  for (const setting of ["ON", "OFF"] as const) {
    it(`given recursive_triggers ${setting}, when an entry is replaced by id, then storage refuses it`, async () => {
      const e = await oneEntry();
      const err = await refusal(() =>
        db.batch([
          db.prepare(`PRAGMA recursive_triggers = ${setting}`),
          db
            .prepare("INSERT OR REPLACE INTO audit_log (id, event, subject_id, grant_id, client_id, client_name, scopes) VALUES (?1, 'revoked', ?2, 'grant-a', 'x', 'x', 'x')")
            .bind(e["id"], VISITOR),
        ]),
      );
      expect(err.message).toMatch(/append-only/);
      expect(await rows("audit_log")).toEqual([e]);
    });
  }

  it("given an entry, when an upsert or an ignoring insert names its id, then storage refuses it", async () => {
    const e = await oneEntry();
    for (const sql of [
      "INSERT INTO audit_log (id, event, subject_id) VALUES (?1, 'revoked', ?2) ON CONFLICT(id) DO UPDATE SET event = 'revoked'",
      "INSERT OR IGNORE INTO audit_log (id, event, subject_id) VALUES (?1, 'revoked', ?2)",
      "REPLACE INTO audit_log (id, event, subject_id) VALUES (?1, 'revoked', ?2)",
    ]) {
      await refusal(() => db.prepare(sql).bind(e["id"], VISITOR).run());
    }
    expect(await rows("audit_log")).toEqual([e]);
  });

  it("given an insert whose time is not D1's own (back-dated past the year, a day back, or ahead), then storage refuses it", async () => {
    const now = await d1Now();
    for (const at of [now - 400 * 86_400, now - 86_400, now + 3_600]) {
      const err = await refusal(() => db.prepare("INSERT INTO audit_log (at, event, subject_id) VALUES (?1, 'owner_totp_failed', ?2)").bind(at, VISITOR).run());
      expect(err.message).toMatch(/D1's own/);
    }
    expect(await rows("audit_log")).toEqual([]);
  });

  it("given an entry younger than a year, when anything deletes it, then storage refuses it", async () => {
    const e = await oneEntry();
    for (const sql of ["DELETE FROM audit_log", "DELETE FROM audit_log WHERE id = ?1"]) {
      const err = await refusal(() => (sql.includes("?1") ? db.prepare(sql).bind(e["id"]) : db.prepare(sql)).run());
      expect(err.message).toMatch(/kept for a year/);
    }
    expect(await rows("audit_log")).toEqual([e]);
  });

  it("given an entry older than a year, when the retention job deletes it, then it goes (the triggers refuse only what they must)", async () => {
    // The only way to make an old entry is to lift the time trigger for one
    // insert, as this test does; Fermata's code never issues DDL.
    const trigger = await db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'audit_log_time_is_now'").first<{ sql: string }>();
    if (trigger === null) throw new Error("no time trigger");
    const now = await d1Now();
    await db.batch([
      db.prepare("DROP TRIGGER audit_log_time_is_now"),
      db.prepare("INSERT INTO audit_log (at, event, subject_id) VALUES (?1, 'owner_totp_failed', ?2)").bind(now - 367 * 86_400, VISITOR),
      db.prepare(trigger.sql),
    ]);
    expect(await rows("audit_log")).toHaveLength(1);
    await db.prepare("DELETE FROM audit_log WHERE at < unixepoch('now', '-1 year')").run();
    expect(await rows("audit_log")).toEqual([]);
    expect((await db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'audit_log_time_is_now'").first<{ n: number }>())?.n).toBe(1);
  });

  it("all forty-three storage triggers (four Audit log, one last-used, three Sign-in link, four link request, four Grants link request, one Grants session, one Owner code guess, three used step, one Pending owner grant, two backup set, four backup code, three Authenticator enrolment, six Lockdown row, two hold mark, four Owner session) exist after the migrations", async () => {
    const names = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all<{ name: string }>()).results.map((r) => r.name);
    expect(names).toEqual([
      "audit_log_no_replace",
      "audit_log_no_update",
      "audit_log_retention_only",
      "audit_log_time_is_now",
      "grants_link_requests_fixed",
      "grants_link_requests_follow_link",
      "grants_link_requests_for_a_link",
      "grants_link_requests_one_purpose",
      "grants_sessions_fixed",
      "last_used_from_granted",
      "lockdown_events_alternate",
      "lockdown_events_fixed",
      "lockdown_events_forward",
      "lockdown_events_no_delete",
      "lockdown_events_no_replace",
      "lockdown_events_time_is_now",
      "owner_backup_codes_fixed",
      "owner_backup_codes_join_live",
      "owner_backup_codes_no_delete",
      "owner_backup_codes_spend_live",
      "owner_backup_sets_fixed",
      "owner_backup_sets_no_delete",
      "owner_code_failures_fixed",
      "owner_confirmations_begin",
      "owner_confirmations_follow_session",
      "owner_confirmations_not_ahead",
      "owner_confirmations_steps",
      "owner_held_requests_begin",
      "owner_held_requests_fixed",
      "owner_held_requests_not_ahead",
      "owner_sessions_begin",
      "owner_sessions_fixed",
      "owner_sessions_not_ahead",
      "owner_sessions_seen_not_ahead",
      "owner_totp_enrolments_born_pending",
      "owner_totp_enrolments_fixed",
      "owner_totp_enrolments_no_delete",
      "owner_totp_state_forward",
      "owner_totp_state_no_delete",
      "owner_totp_state_no_reset",
      "pending_owner_grant_marks_fixed",
      "pending_owner_grant_marks_once",
      "pending_owner_grants_fixed",
      "sign_in_link_requests_fixed",
      "sign_in_link_requests_follow_link",
      "sign_in_link_requests_for_a_link",
      "sign_in_link_requests_one_purpose",
      "sign_in_links_hash_fixed",
      "sign_in_links_issued_once",
      "sign_in_links_used_once",
    ]);
  });
});

describe("security: an Audit entry or log line holds the SubjectId, never the email", () => {
  it("given a Subject with Grants and events, when everything is written, then no Audit or last-used column and no log line holds the email", async () => {
    const address = email("private-visitor");
    const { lines } = await captured(async () => {
      const s = makeSubject(address, VISITOR);
      if (!s.ok) throw new Error("fixture");
      await ok(recordSubject(db, s.value));
      await ok(recordGranted(db, entry({ event: "granted", subjectId: VISITOR, grantId: "grant-a", client: CLIENT, scopes: SCOPES }), 0));
      await ok(appendAudit(db, entry({ event: "revoked", subjectId: VISITOR, grantId: "grant-a", client: CLIENT, scopes: SCOPES })));
      await ok(recordLastUsed(db, "grant-a", 2_000_000_000));
      // A refused write too: a second email for the same SubjectId.
      const clash = makeSubject(email("someone-else"), VISITOR);
      if (!clash.ok) throw new Error("fixture");
      await recordSubject(db, clash.value);
    });
    for (const table of ["audit_log", "last_used"] as const) {
      expect(JSON.stringify(await rows(table)), table).not.toContain("example.test");
    }
    expect(lines.join("\n")).not.toContain("example.test");
    const cols = (await db.prepare("SELECT name FROM pragma_table_info('audit_log')").all<{ name: string }>()).results.map((c) => c.name);
    expect(cols.some((c) => /mail/i.test(c))).toBe(false);
  });

  it("given a SubjectId already stored with another email, when recorded again, then it is refused and the stored email is never overwritten", async () => {
    const first = makeSubject(email("first"), VISITOR);
    const second = makeSubject(email("second"), VISITOR);
    if (!first.ok || !second.ok) throw new Error("fixture");
    await ok(recordSubject(db, first.value));
    expect(await recordSubject(db, second.value)).toEqual({ ok: false, error: { code: "subject_mismatch" } });
    expect((await rows("subjects")).map((r) => r["email"])).toEqual([email("first")]);
  });

  it("given an email already stored for another SubjectId, when recorded, then it is refused (one email, one Subject)", async () => {
    const first = makeSubject(email("same"), VISITOR);
    const second = makeSubject(email("same"), subjectId("Other"));
    if (!first.ok || !second.ok) throw new Error("fixture");
    await ok(recordSubject(db, first.value));
    const r = await recordSubject(db, second.value);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("example.test");
    expect(await rows("subjects")).toHaveLength(1);
  });
});

describe("security: a last-used row exists only from its Grant's granted entry (D-245)", () => {
  const raw = (grantId: string, subject: string) => db.prepare("INSERT INTO last_used (grant_id, subject_id) VALUES (?1, ?2)").bind(grantId, subject);

  it("given no granted entry, or one for another Grant or another Subject, or only a revoked entry, when a last-used row is inserted raw, then storage refuses it", async () => {
    await ok(appendAudit(db, entry({ event: "revoked", subjectId: VISITOR, grantId: "grant-r", client: CLIENT, scopes: SCOPES })));
    await ok(recordGranted(db, entry({ event: "granted", subjectId: VISITOR, grantId: "grant-a", client: CLIENT, scopes: SCOPES }), 0));
    const before = await rows("last_used");
    for (const [grantId, subject] of [
      ["grant-never-made", VISITOR],
      ["grant-r", VISITOR],
      ["grant-b", VISITOR],
      ["grant-a", subjectId("Other")],
    ] as const) {
      const err = await refusal(() => raw(grantId, subject).run());
      expect(err.message).toMatch(/granted entry/);
    }
    expect(await rows("last_used")).toEqual(before);
  });

  for (const setting of ["ON", "OFF"] as const) {
    it(`given recursive_triggers ${setting} and a Grant's last-used row, when it is replaced, then storage refuses it and the time is unchanged`, async () => {
      await ok(recordGranted(db, entry({ event: "granted", subjectId: VISITOR, grantId: "grant-a", client: CLIENT, scopes: SCOPES }), 0));
      await ok(recordLastUsed(db, "grant-a", 2_000_000_000));
      const before = await rows("last_used");
      for (const verb of ["INSERT OR REPLACE", "REPLACE"]) {
        const err = await refusal(() =>
          db.batch([db.prepare(`PRAGMA recursive_triggers = ${setting}`), db.prepare(`${verb} INTO last_used (grant_id, subject_id) VALUES ('grant-a', ?1)`).bind(VISITOR)]),
        );
        expect(err.message).toMatch(/granted entry/);
      }
      expect(await rows("last_used")).toEqual(before);
    });
  }
});

describe("security: a last-used write for a Grant that doesn't exist creates nothing", () => {
  it("given an unknown Grant id, when last-used is recorded, then nothing is created and the answer says nothing changed", async () => {
    expect(await recordLastUsed(db, "grant-never-made", 2_000_000_000)).toEqual({ ok: true, value: false });
    expect(await rows("last_used")).toEqual([]);
  });

  it("given a malformed time, when last-used is recorded, then it is refused without a write", async () => {
    await ok(recordGranted(db, entry({ event: "granted", subjectId: VISITOR, grantId: "grant-a", client: CLIENT, scopes: SCOPES }), 0));
    for (const at of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
      expect(await recordLastUsed(db, "grant-a", at)).toEqual({ ok: false, error: { code: "invalid" } });
    }
    expect((await rows("last_used"))[0]?.["last_used_at"]).toBeNull();
  });
});

describe("security: a Sign-in link is consumed exactly once (FU-441)", () => {
  async function link(n = 1): Promise<void> {
    await ok(insertSignInLink(db, { tokenHash: tokenHash(n), email: email("visitor"), createdAt: 2_000_000_000 }));
  }

  it("given one link, when it is consumed many times at once, then exactly one consume succeeds", async () => {
    await link();
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => consumeSignInLink(db, tokenHash(1), 2_000_000_010 + i)));
    const won = results.filter((r) => r.ok && r.value !== null);
    expect(won).toHaveLength(1);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  it("given a used link, when anything sets its used mark back, moves it or sets it again, then storage refuses it", async () => {
    await link();
    await ok(consumeSignInLink(db, tokenHash(1), 2_000_000_010));
    for (const sql of [
      "UPDATE sign_in_links SET used_at = NULL",
      "UPDATE sign_in_links SET used_at = 1",
      "UPDATE sign_in_links SET used_at = used_at + 1",
    ]) {
      const err = await refusal(() => db.prepare(sql).run());
      expect(err.message).toMatch(/used once/);
    }
    expect((await rows("sign_in_links"))[0]?.["used_at"]).toBe(2_000_000_010);
    expect(await consumeSignInLink(db, tokenHash(1), 2_000_000_020)).toEqual({ ok: true, value: null });
  });

  it("given a link, when anything changes its hash, email or creation time, then storage refuses it", async () => {
    await link();
    const before = await rows("sign_in_links");
    for (const sql of [
      `UPDATE sign_in_links SET token_hash = '${tokenHash(9)}'`,
      "UPDATE sign_in_links SET email = 'attacker@example.test'",
      "UPDATE sign_in_links SET created_at = created_at + 3000",
    ]) {
      const err = await refusal(() => db.prepare(sql).run());
      expect(err.message).toMatch(/fixed/);
    }
    expect(await rows("sign_in_links")).toEqual(before);
  });

  it("given a link replaced by its hash, when the replacement would reset its used mark, then storage refuses it", async () => {
    await link();
    await ok(consumeSignInLink(db, tokenHash(1), 2_000_000_010));
    await refusal(() =>
      db.prepare("INSERT INTO sign_in_links (token_hash, email, created_at) VALUES (?1, 'x@example.test', 2000000000) ON CONFLICT(token_hash) DO UPDATE SET used_at = NULL").bind(tokenHash(1)).run(),
    );
    expect(await consumeSignInLink(db, tokenHash(1), 2_000_000_020)).toEqual({ ok: true, value: null });
  });

  for (const setting of ["ON", "OFF"] as const) {
    for (const verb of ["INSERT OR REPLACE", "REPLACE"] as const) {
      it(`given a used link and recursive_triggers ${setting}, when ${verb} INTO writes its hash again, then storage refuses it and a second consume gets null`, async () => {
        await link();
        await ok(consumeSignInLink(db, tokenHash(1), 2_000_000_010));
        const before = await rows("sign_in_links");
        const err = await refusal(() =>
          db.batch([
            db.prepare(`PRAGMA recursive_triggers = ${setting}`),
            db.prepare(`${verb} INTO sign_in_links (token_hash, email, created_at) VALUES (?1, 'attacker@example.test', 2000000000)`).bind(tokenHash(1)),
          ]),
        );
        expect(err.message).toMatch(/issued once/);
        expect(await rows("sign_in_links")).toEqual(before);
        expect(await consumeSignInLink(db, tokenHash(1), 2_000_000_020)).toEqual({ ok: true, value: null });
      });
    }
  }

  it("given an unused link, when an insert names its hash again (plain, ignoring or replacing), then storage refuses it and the record is unchanged", async () => {
    await link();
    const before = await rows("sign_in_links");
    for (const verb of ["INSERT", "INSERT OR IGNORE", "INSERT OR REPLACE", "REPLACE"]) {
      const err = await refusal(() => db.prepare(`${verb} INTO sign_in_links (token_hash, email, created_at) VALUES (?1, 'attacker@example.test', 2000000005)`).bind(tokenHash(1)).run());
      expect(err.message).toMatch(/issued once/);
    }
    expect(await rows("sign_in_links")).toEqual(before);
    expect((await insertSignInLink(db, { tokenHash: tokenHash(1), email: email("visitor"), createdAt: 2_000_000_005 })).ok).toBe(false);
  });

  it("given a raw token, an upper-case or short hash, or NULL, when stored as token_hash, then the table refuses it", async () => {
    const raw = "A".repeat(20) + "-_" + "b".repeat(21); // 43 base64url characters, as FER-0003's tokens are
    for (const bad of [raw, tokenHash(1).toUpperCase().replace(/^0/, "A"), tokenHash(1).slice(1), `${tokenHash(1).slice(1)}g`, null]) {
      await refusal(() => db.prepare("INSERT INTO sign_in_links (token_hash, email, created_at) VALUES (?1, 'x@example.test', 2000000000)").bind(bad).run());
    }
    expect(await rows("sign_in_links")).toEqual([]);
    expect((await insertSignInLink(db, { tokenHash: raw, email: email("visitor"), createdAt: 2_000_000_000 })).ok).toBe(false);
  });

  it("the email-and-creation-time index exists, so D-34's unused-link check is one indexed read", async () => {
    const idx = (await db.prepare("SELECT name FROM pragma_index_list('sign_in_links')").all<{ name: string }>()).results.map((r) => r.name);
    expect(idx).toContain("sign_in_links_email_created");
    const cols = (await db.prepare("SELECT name FROM pragma_index_info('sign_in_links_email_created')").all<{ name: string }>()).results.map((r) => r.name);
    expect(cols).toEqual(["email", "created_at"]);
  });
});
