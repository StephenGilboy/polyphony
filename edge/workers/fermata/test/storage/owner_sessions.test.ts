// FER-0013 PR 2a (D-426): the owner_sessions table keeps itself honest. A row
// is fixed but for last_seen, which only moves forward, and no time lies
// ahead of D1's own clock. Raw SQL here is the SQL a stray change or an
// attacker with D1 access would issue.
import { describe, expect, it } from "vitest";
import { endOtherOwnerSessions } from "../../src/shell/storage/index.ts";
import { d1Now, db, freshStorePerTest, refusal, rows, subjectId, tokenHash } from "./fixtures.ts";

freshStorePerTest();

const OWNER = subjectId("Owner");
const insert = (o: { hash?: string; subject?: string | null; at?: number; mark?: number; seen?: number; verb?: string }) =>
  db
    .prepare(`${o.verb ?? "INSERT"} INTO owner_sessions (session_hash, subject_id, created_at, lockdown_mark, last_seen) VALUES (?1, ?2, ?3, ?4, ?5)`)
    .bind(o.hash ?? tokenHash(1), o.subject === undefined ? OWNER : o.subject, o.at ?? 1000, o.mark ?? 0, o.seen ?? o.at ?? 1000)
    .run();

describe("security: given an Owner session's row", () => {
  it("when it starts, then a malformed hash, Subject, mark or time is refused, and last seen is its start", async () => {
    for (const bad of [{ hash: "raw-session-id" }, { hash: tokenHash(1).toUpperCase().replace(/\d/g, "A") }, { subject: null }, { subject: "someone@example.test" }, { mark: -1 }, { at: -1 }, { seen: 999 }, { seen: 1001 }]) await refusal(() => insert(bad));
    expect(await rows("owner_sessions")).toEqual([]);
    await insert({});
    expect(await rows("owner_sessions")).toHaveLength(1);
  });

  it("when a start or a last use lies more than five minutes after D1's own time, then it is refused", async () => {
    const now = await d1Now();
    expect(String(await refusal(() => insert({ at: now + 310 })))).toMatch(/ahead/);
    await insert({ at: now });
    expect(String(await refusal(() => db.prepare("UPDATE owner_sessions SET last_seen = ?1").bind(now + 310).run()))).toMatch(/ahead/);
    await db.prepare("UPDATE owner_sessions SET last_seen = ?1").bind(now + 1).run();
  });

  it("when anything but last seen is changed, or last seen moves back or stays, then it is refused", async () => {
    await insert({});
    await db.prepare("UPDATE owner_sessions SET last_seen = 2000").run();
    for (const set of [`session_hash = '${tokenHash(2)}'`, `subject_id = '${subjectId("Other")}'`, "created_at = 1500", "lockdown_mark = 1", "last_seen = 1999", "last_seen = 2000", "created_at = 1500, last_seen = 3000"]) {
      expect(String(await refusal(() => db.prepare(`UPDATE owner_sessions SET ${set}`).run()))).toMatch(/owner session/);
    }
    expect(await rows("owner_sessions")).toMatchObject([{ created_at: 1000, last_seen: 2000, lockdown_mark: 0 }]);
  });

  it("when a row is written over it, then it is refused", async () => {
    await insert({});
    for (const verb of ["INSERT", "INSERT OR REPLACE"]) await refusal(() => insert({ verb, at: 5000 }));
    expect(await rows("owner_sessions")).toMatchObject([{ created_at: 1000 }]);
  });
});

it("security: given another Subject's row, when every other session of the Owner's ends, then theirs stays", async () => {
  await insert({ hash: tokenHash(1) });
  await insert({ hash: tokenHash(2) });
  await insert({ hash: tokenHash(3), subject: subjectId("Other") });
  await endOtherOwnerSessions(db, OWNER, tokenHash(1))?.run();
  expect((await rows("owner_sessions")).map((r) => r["session_hash"])).toEqual([tokenHash(1), tokenHash(3)]);
  await endOtherOwnerSessions(db, OWNER, null)?.run();
  expect((await rows("owner_sessions")).map((r) => r["session_hash"])).toEqual([tokenHash(3)]);
});
