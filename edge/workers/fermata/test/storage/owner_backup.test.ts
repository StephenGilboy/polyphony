// FER-0008 PR 2 (D-36; migration 0008): the Owner's backup codes on real
// local D1. A set is replaced once and never deleted; a code joins only a
// live set, ten at most, and is spent once, only from the live set, by one
// guess. Spending is part of the commit that releases: a code spent before,
// or a replaced set's, aborts the whole batch, so a lost race does nothing.
import { describe, expect, it } from "vitest";
import { commitOwnerCode, findBackupCode, releasePendingOwnerGrant, reserveOwnerGuess, unspentBackupCodes } from "../../src/shell/storage/index.ts";
import { db, freshStorePerTest, refusal, rows, subjectId } from "./fixtures.ts";

freshStorePerTest();

const OWNER = subjectId("Owner");
const OTHER = subjectId("Other");
const T = 2_000_000_000;
const HOUR_AGO = T - 60 * 60;
const hex32 = (n: number) => n.toString(16).padStart(32, "0");
const hash = (n: number) => n.toString(16).padStart(64, "0");
const SET = hex32(0xa);
const SET2 = hex32(0xb);

async function value<V>(p: Promise<{ ok: true; value: V } | { ok: false; error: { code: string } }>): Promise<V> {
  const r = await p;
  if (!r.ok) throw new Error(`storage refused: ${r.error.code}`);
  return r.value;
}

/** A live set for owner with codes 1..n (by hash). */
async function liveSet(setId = SET, owner = OWNER, n = 10, from = 1): Promise<void> {
  await db.prepare("INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES (?1, ?2, ?3)").bind(setId, owner, T - 10).run();
  for (let i = from; i < from + n; i++) await db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) VALUES (?1, ?2)").bind(hash(i), setId).run();
}

const reserve = (n: number) => value(reserveOwnerGuess(db, { owner: OWNER, guessId: hex32(n), now: T, since: HOUR_AGO, max: 5 }));

describe("given the Owner's live backup set", () => {
  it("then a code's hash is found Unspent, a spent one Spent, and another Owner's, a replaced set's or a made-up one Unknown", async () => {
    await liveSet();
    await liveSet(SET2, OTHER, 1, 50);
    expect(await value(findBackupCode(db, OWNER, hash(1)))).toBe("Unspent");
    await reserve(1);
    expect(await value(commitOwnerCode(db, { owner: OWNER, guessId: hex32(1), spend: { backup: hash(1), now: T } }))).toBe(true);
    expect(await value(findBackupCode(db, OWNER, hash(1)))).toBe("Spent");
    expect(await value(findBackupCode(db, OWNER, hash(50)))).toBe("Unknown");
    expect(await value(findBackupCode(db, OWNER, hash(99)))).toBe("Unknown");
    await db.prepare("UPDATE owner_backup_sets SET replaced_at = ?2 WHERE set_id = ?1").bind(SET, T).run();
    expect(await value(findBackupCode(db, OWNER, hash(2)))).toBe("Unknown");
  });

  it("then the count of unspent codes and whether a set exists are answered", async () => {
    expect(await value(unspentBackupCodes(db, OWNER))).toEqual({ live: false, unspent: 0, size: 0 });
    await liveSet();
    await reserve(1);
    await value(commitOwnerCode(db, { owner: OWNER, guessId: hex32(1), spend: { backup: hash(3), now: T } }));
    expect(await value(unspentBackupCodes(db, OWNER))).toEqual({ live: true, unspent: 9, size: 10 });
  });

  it("when a code releases, then the commit spends it by this guess, drops the reservation and runs the caller's statements, all together", async () => {
    await liveSet();
    await reserve(7);
    await db.prepare("CREATE TABLE IF NOT EXISTS t_also (x INTEGER)").run();
    const also = [db.prepare("INSERT INTO t_also (x) VALUES (1)")];
    expect(await value(commitOwnerCode(db, { owner: OWNER, guessId: hex32(7), spend: { backup: hash(2), now: T } }, also))).toBe(true);
    expect((await rows("owner_backup_codes")).find((c) => c["code_hash"] === hash(2))).toMatchObject({ spent_at: T, spent_by: hex32(7) });
    expect(await rows("owner_code_failures")).toEqual([]);
    expect((await db.prepare("SELECT count(*) AS n FROM t_also").first<{ n: number }>())?.n).toBe(1);
    await db.prepare("DROP TABLE t_also").run();
  });
});

describe("security: a backup code is spent once (D-36)", () => {
  it("given two guesses with the same code at once, then exactly one commits; the loser's batch does nothing and its guess stays counted", async () => {
    await liveSet();
    await reserve(1);
    await reserve(2);
    await db.prepare("CREATE TABLE IF NOT EXISTS t_also (n INTEGER)").run();
    const both = await Promise.all([1, 2].map((n) => value(commitOwnerCode(db, { owner: OWNER, guessId: hex32(n), spend: { backup: hash(4), now: T } }, [db.prepare("INSERT INTO t_also (n) VALUES (?1)").bind(n)]))));
    expect(both.filter(Boolean)).toHaveLength(1);
    expect((await db.prepare("SELECT count(*) AS n FROM t_also").first<{ n: number }>())?.n).toBe(1);
    expect(await rows("owner_code_failures")).toHaveLength(1);
    await db.prepare("DROP TABLE t_also").run();
  });

  it("given a spent code, when it is spent again or set back, then storage refuses", async () => {
    await liveSet();
    await reserve(1);
    await value(commitOwnerCode(db, { owner: OWNER, guessId: hex32(1), spend: { backup: hash(1), now: T } }));
    await reserve(2);
    expect(await value(commitOwnerCode(db, { owner: OWNER, guessId: hex32(2), spend: { backup: hash(1), now: T + 1 } }))).toBe(false);
    for (const q of ["UPDATE owner_backup_codes SET spent_at = NULL, spent_by = NULL", "UPDATE owner_backup_codes SET spent_at = 1, spent_by = '" + hex32(9) + "' WHERE spent_at IS NOT NULL"])
      expect((await refusal(() => db.prepare(q).run())).message).toMatch(/spent once/);
  });

  it("given a replaced set, when one of its codes is spent, then the batch is refused", async () => {
    await liveSet();
    await db.prepare("UPDATE owner_backup_sets SET replaced_at = ?2 WHERE set_id = ?1").bind(SET, T).run();
    await reserve(1);
    expect(await value(commitOwnerCode(db, { owner: OWNER, guessId: hex32(1), spend: { backup: hash(1), now: T } }))).toBe(false);
    expect(await rows("owner_code_failures")).toHaveLength(1);
  });

  it("then a code can't be deleted, moved to another set, re-hashed, spent without its guess, or two codes spent by one guess", async () => {
    await liveSet();
    await liveSet(SET2, OTHER, 1, 50);
    for (const q of [
      "DELETE FROM owner_backup_codes",
      `UPDATE owner_backup_codes SET set_id = '${SET2}' WHERE code_hash = '${hash(1)}'`,
      `UPDATE owner_backup_codes SET code_hash = '${hash(77)}', spent_at = 1, spent_by = '${hex32(1)}' WHERE code_hash = '${hash(1)}'`,
      `UPDATE owner_backup_codes SET spent_at = 1 WHERE code_hash = '${hash(1)}'`,
    ])
      await refusal(() => db.prepare(q).run());
    await db.prepare(`UPDATE owner_backup_codes SET spent_at = 1, spent_by = '${hex32(1)}' WHERE code_hash = '${hash(1)}'`).run();
    await refusal(() => db.prepare(`UPDATE owner_backup_codes SET spent_at = 1, spent_by = '${hex32(1)}' WHERE code_hash = '${hash(2)}'`).run());
  });
});

describe("security: a backup set is replaced once and holds ten codes at most", () => {
  it("then one live set per Owner; a set is never deleted, revived or moved; codes join only a live set, unspent, ten at most", async () => {
    await liveSet();
    await refusal(() => db.prepare("INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES (?1, ?2, ?3)").bind(SET2, OWNER, T).run());
    await refusal(() => db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) VALUES (?1, ?2)").bind(hash(11), SET).run());
    for (const q of ["DELETE FROM owner_backup_sets", `UPDATE owner_backup_sets SET owner_subject = '${OTHER}'`, "UPDATE owner_backup_sets SET created_at = 1"]) await refusal(() => db.prepare(q).run());
    await db.prepare("UPDATE owner_backup_sets SET replaced_at = ?1").bind(T).run();
    await refusal(() => db.prepare("UPDATE owner_backup_sets SET replaced_at = NULL").run());
    await refusal(() => db.prepare("UPDATE owner_backup_sets SET replaced_at = ?1").bind(T + 1).run());
    await refusal(() => db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) VALUES (?1, ?2)").bind(hash(12), SET).run());
    await liveSet(SET2, OWNER, 1, 30);
    await refusal(() => db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id, spent_at, spent_by) VALUES (?1, ?2, 1, ?3)").bind(hash(31), SET2, hex32(3)).run());
  });
});

describe("given a held Owner grant, when a backup code releases it", () => {
  const pending = (cookie: string) =>
    db
      .prepare("INSERT INTO pending_owner_grants (cookie_hash, owner_subject, auth_query, client_id, client_name, redirect_host, scopes, created_at) VALUES (?1, ?2, 'response_type=code', 'client-fixture-1', 'Fixture Client', 'client.example.test', 'owner:read', ?3)")
      .bind(cookie, OWNER, T - 10)
      .run();

  it("then the pending ends released with step 0, the code is spent by this guess and the reservation goes, in one batch", async () => {
    await liveSet();
    await pending("a".repeat(64));
    await reserve(1);
    expect(await value(releasePendingOwnerGrant(db, { cookieHash: "a".repeat(64), owner: OWNER, spend: { backup: hash(5), now: T }, guessId: hex32(1), now: T, lifetime: 600 }))).toBe(true);
    expect((await rows("pending_owner_grants"))[0]).toMatchObject({ end_reason: "released", released_step: 0, ended_at: T });
    expect((await rows("owner_backup_codes")).find((c) => c["code_hash"] === hash(5))).toMatchObject({ spent_at: T, spent_by: hex32(1) });
    expect(await rows("owner_code_failures")).toEqual([]);
    expect(await rows("owner_totp_state")).toEqual([]);
  });

  it("security: then a code already spent releases nothing: the pending stays live and the guess stays counted", async () => {
    await liveSet();
    await pending("b".repeat(64));
    await reserve(1);
    await value(commitOwnerCode(db, { owner: OWNER, guessId: hex32(1), spend: { backup: hash(5), now: T - 5 } }));
    await reserve(2);
    expect(await value(releasePendingOwnerGrant(db, { cookieHash: "b".repeat(64), owner: OWNER, spend: { backup: hash(5), now: T }, guessId: hex32(2), now: T, lifetime: 600 }))).toBe(false);
    expect((await rows("pending_owner_grants"))[0]?.["ended_at"]).toBeNull();
    expect(await rows("owner_code_failures")).toHaveLength(1);
  });

  it("security: then a TOTP release can't claim step 0, which marks a backup code's release", async () => {
    expect((await releasePendingOwnerGrant(db, { cookieHash: "c".repeat(64), owner: OWNER, spend: { step: 0 }, guessId: hex32(1), now: T, lifetime: 600 })).ok).toBe(false);
  });
});
