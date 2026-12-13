// FER-0007 PR 2: the Owner code storage on real local D1 with Fermata's
// migrations applied. Every attempt is reserved under the hourly limit in
// one statement, so parallel codes can't all slip under it. The used step
// only moves forward. A Pending owner grant's shown fields are fixed, it
// ends once, and an Owner has at most one live at a time.
import { describe, expect, it } from "vitest";
import { commitOwnerCode, reserveOwnerAttempt } from "../../src/shell/storage/index.ts";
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
    const r = await value(reserveOwnerAttempt(db, { owner: OWNER, attemptId: attempt(1), now: T, since: HOUR_AGO, max: 5 }));
    expect(r).toEqual({ reserved: true, count: 1, lastUsed: undefined });
    expect(await rows("owner_code_failures")).toHaveLength(1);
  });

  it("security: given 20 attempts at once, when they reserve, then exactly 5 are reserved", async () => {
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => value(reserveOwnerAttempt(db, { owner: OWNER, attemptId: attempt(i), now: T, since: HOUR_AGO, max: 5 }))));
    expect(all.filter((r) => r.reserved)).toHaveLength(5);
    expect(all.filter((r) => !r.reserved).every((r) => r.count === 5)).toBe(true);
    expect(await rows("owner_code_failures")).toHaveLength(5);
  });

  it("counts only the last hour and prunes older attempts", async () => {
    await db.prepare("INSERT INTO owner_code_failures (attempt_id, owner_subject, at) VALUES (?1, ?2, ?3)").bind(attempt(90), OWNER, HOUR_AGO).run();
    const r = await value(reserveOwnerAttempt(db, { owner: OWNER, attemptId: attempt(1), now: T, since: HOUR_AGO, max: 5 }));
    expect(r.count).toBe(1);
    expect((await rows("owner_code_failures")).map((x) => x.attempt_id)).toEqual([attempt(1)]);
  });

  it("refuses a malformed request without writing", async () => {
    const r = await reserveOwnerAttempt(db, { owner: OWNER, attemptId: "not-hex", now: T, since: HOUR_AGO, max: 5 });
    expect(r.ok).toBe(false);
    expect(await rows("owner_code_failures")).toHaveLength(0);
  });
});

describe("committing a released Owner code", () => {
  it("consumes the step and drops the reservation in one batch", async () => {
    await value(reserveOwnerAttempt(db, { owner: OWNER, attemptId: attempt(1), now: T, since: HOUR_AGO, max: 5 }));
    expect(await value(commitOwnerCode(db, { owner: OWNER, step: 66_666_666, attemptId: attempt(1) }))).toBe(true);
    expect(await rows("owner_totp_state")).toEqual([{ owner_subject: OWNER, last_used_step: 66_666_666 }]);
    expect(await rows("owner_code_failures")).toHaveLength(0);
    const again = await value(reserveOwnerAttempt(db, { owner: OWNER, attemptId: attempt(2), now: T, since: HOUR_AGO, max: 5 }));
    expect(again.lastUsed).toBe(66_666_666);
  });

  it("security: given a step at or before the last used one, when it is committed, then the whole batch is refused and the reservation stays", async () => {
    await value(commitOwnerCode(db, { owner: OWNER, step: 10, attemptId: attempt(1) }));
    await value(reserveOwnerAttempt(db, { owner: OWNER, attemptId: attempt(2), now: T, since: HOUR_AGO, max: 5 }));
    for (const step of [10, 9]) expect(await commitOwnerCode(db, { owner: OWNER, step, attemptId: attempt(2) })).toEqual({ ok: true, value: false });
    expect(await rows("owner_totp_state")).toEqual([{ owner_subject: OWNER, last_used_step: 10 }]);
    expect(await rows("owner_code_failures")).toHaveLength(1);
  });

  it("security: given the same step committed twice at once, then exactly one succeeds", async () => {
    const both = await Promise.all([1, 2].map((n) => commitOwnerCode(db, { owner: OWNER, step: 500, attemptId: attempt(n) })));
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
