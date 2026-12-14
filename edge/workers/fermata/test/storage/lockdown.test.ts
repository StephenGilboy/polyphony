// FER-0009 PR 2a (D-360): Lockdown's rows in Fermata's D1. Storage itself
// keeps them honest: append-only, alternating from `on`, D1's own clock,
// and `alerted_at` set once. `grantStanding` reads a Grant's end, its
// granted time and Lockdown in one query. Raw SQL here is the SQL a stray
// change or an attacker with D1 access would issue.
import { describe, expect, it } from "vitest";
import { END_EVENTS } from "../../src/domain/audit/audit.ts";
import { grantStanding, lockdownRead } from "../../src/shell/storage/index.ts";
import { db, freshStorePerTest, refusal, rows, subjectId } from "./fixtures.ts";

freshStorePerTest();

const SUBJECT = subjectId("Lockdown");
const press = (via = "web") => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', ?1)").bind(via).run();
const clear = (via = "web") => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('off', ?1)").bind(via).run();
const granted = (grantId: string) => db.prepare("INSERT INTO audit_log (event, subject_id, grant_id, client_id, client_name, scopes) VALUES ('granted', ?1, ?2, 'c', 'Client', 'echo:read')").bind(SUBJECT, grantId).run();
const at = async (sql: string, ...binds: unknown[]) => (await db.prepare(sql).bind(...binds).first<{ at: number }>())?.at ?? -1;

describe("Lockdown's rows (D-360)", () => {
  it("read as no Lockdown, then on, then off, with the latest start and its mark", async () => {
    expect(await lockdownRead(db)).toEqual({ ok: true, value: { newest: null, since: null, mark: null } });
    await press();
    const on = await lockdownRead(db);
    const since = await at("SELECT at FROM lockdown_events WHERE id = 1");
    expect(on).toEqual({ ok: true, value: { newest: "on", since, mark: 1 } });
    await clear("cli");
    expect(await lockdownRead(db)).toEqual({ ok: true, value: { newest: "off", since, mark: 1 } });
    await press();
    expect((await lockdownRead(db)).ok && (await lockdownRead(db))).toMatchObject({ value: { newest: "on", mark: 3 } });
  });

  it("security: a clear before any press, a second press or a second clear is refused", async () => {
    expect(String(await refusal(() => clear()))).toMatch(/lockdown/);
    await press();
    expect(String(await refusal(() => press()))).toMatch(/lockdown/);
    await clear();
    expect(String(await refusal(() => clear()))).toMatch(/lockdown/);
    expect((await rows("lockdown_events")).map((r) => r["state"])).toEqual(["on", "off"]);
  });

  it("security: a row's time is D1's own; one named a minute away, or before the newest row, is refused", async () => {
    const now = await at("SELECT unixepoch() AS at");
    expect(String(await refusal(() => db.prepare("INSERT INTO lockdown_events (at, state, via) VALUES (?1, 'on', 'web')").bind(now - 3600).run()))).toMatch(/lockdown/);
    expect(String(await refusal(() => db.prepare("INSERT INTO lockdown_events (at, state, via) VALUES (?1, 'on', 'web')").bind(now + 3600).run()))).toMatch(/lockdown/);
    await db.prepare("INSERT INTO lockdown_events (at, state, via) VALUES (?1, 'on', 'web')").bind(now + 30).run();
    expect(String(await refusal(() => db.prepare("INSERT INTO lockdown_events (at, state, via) VALUES (?1, 'off', 'web')").bind(now - 30).run()))).toMatch(/lockdown/);
  });

  it("security: a row is never changed, replaced or deleted; only alerted_at is set, once", async () => {
    await press();
    for (const sql of [
      "UPDATE lockdown_events SET state = 'off' WHERE id = 1",
      "UPDATE lockdown_events SET at = at - 100 WHERE id = 1",
      "UPDATE lockdown_events SET via = 'cli' WHERE id = 1",
      "DELETE FROM lockdown_events",
      "INSERT OR REPLACE INTO lockdown_events (id, state, via) VALUES (1, 'off', 'web')",
    ])
      expect(String(await refusal(() => db.prepare(sql).run())), sql).toMatch(/lockdown/);
    await db.prepare("UPDATE lockdown_events SET alerted_at = unixepoch() WHERE id = 1").run();
    expect(String(await refusal(() => db.prepare("UPDATE lockdown_events SET alerted_at = alerted_at + 1 WHERE id = 1").run()))).toMatch(/lockdown/);
    expect(String(await refusal(() => db.prepare("UPDATE lockdown_events SET alerted_at = NULL WHERE id = 1").run()))).toMatch(/lockdown/);
  });

  it("refuses a state or a way in that isn't one", async () => {
    expect(String(await refusal(() => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('ON', 'web')").run()))).toMatch(/CHECK|lockdown/);
    expect(String(await refusal(() => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'api')").run()))).toMatch(/CHECK/);
  });

  it("security: a hold's mark is written once and never changed", async () => {
    const hash = "ab".repeat(32);
    await db.prepare("INSERT INTO pending_owner_grant_marks (cookie_hash, lockdown_mark) VALUES (?1, 0)").bind(hash).run();
    expect(String(await refusal(() => db.prepare("UPDATE pending_owner_grant_marks SET lockdown_mark = 5").run()))).toMatch(/mark/);
    expect(String(await refusal(() => db.prepare("INSERT OR REPLACE INTO pending_owner_grant_marks (cookie_hash, lockdown_mark) VALUES (?1, 5)").bind(hash).run()))).toMatch(/mark|UNIQUE/);
    expect(String(await refusal(() => db.prepare("INSERT INTO pending_owner_grant_marks (cookie_hash, lockdown_mark) VALUES ('x', -1)").run()))).toMatch(/CHECK/);
  });
});

describe("a Grant's standing in one query (D-360)", () => {
  it("names whether it ended, when it was granted and Lockdown", async () => {
    expect(await grantStanding(db, "g-none")).toEqual({ ok: true, value: { ended: false, grantedAt: null, lockdown: { newest: null, since: null, mark: null } } });
    await granted("g-1");
    const g1 = await at("SELECT at FROM audit_log WHERE grant_id = 'g-1'");
    await press();
    const since = await at("SELECT at FROM lockdown_events WHERE id = 1");
    expect(await grantStanding(db, "g-1")).toEqual({ ok: true, value: { ended: false, grantedAt: g1, lockdown: { newest: "on", since, mark: 1 } } });
    await db.prepare("INSERT INTO audit_log (event, subject_id, grant_id) VALUES ('revoked_by_owner', ?1, 'g-1')").bind(SUBJECT).run();
    expect(await grantStanding(db, "g-1")).toMatchObject({ ok: true, value: { ended: true } });
  });

  it("counts every end event as an end, and nothing else, so its SQL list and END_EVENTS can't drift apart", async () => {
    for (const [i, event] of END_EVENTS.entries()) {
      await granted(`g-end-${i}`);
      await db.prepare("INSERT INTO audit_log (event, subject_id, grant_id) VALUES (?1, ?2, ?3)").bind(event, SUBJECT, `g-end-${i}`).run();
      expect(await grantStanding(db, `g-end-${i}`), event).toMatchObject({ ok: true, value: { ended: true } });
    }
    await granted("g-refreshed");
    await db.prepare("INSERT INTO audit_log (event, subject_id, grant_id) VALUES ('refreshed', ?1, 'g-refreshed')").bind(SUBJECT).run();
    expect(await grantStanding(db, "g-refreshed")).toMatchObject({ ok: true, value: { ended: false } });
  });

  it("is one D1 query", async () => {
    let prepared = 0;
    const counting = { ...db, prepare: (q: string) => (prepared++, db.prepare(q)), batch: db.batch.bind(db) } as typeof db;
    await grantStanding(counting, "g-1");
    expect(prepared).toBe(1);
  });

  it("security: a store that can't answer is a failure, never a standing", async () => {
    await db.prepare("DROP TABLE lockdown_events").run();
    expect((await grantStanding(db, "g-1")).ok).toBe(false);
    expect((await lockdownRead(db)).ok).toBe(false);
  });
});
