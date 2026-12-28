// FER-0013 PR 3 (D-426): the owner_confirmations table keeps itself honest.
// One belongs to a session that is there, is confirmed once and then used
// once, and goes when its session goes. Raw SQL here is the SQL a stray
// change or an attacker with D1 access would issue.
import { useStep } from "@polyphony/counterpoint";
import { beforeEach, describe, expect, it } from "vitest";
import { confirmStatements, endConfirmation, openConfirmation, readConfirmation, useConfirmation } from "../../src/shell/storage/owner_confirmations.ts";
import { d1Now, db, freshStorePerTest, refusal, rows, subjectId, tokenHash } from "./fixtures.ts";

freshStorePerTest();

const SESSION = tokenHash(1);
const session = (hash: string) => db.prepare("INSERT INTO owner_sessions (session_hash, subject_id, created_at, lockdown_mark, last_seen) VALUES (?1, ?2, 1000, 0, 1000)").bind(hash, subjectId("Owner")).run();
type Over = { ref?: string; session?: string; kind?: string; digest?: string; counts?: string; opened?: number; confirmed?: number; used?: number; verb?: string };
const insert = (o: Over = {}) =>
  db
    .prepare(`${o.verb ?? "INSERT"} INTO owner_confirmations VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
    .bind(o.ref ?? tokenHash(10), o.session ?? SESSION, o.kind ?? "lessons_review", o.digest ?? tokenHash(99), o.counts ?? "{}", o.opened ?? 1000, o.confirmed ?? null, o.used ?? null)
    .run();
const set = (what: string) => db.prepare(`UPDATE owner_confirmations SET ${what}`).run();

beforeEach(async () => {
  await session(SESSION);
});

describe("security: given an Owner confirmation's row", () => {
  it("when it begins, then a malformed value, a step already taken or a session that isn't there is refused", async () => {
    for (const bad of [{ ref: "raw-reference" }, { kind: "Lessons" }, { kind: "" }, { digest: "abc" }, { counts: "" }, { counts: "x".repeat(257) }, { opened: -1 }, { confirmed: 1000 }, { used: 1000 }, { session: tokenHash(2) }]) await refusal(() => insert(bad));
    expect(await rows("owner_confirmations")).toEqual([]);
    await insert();
    expect(await rows("owner_confirmations")).toHaveLength(1);
  });

  it("when another is written over it, or beside it for the same session and kind, then it is refused", async () => {
    await session(tokenHash(2));
    await insert();
    for (const verb of ["INSERT", "INSERT OR REPLACE"]) for (const over of [{ session: tokenHash(2) }, { ref: tokenHash(11) }]) await refusal(() => insert({ verb, ...over, digest: tokenHash(98) }));
    expect(await rows("owner_confirmations")).toMatchObject([{ session_hash: SESSION, digest: tokenHash(99) }]);
  });

  it("when a time lies more than five minutes after D1's own, then it is refused", async () => {
    const now = await d1Now();
    expect(String(await refusal(() => insert({ opened: now + 310 })))).toMatch(/ahead/);
    await insert({ opened: now });
    await refusal(() => set(`confirmed_at = ${now + 310}`));
    await set(`confirmed_at = ${now + 1}`);
    await refusal(() => set(`used_at = ${now + 310}`));
    await set(`used_at = ${now + 2}`);
  });

  it("when its steps come out of order, twice or back, or anything else changes, then it is refused", async () => {
    await insert();
    const fixed = [`reference_hash = '${tokenHash(11)}'`, `session_hash = '${tokenHash(2)}'`, "kind = 'other'", `digest = '${tokenHash(98)}'`, "counts = '{\"a\":1}'", "opened_at = 1001"];
    const refuse = async (all: readonly string[]) => {
      for (const s of all) expect(String(await refusal(() => set(s))), s).toMatch(/confirmed once, then used once/);
    };
    await refuse([...fixed, "used_at = 1001", "confirmed_at = 1001, used_at = 1002", "confirmed_at = 1001, digest = kind", `confirmed_at = 1001, reference_hash = '${tokenHash(11)}'`]);
    await set("confirmed_at = 1010");
    await refuse([...fixed, "confirmed_at = 1011", "confirmed_at = 1010", "confirmed_at = NULL", "used_at = 1011, confirmed_at = 1011", "used_at = 1011, opened_at = 1005", `used_at = 1011, reference_hash = '${tokenHash(11)}'`]);
    await set("used_at = 1020");
    await refuse([...fixed, "used_at = 1021", "used_at = 1020", "used_at = NULL", "confirmed_at = NULL, used_at = NULL"]);
    expect(await rows("owner_confirmations")).toMatchObject([{ opened_at: 1000, confirmed_at: 1010, used_at: 1020 }]);
  });

  it("when another Worker's clock is behind, then a step may be dated 5 seconds before the last one and no more, as Counterpoint reads it", async () => {
    const reads = (confirmedAt: number) => useStep({ kind: "lessons_review", openedAt: 1000, confirmedAt, usedAt: null }, "lessons_review", true, 1100);
    expect([reads(994), reads(995)]).toEqual([{ ok: true, value: "Refused" }, { ok: true, value: "Go" }]);
    await insert();
    await refusal(() => set("confirmed_at = 994"));
    await set("confirmed_at = 995");
    await refusal(() => set("used_at = 989"));
    await set("used_at = 990");
  });

  it("when its session's row goes, then it goes too, and another session's stays", async () => {
    await session(tokenHash(2));
    await insert();
    await insert({ ref: tokenHash(11), session: tokenHash(2) });
    await db.prepare("DELETE FROM owner_sessions WHERE session_hash = ?1").bind(SESSION).run();
    expect(await rows("owner_confirmations")).toMatchObject([{ session_hash: tokenHash(2) }]);
  });
});

// The guarded statements themselves, without the rule that reads the row first: this is what stands between two requests at once.
describe("security: given the statement that uses an Owner confirmation", () => {
  const key = { hash: tokenHash(10), sessionHash: SESSION };
  const usable = async () => {
    await insert();
    await set("confirmed_at = 1010");
  };
  const NONE = { ok: true, value: null };

  it("when it is asked as another kind or by another session, then nothing is used up, and as its own it answers once", async () => {
    await usable();
    await session(tokenHash(2));
    expect(await useConfirmation(db, key, "other", 1020)).toEqual(NONE);
    expect(await useConfirmation(db, { ...key, sessionHash: tokenHash(2) }, "lessons_review", 1020)).toEqual(NONE);
    expect(await rows("owner_confirmations")).toMatchObject([{ used_at: null }]);
    expect(await useConfirmation(db, key, "lessons_review", 1020)).toEqual({ ok: true, value: { kind: "lessons_review", digest: tokenHash(99) } });
    expect(await useConfirmation(db, key, "lessons_review", 1021)).toEqual(NONE);
    expect(await rows("owner_confirmations")).toMatchObject([{ used_at: 1020 }]);
  });

  it("when nothing confirmed it, then it answers none", async () => {
    await insert();
    expect(await useConfirmation(db, key, "lessons_review", 1020)).toEqual(NONE);
    expect(await rows("owner_confirmations")).toMatchObject([{ used_at: null }]);
  });

  it("when two requests use it at once, then one gets the digest", async () => {
    await usable();
    const both = await Promise.all([1020, 1020].map((now) => useConfirmation(db, key, "lessons_review", now)));
    expect(both.map((r) => r.ok && r.value !== null).sort()).toEqual([false, true]);
  });
});

describe("security: given the statements that confirm one", () => {
  const key = { hash: tokenHash(10), sessionHash: SESSION };
  const run = async () => {
    const statements = confirmStatements(db, key, 1010);
    if (statements === null) throw new Error("the key is well formed");
    return db.batch([...statements]);
  };

  it("when it is there, then it is confirmed with an Audit entry for the session's Subject; a second time the batch fails", async () => {
    await insert();
    await run();
    await refusal(run);
    expect(await rows("owner_confirmations")).toMatchObject([{ confirmed_at: 1010 }]);
    expect(await rows("audit_log")).toMatchObject([{ event: "owner_confirmed", subject_id: subjectId("Owner") }]);
  });

  it("when it belongs to another session, then the batch fails and it stays open", async () => {
    await insert();
    await session(tokenHash(2));
    const statements = confirmStatements(db, { ...key, sessionHash: tokenHash(2) }, 1010);
    if (statements === null) throw new Error("the key is well formed");
    // The first statement alone too: it is what would confirm it.
    await db.batch(statements.slice(0, 1));
    expect(await rows("owner_confirmations")).toMatchObject([{ confirmed_at: null }]);
    await refusal(() => db.batch([...statements]));
    expect(await rows("audit_log")).toEqual([]);
  });

  it("when another took its place meanwhile, then the batch fails and the new one stays open", async () => {
    await insert();
    expect(await openConfirmation(db, { hash: tokenHash(11), sessionHash: SESSION, kind: "lessons_review", digest: tokenHash(98), counts: "{}", now: 1005 })).toEqual({ ok: true, value: null });
    await refusal(run);
    expect(await rows("audit_log")).toEqual([]);
    expect(await readConfirmation(db, { ...key, hash: tokenHash(11) })).toMatchObject({ ok: true, value: { row: { confirmedAt: null } } });
  });
});

describe("security: given the statement that ends one", () => {
  it("when another session asks, then it stays; when its own does, then only that one goes", async () => {
    await session(tokenHash(2));
    await insert();
    await insert({ ref: tokenHash(11), session: tokenHash(2) });
    expect(await endConfirmation(db, { hash: tokenHash(10), sessionHash: tokenHash(2) })).toEqual({ ok: true, value: null });
    expect(await rows("owner_confirmations")).toHaveLength(2);
    expect(await endConfirmation(db, { hash: tokenHash(10), sessionHash: SESSION })).toEqual({ ok: true, value: null });
    expect(await rows("owner_confirmations")).toMatchObject([{ reference_hash: tokenHash(11) }]);
  });
});
