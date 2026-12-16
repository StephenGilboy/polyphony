// FER-0007 PR 2: the Owner code storage on real local D1 with Fermata's
// migrations applied. Every attempt is reserved under the hourly limit in
// one statement, so parallel codes can't all slip under it. The used step
// only moves forward. A Pending owner grant's shown fields are fixed, it
// ends once, and an Owner has at most one live at a time.
import { describe, expect, it } from "vitest";
import { commitOwnerCode, releasePendingOwnerGrant, reserveOwnerGuess } from "../../src/shell/storage/index.ts";
import { db, freshStorePerTest, refusal, rows, subjectId } from "./fixtures.ts";

freshStorePerTest();

const OWNER = subjectId("Owner");
const T = 2_000_000_000;
const HOUR_AGO = T - 60 * 60;
const attempt = (n: number) => n.toString(16).padStart(32, "0");

async function value<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: { code: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(`storage refused: ${r.error.code}`);
  return r.value;
}

function pending(cookie: string, createdAt = T) {
  return db
    .prepare("INSERT INTO pending_owner_grants (cookie_hash, owner_subject, auth_query, client_id, client_name, redirect_host, scopes, created_at) VALUES (?1, ?2, 'response_type=code', 'client-fixture-1', 'Fixture Client', 'client.example.test', 'owner:read', ?3)")
    .bind(cookie, OWNER, createdAt);
}

describe("reserving an Owner code attempt", () => {
  it("reserves under the limit and answers the count with the reservation and the last used step", async () => {
    const r = await value(reserveOwnerGuess(db, { owner: OWNER, guessId: attempt(1), now: T, since: HOUR_AGO, max: 5 }));
    expect(r).toEqual({ reserved: true, count: 1, lastUsed: undefined });
    expect(await rows("owner_code_failures")).toHaveLength(1);
  });

  it("security: given 20 attempts at once, when they reserve, then exactly 5 are reserved", async () => {
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => value(reserveOwnerGuess(db, { owner: OWNER, guessId: attempt(i), now: T, since: HOUR_AGO, max: 5 }))));
    expect(all.filter((r) => r.reserved)).toHaveLength(5);
    expect(all.filter((r) => !r.reserved).every((r) => r.count === 5)).toBe(true);
    expect(await rows("owner_code_failures")).toHaveLength(5);
  });

  it("counts only the last hour and prunes older attempts", async () => {
    await db.prepare("INSERT INTO owner_code_failures (guess_id, owner_subject, at) VALUES (?1, ?2, ?3)").bind(attempt(90), OWNER, HOUR_AGO).run();
    const r = await value(reserveOwnerGuess(db, { owner: OWNER, guessId: attempt(1), now: T, since: HOUR_AGO, max: 5 }));
    expect(r.count).toBe(1);
    expect((await rows("owner_code_failures")).map((x) => x.guess_id)).toEqual([attempt(1)]);
  });

  it("refuses a malformed request without writing", async () => {
    const r = await reserveOwnerGuess(db, { owner: OWNER, guessId: "not-hex", now: T, since: HOUR_AGO, max: 5 });
    expect(r.ok).toBe(false);
    expect(await rows("owner_code_failures")).toHaveLength(0);
  });
});

describe("committing a released Owner code", () => {
  it("consumes the step and drops the reservation in one batch", async () => {
    await value(reserveOwnerGuess(db, { owner: OWNER, guessId: attempt(1), now: T, since: HOUR_AGO, max: 5 }));
    expect(await value(commitOwnerCode(db, { owner: OWNER, spend: { step: 66_666_666 }, guessId: attempt(1) }))).toBe(true);
    expect(await rows("owner_totp_state")).toEqual([{ owner_subject: OWNER, last_used_step: 66_666_666 }]);
    expect(await rows("owner_code_failures")).toHaveLength(0);
    const again = await value(reserveOwnerGuess(db, { owner: OWNER, guessId: attempt(2), now: T, since: HOUR_AGO, max: 5 }));
    expect(again.lastUsed).toBe(66_666_666);
  });

  it("security: given a step at or before the last used one, when it is committed, then the whole batch is refused and the reservation stays", async () => {
    await value(commitOwnerCode(db, { owner: OWNER, spend: { step: 10 }, guessId: attempt(1) }));
    await value(reserveOwnerGuess(db, { owner: OWNER, guessId: attempt(2), now: T, since: HOUR_AGO, max: 5 }));
    for (const step of [10, 9]) expect(await commitOwnerCode(db, { owner: OWNER, spend: { step }, guessId: attempt(2) })).toEqual({ ok: true, value: false });
    expect(await rows("owner_totp_state")).toEqual([{ owner_subject: OWNER, last_used_step: 10 }]);
    expect(await rows("owner_code_failures")).toHaveLength(1);
  });

  it("security: given the same step committed twice at once, then exactly one succeeds", async () => {
    const both = await Promise.all([1, 2].map((n) => commitOwnerCode(db, { owner: OWNER, spend: { step: 500 }, guessId: attempt(n) })));
    expect(both.filter((r) => r.ok && r.value)).toHaveLength(1);
  });
});

describe("a Pending owner grant's row", () => {
  it("security: keeps one live row per Owner", async () => {
    await pending("a".repeat(64)).run();
    expect(String(await refusal(() => pending("b".repeat(64)).run()))).toMatch(/UNIQUE/);
    await db.prepare("UPDATE pending_owner_grants SET ended_at = ?1, end_reason = 'expired' WHERE cookie_hash = ?2").bind(T + 600, "a".repeat(64)).run();
    await pending("b".repeat(64)).run();
  });

  it("security: the Scopes shown are fixed and it ends once", async () => {
    await pending("a".repeat(64)).run();
    expect(String(await refusal(() => db.prepare("UPDATE pending_owner_grants SET scopes = 'owner:write'").run()))).toMatch(/fixed/);
    await db.prepare("UPDATE pending_owner_grants SET ended_at = ?1, end_reason = 'released', released_step = 7").bind(T + 1).run();
    expect(String(await refusal(() => db.prepare("UPDATE pending_owner_grants SET end_reason = 'denied', released_step = NULL").run()))).toMatch(/fixed/);
  });

  it("refuses a release without its step, or an end without a time", async () => {
    await pending("a".repeat(64)).run();
    expect(String(await refusal(() => db.prepare("UPDATE pending_owner_grants SET ended_at = ?1, end_reason = 'released'").bind(T).run()))).toMatch(/CHECK/);
    expect(String(await refusal(() => db.prepare("UPDATE pending_owner_grants SET end_reason = 'denied'").run()))).toMatch(/CHECK/);
  });
});

describe("security: the used step can't be reset (PR 4b, migration 0007)", () => {
  const refused = async (sql: string, ...binds: unknown[]) => {
    await expect(db.prepare(sql).bind(...binds).run()).rejects.toThrow();
  };

  it("given a used step, when its row is deleted, then D1 refuses and the step stays", async () => {
    await value(commitOwnerCode(db, { owner: OWNER, spend: { step: 10 }, guessId: attempt(1) }));
    await refused("DELETE FROM owner_totp_state WHERE owner_subject = ?1", OWNER);
    await refused("DELETE FROM owner_totp_state");
    expect(await rows("owner_totp_state")).toEqual([{ owner_subject: OWNER, last_used_step: 10 }]);
  });

  it("given a used step, when INSERT OR REPLACE writes it at or below that step, then D1 refuses, with recursive triggers on or off", async () => {
    await value(commitOwnerCode(db, { owner: OWNER, spend: { step: 10 }, guessId: attempt(1) }));
    for (const mode of ["ON", "OFF"]) {
      for (const step of [10, 9, 0]) {
        await expect(db.batch([db.prepare(`PRAGMA recursive_triggers = ${mode}`), db.prepare("INSERT OR REPLACE INTO owner_totp_state (owner_subject, last_used_step) VALUES (?1, ?2)").bind(OWNER, step)])).rejects.toThrow();
      }
    }
    expect(await rows("owner_totp_state")).toEqual([{ owner_subject: OWNER, last_used_step: 10 }]);
  });

  it("given a used step, when a later step is committed, then it still moves forward", async () => {
    await value(commitOwnerCode(db, { owner: OWNER, spend: { step: 10 }, guessId: attempt(1) }));
    expect(await value(commitOwnerCode(db, { owner: OWNER, spend: { step: 11 }, guessId: attempt(2) }))).toBe(true);
    expect(await rows("owner_totp_state")).toEqual([{ owner_subject: OWNER, last_used_step: 11 }]);
  });
});

describe("security: releasing a Pending owner grant at its time limit (PR 3b review note 4)", () => {
  it("given a pending exactly its lifetime old, when it is released, then nothing changes and the reservation stays", async () => {
    const cookie = "b".repeat(64);
    await pending(cookie, T - 600).run();
    await value(reserveOwnerGuess(db, { owner: OWNER, guessId: attempt(1), now: T, since: HOUR_AGO, max: 5 }));
    expect(await value(releasePendingOwnerGrant(db, { cookieHash: cookie, owner: OWNER, spend: { step: 20 }, guessId: attempt(1), now: T, lifetime: 600 }))).toBe(false);
    expect((await rows("pending_owner_grants"))[0]?.ended_at).toBeNull();
    expect(await rows("owner_totp_state")).toEqual([]);
    expect(await rows("owner_code_failures")).toHaveLength(1);
  });

  it("given a pending one second younger, when it is released, then it is", async () => {
    const cookie = "c".repeat(64);
    await pending(cookie, T - 599).run();
    await value(reserveOwnerGuess(db, { owner: OWNER, guessId: attempt(1), now: T, since: HOUR_AGO, max: 5 }));
    expect(await value(releasePendingOwnerGrant(db, { cookieHash: cookie, owner: OWNER, spend: { step: 20 }, guessId: attempt(1), now: T, lifetime: 600 }))).toBe(true);
  });
});
