// ANT-0006 PR 4: the Owner's writes. antiphon.triage_set, antiphon.state_set
// and antiphon.sender_set each change the one Message or sender they name,
// and record what it was, when and through which Grant. Through a real
// AntiphonMotif over local D1; the caller check covers these Tools in
// vocabulary.test.ts.
import { acceptMessage, standing } from "@polyphony/antiphon";
import { beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "../src/shell/storage.ts";
import { TEST_OWNER } from "./fixtures/config.ts";
import { direct, envWith } from "./fixtures/direct.ts";
import { RECENT, everything, mark, seed, someone, store } from "./fixtures/inbox.ts";
import { DB, OWNER, SAMPLE_VOCABULARY, TABLES, body, call, reset } from "./fixtures/world.ts";
import { logsOf, nowSeconds } from "./helpers.ts";

type Answer = { done: boolean; reference?: string; refusal?: string; findings?: { path: string; rule: string }[]; state?: string; mark?: string; in_effect?: Record<"priority" | "category" | "tags", { value: unknown; by: string }> };
type Tool = "antiphon.triage_set" | "antiphon.state_set" | "antiphon.sender_set";

const NOT_FOUND = { kind: "err", code: "not_found", message: "not found" };
const INVALID = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
const INTERNAL = { kind: "err", code: "internal", message: "internal" };
const CHANGED = { done: false, refusal: "changed" };
const MONTH = 30 * 24 * 60;
// The sample Vocabulary has one Tag; these tests need two.
const SAMPLE = JSON.parse(SAMPLE_VOCABULARY) as { tags: { id: string; label: string }[] };
const TAG = SAMPLE.tags[0]?.id as string;
const TAG2 = "another_tag";
const TWO_TAGS = JSON.stringify({ ...SAMPLE, tags: [...SAMPLE.tags, { id: TAG2, label: "Another Tag" }] });

const write = async (tool: Tool, args: unknown) => body<Answer>(await call(tool, args, OWNER));
const triageSet = (reference: string, change: object) => write("antiphon.triage_set", { reference, ...change });
const stateSet = (reference: string, state: string) => write("antiphon.state_set", { reference, state });
const senderSet = (reference: string, m: string) => write("antiphon.sender_set", { reference, mark: m });
const refs = async (args: unknown = {}) => body<{ messages: { reference: string }[] }>(await call("antiphon.inbox", args, OWNER)).messages.map((m) => m.reference);
const senders = async () => body<{ senders: Record<string, unknown>[] }>(await call("antiphon.senders", {}, OWNER)).senders;
const run = (sql: string, ...v: unknown[]) => DB.prepare(sql).bind(...v).run();
const rows = async (sql: string, ...v: unknown[]) => (await DB.prepare(sql).bind(...v).all<Record<string, unknown>>()).results;
const changes = (reference: string) => rows("SELECT tool, field, previous, next, grant_id FROM changes WHERE reference = ? ORDER BY rowid", reference);
const markChanges = () => rows("SELECT sender_key, previous, next, grant_id FROM mark_changes ORDER BY rowid");
const minutes = async (reference: string) => (await rows("SELECT handled_minute AS handled, spam_minute AS spam FROM messages WHERE reference = ?", reference))[0] as { handled: number | null; spam: number | null };
const now = () => Math.floor(nowSeconds() / 60);
/** Whether `minute` is this one, or the one before when the clock just turned. */
const isNow = (minute: unknown) => typeof minute === "number" && now() - minute <= 1 && minute <= now();

/** A database on which `first` lands after a Tool has read and before its batch. */
function racing(first: () => Promise<unknown>): D1Database {
  const real = DB as unknown as D1Database;
  let done = false;
  return {
    prepare: (sql) => real.prepare(sql),
    batch: async (statements) => {
      if (!done) {
        done = true;
        await first();
      }
      return real.batch(statements);
    },
  };
}

beforeEach(() => reset(TWO_TAGS));

describe("antiphon.triage_set", () => {
  it("corrects the Message it names, answers what is in effect, and leaves every other Message as it was", async () => {
    const other = await seed({ suggestion: { priority: "high", tags: [TAG] } });
    const before = await rows("SELECT * FROM messages WHERE reference = ?", other);
    const reference = await seed({ suggestion: { priority: "low", tags: [TAG] } });
    expect(await triageSet(reference, { priority: "urgent", category: "question", tags: [TAG2] })).toEqual({
      done: true,
      reference,
      in_effect: { priority: { value: "urgent", by: "owner" }, category: { value: "question", by: "owner" }, tags: { value: [TAG2], by: "owner" } },
    });
    expect(await refs({ priority: "urgent", category: "question", tag: TAG2 })).toEqual([reference]);
    expect(await refs({ tag: TAG })).toEqual([other]);
    expect(await rows("SELECT * FROM messages WHERE reference = ?", other)).toEqual(before);
    expect(await changes(other)).toEqual([]);
  });

  it("records each value it changed, what it was, and through which Grant and when", async () => {
    const reference = await seed({ suggestion: { priority: "low", tags: [TAG] } });
    await triageSet(reference, { priority: "high", tags: [TAG2, TAG] });
    await triageSet(reference, { category: "question", priority: "spam" });
    const by = { tool: "antiphon.triage_set", grant_id: "owner-grant" };
    expect(await changes(reference)).toEqual([
      { ...by, field: "priority", previous: "low", next: "high" },
      { ...by, field: "tags", previous: JSON.stringify([TAG]), next: JSON.stringify([TAG, TAG2].sort()) },
      { ...by, field: "priority", previous: "high", next: "spam" },
      { ...by, field: "category", previous: "speaking", next: "question" },
    ]);
    expect((await rows("SELECT minute FROM changes")).every((r) => isNow(r.minute))).toBe(true);
  });

  it("keeps what an earlier Correction set, and records nothing when nothing changes", async () => {
    const reference = await seed();
    await triageSet(reference, { priority: "high" });
    expect((await triageSet(reference, { tags: [TAG] })).in_effect).toMatchObject({ priority: { value: "high", by: "owner" }, tags: { value: [TAG], by: "owner" } });
    const before = await everything(TABLES);
    expect(await triageSet(reference, { priority: "high", tags: [TAG] })).toMatchObject({ done: true, in_effect: { priority: { value: "high" } } });
    expect(await everything(TABLES)).toBe(before);
  });

  it("given the Priority Triage already gave, makes it the Owner's, and records that", async () => {
    const reference = await seed({ suggestion: { priority: "high" } });
    expect((await triageSet(reference, { priority: "high" })).in_effect?.priority).toEqual({ value: "high", by: "owner" });
    expect(await changes(reference)).toMatchObject([{ field: "priority", previous: "high", next: "high" }]);
  });

  it("given a Message without a Triage record, corrects it, and Triage arriving later doesn't undo that", async () => {
    const reference = await seed({ suggestion: { priority: "urgent" } });
    // Triage's record is kept aside until after the Correction.
    const record = (await rows("SELECT record FROM triage"))[0]?.record as string;
    await run("DELETE FROM triage");
    await run("UPDATE messages SET priority = 2");
    expect((await triageSet(reference, { priority: "low" })).in_effect).toMatchObject({ priority: { value: "low", by: "owner" }, tags: { value: [], by: "default" } });
    await run("INSERT INTO triage (reference, record) VALUES (?, ?)", reference, record);
    expect(await refs({ priority: "low" })).toEqual([reference]);
    expect((await triageSet(reference, { tags: [] })).in_effect?.priority).toEqual({ value: "low", by: "owner" });
  });

  it("refuses a value outside the Vocabulary or the closed sets by path and rule, never the value, and stores nothing", async () => {
    const reference = await seed();
    const before = await everything(TABLES);
    for (const [change, path, rule] of [
      [{ priority: "zq" }, "$.priority", "wrong_type"],
      [{ category: "zq" }, "$.category", "unknown_category"],
      [{ tags: ["zq"] }, "$.tags[0]", "unknown_tag"],
      [{ tags: [TAG, TAG] }, "$.tags[1]", "duplicate_id"],
      [{ tags: TAG }, "$.tags", "wrong_type"],
      [{ priority: "high", category: "zq" }, "$.category", "unknown_category"],
      [{ priority: "zq".repeat(5000) }, "$", "too_large"],
      [{}, "$", "nothing_to_change"],
    ] as const) {
      const r = await triageSet(reference, change);
      expect(r, JSON.stringify(change).slice(0, 80)).toEqual({ done: false, findings: [{ path, rule }] });
    }
    expect(await everything(TABLES)).toBe(before);
  });

  it("given a record that can't be read, says so and changes nothing", async () => {
    for (const [table, column] of [["messages", "stored"], ["triage", "record"], ["corrections", "record"]] as const) {
      const reference = await seed({ suggestion: { priority: "high" }, correction: { priority: "low" } });
      await run(`UPDATE ${table} SET ${column} = '{"zq":1}' WHERE reference = ?`, reference);
      const before = await everything(TABLES);
      expect(await triageSet(reference, { priority: "urgent" })).toEqual({ done: false, refusal: "unreadable" });
      expect(await everything(TABLES)).toBe(before);
    }
  });
});

describe("antiphon.state_set", () => {
  it("sets the state, which the sender sees, and records each change", async () => {
    const who = someone();
    const reference = await seed({ subject: who });
    expect(await stateSet(reference, "read")).toEqual({ done: true, reference, state: "read" });
    expect(body<{ messages: { state: string }[] }>(await call("antiphon.my_messages", {}, { subject: who })).messages[0]?.state).toBe("read");
    await stateSet(reference, "handled");
    const by = { tool: "antiphon.state_set", field: "state", grant_id: "owner-grant" };
    expect(await changes(reference)).toEqual([{ ...by, previous: "received", next: "read" }, { ...by, previous: "read", next: "handled" }]);
    expect(await refs()).toEqual([]);
    expect(await refs({ state: "handled" })).toEqual([reference]);
  });

  it("given the state it already has, answers done and records nothing", async () => {
    const reference = await seed();
    const before = await everything(TABLES);
    expect(await stateSet(reference, "received")).toEqual({ done: true, reference, state: "received" });
    expect(await everything(TABLES)).toBe(before);
  });

  it("works on a Message that can't be read, so it can be put away", async () => {
    const reference = await seed();
    await run("UPDATE messages SET stored = '{}'");
    expect(await stateSet(reference, "handled")).toMatchObject({ done: true });
  });
});

describe("antiphon.sender_set", () => {
  it("marks the sender of the Message it names, changes the Mark, and takes it back, recording each", async () => {
    const who = someone();
    const [first, second] = [await seed({ subject: who, message: { name: "Kim Example" } }), await seed({ subject: who, message: { name: "Kim Example" } })];
    await seed();
    expect(await senderSet(first, "known")).toEqual({ done: true, reference: first, mark: "known" });
    expect(await senders()).toMatchObject([{ reference: first, mark: "known", stated: { name: "Kim Example" } }]);
    // Through another of their Messages: the same sender, now by that reference.
    expect(await senderSet(second, "blocked")).toEqual({ done: true, reference: second, mark: "blocked" });
    expect(await senders()).toMatchObject([{ reference: second, mark: "blocked", dropped_in_30_days: 0 }]);
    expect(isNow((await rows("SELECT marked_minute AS m FROM senders"))[0]?.m)).toBe(true);
    expect(await senderSet(first, "none")).toEqual({ done: true, reference: first, mark: "none" });
    expect(await senders()).toEqual([]);
    const by = { sender_key: who, grant_id: "owner-grant" };
    expect(await markChanges()).toEqual([{ ...by, previous: "none", next: "known" }, { ...by, previous: "known", next: "blocked" }, { ...by, previous: "blocked", next: "none" }]);
    expect((await rows("SELECT minute FROM mark_changes")).every((r) => isNow(r.minute))).toBe(true);
  });

  it("given a different Mark, counts since when from the new one", async () => {
    const reference = await seed();
    await senderSet(reference, "known");
    await run("UPDATE senders SET marked_minute = 100");
    await senderSet(reference, "blocked");
    expect(isNow((await rows("SELECT marked_minute AS m FROM senders"))[0]?.m)).toBe(true);
  });

  it("given the Mark they already have, also through another Message, answers done and changes nothing", async () => {
    const who = someone();
    const [first, second] = [await seed({ subject: who }), await seed({ subject: who })];
    await senderSet(second, "none");
    await senderSet(first, "known");
    const before = await everything(TABLES);
    expect(await senderSet(second, "known")).toEqual({ done: true, reference: second, mark: "known" });
    expect(await everything(TABLES)).toBe(before);
    expect(await markChanges()).toHaveLength(1);
  });

  it("given the Message is gone, unblocks through the reference antiphon.senders gives, and records it", async () => {
    const who = someone();
    await senderSet(await seed({ subject: who }), "blocked");
    await run("DELETE FROM messages");
    const [entry] = await senders();
    expect(await senderSet(entry?.reference as string, "none")).toMatchObject({ done: true, mark: "none" });
    expect(await senders()).toEqual([]);
    expect(await markChanges()).toMatchObject([{ next: "blocked" }, { sender_key: who, previous: "blocked", next: "none" }]);
    // Nothing has that reference any more.
    expect(await call("antiphon.sender_set", { reference: entry?.reference, mark: "none" }, OWNER)).toEqual(NOT_FOUND);
  });

  it("given a Message that can't be read, still takes back the Mark set through it, and sets none through another", async () => {
    const marked = await seed();
    await senderSet(marked, "blocked");
    const other = await seed();
    await run("UPDATE messages SET stored = '{}'");
    expect(await senderSet(marked, "none")).toMatchObject({ done: true });
    expect(await senderSet(other, "known")).toEqual({ done: false, refusal: "unreadable" });
    expect(await senders()).toEqual([]);
  });

  it("security: given a Message from the shared chat Subject, refuses every Mark, so no Owner action reaches every chat visitor", async () => {
    const reference = await seed();
    const chat = acceptMessage(SAMPLE_VOCABULARY, JSON.stringify({ category: "question", request: "Hello?", name: "A visitor" }), { chat: `${"c".repeat(42)}A` });
    if (!chat.ok) throw new Error(JSON.stringify(chat.error));
    await run("UPDATE messages SET stored = ?, sender_key = 'chat' WHERE reference = ?", chat.value.stored, reference);
    const before = await everything(TABLES);
    for (const m of ["known", "blocked", "none"]) expect(await senderSet(reference, m)).toEqual({ done: false, refusal: "chat_sender" });
    expect(await everything(TABLES)).toBe(before);
  });
});

describe("a sender's standing (D-93, D-445)", () => {
  const standingOf = async (who: string) => {
    const f = await store().senderFacts(who);
    const s = standing(f.mark, f.handled);
    return s.ok ? s.value : s.error;
  };

  it("given a Message the Owner marks handled, its sender is Recognised, and nobody else is", async () => {
    const [who, other] = [someone(), someone()];
    const reference = await seed({ subject: who });
    await seed({ subject: other });
    expect(await standingOf(who)).toBe("first_time");
    await stateSet(reference, "read");
    expect(await standingOf(who)).toBe("first_time");
    await stateSet(reference, "handled");
    expect([await standingOf(who), await standingOf(other)]).toEqual(["recognised", "first_time"]);
  });

  it("given the handled Message is Spam, by the Owner or by Triage, before or after, its sender isn't Recognised", async () => {
    const [a, b, c] = [someone(), someone(), someone()];
    const before = await seed({ subject: a });
    await triageSet(before, { priority: "spam" });
    await stateSet(before, "handled");
    const after = await seed({ subject: b });
    await stateSet(after, "handled");
    await triageSet(after, { priority: "spam" });
    // Spam by Triage alone, as ANT-0004 will leave the copy.
    await stateSet(await seed({ subject: c }), "handled");
    await run("UPDATE messages SET priority = 0 WHERE sender_key = ?", c);
    expect([await standingOf(a), await standingOf(b), await standingOf(c)]).toEqual(["first_time", "first_time", "first_time"]);
    // One other handled Message that isn't Spam is enough.
    await stateSet(await seed({ subject: a }), "handled");
    expect(await standingOf(a)).toBe("recognised");
  });

  it("given a Mark, that is the standing", async () => {
    const who = someone();
    const reference = await seed({ subject: who, state: "handled" });
    for (const [m, s] of [["known", "known"], ["blocked", "blocked"], ["none", "recognised"]] as const) {
      await senderSet(reference, m);
      expect(await standingOf(who)).toBe(s);
    }
  });
});

describe("the three writes alike", () => {
  const set: [Tool, object, (reference: string) => Promise<unknown>][] = [
    ["antiphon.triage_set", { priority: "high" }, (r) => triageSet(r, { priority: "low" })],
    ["antiphon.state_set", { state: "read" }, (r) => stateSet(r, "handled")],
    ["antiphon.sender_set", { mark: "known" }, (r) => senderSet(r, "blocked")],
  ];

  it.each(set)("%s answers an unknown, a malformed and a deleted reference with the one not_found", async (tool, change) => {
    const reference = await seed();
    await run("DELETE FROM messages");
    for (const r of [reference, "AN-0000000000000", "", "' OR 1=1 --", "x".repeat(5000)]) expect(await call(tool, { reference: r, ...change }, OWNER)).toEqual(NOT_FOUND);
  });

  it.each(set)("%s refuses arguments of any other shape", async (tool, change) => {
    const reference = await seed();
    for (const args of [{}, change, { reference: 1, ...change }, { reference: null, ...change }, { reference, ...change, x: 1 }, { reference, ...change, subject: "x" }]) expect(await call(tool, args, OWNER)).toEqual(INVALID);
    const [key] = Object.keys(change) as [string];
    // antiphon.triage_set's values are the core's to refuse, by path.
    if (tool !== "antiphon.triage_set") for (const v of ["", "zq", 1, null, ["read"]]) expect(await call(tool, { reference, [key]: v }, OWNER)).toEqual(INVALID);
  });

  it.each(set)("security: given another write landing first, %s says changed, and only the first is there", async (tool, change, other) => {
    const reference = await seed();
    let after = "";
    const db = racing(async () => {
      await other(reference);
      after = await everything(TABLES);
    });
    expect(body(await direct(envWith({ db }), tool, { reference, ...change }, OWNER))).toEqual(CHANGED);
    expect(await everything(TABLES)).toBe(after);
    expect(await write(tool, { reference, ...change })).toMatchObject({ done: true });
    expect(await rows("SELECT * FROM write_guard")).toEqual([]);
  });

  it.each(set)("given the Message deleted before the write lands, %s says changed and leaves nothing behind", async (tool, change) => {
    const reference = await seed();
    const db = racing(() => run("DELETE FROM messages"));
    expect(body(await direct(envWith({ db }), tool, { reference, ...change }, OWNER))).toEqual(CHANGED);
    for (const t of ["corrections", "changes", "senders", "mark_changes"]) expect(await rows(`SELECT * FROM ${t}`)).toEqual([]);
  });

  it("given Triage's record landing first, antiphon.triage_set says changed, so the copies never miss it", async () => {
    const reference = await seed();
    const db = racing(() => run("INSERT INTO triage (reference, record) VALUES (?, '{}')", reference));
    expect(body(await direct(envWith({ db }), "antiphon.triage_set", { reference, priority: "low" }, OWNER))).toEqual(CHANGED);
  });

  it.each(set)("given D1 failing, %s answers a fixed error; the log has nothing a sender typed and no SubjectId", async (tool, change) => {
    const who = someone();
    const reference = await seed({ subject: who, message: { name: "zqname", request: "zqrequest" } });
    const real = DB as unknown as D1Database;
    const failing = { prepare: (sql: string) => real.prepare(sql), batch: async () => { throw new Error("zq-marker"); } };
    for (const [db, answer] of [[failing, INTERNAL], [real, { kind: "ok" }]] as const) {
      let r: unknown;
      const lines = await logsOf(async () => {
        r = await direct(envWith({ db }), tool, { reference, ...change }, OWNER);
      });
      expect(r).toMatchObject(answer);
      expect(lines).toHaveLength(1);
      expect(lines.join()).not.toMatch(/zq/);
      for (const text of [lines.join(), JSON.stringify(r)]) expect(text).not.toContain(who);
      expect(JSON.stringify(r)).not.toContain(TEST_OWNER);
    }
  });

  it("deleting a Message deletes its change records, and leaves a Mark's", async () => {
    const reference = await seed();
    await triageSet(reference, { priority: "low" });
    await stateSet(reference, "read");
    await senderSet(reference, "known");
    await run("DELETE FROM messages");
    expect(await rows("SELECT * FROM changes")).toEqual([]);
    expect(await markChanges()).toHaveLength(1);
  });
});

describe("security: a steered agent can't erase the inbox", () => {
  it("given an old Message corrected to Spam, its 30 days count from now, and it can be put back", async () => {
    const old = now() - 11 * MONTH;
    const all = [await seed({ minute: old }), await seed({ minute: old, suggestion: { priority: "high" } }), await seed({ minute: now() })];
    for (const r of all) {
      await triageSet(r, { priority: "spam" });
      expect(isNow((await minutes(r)).spam)).toBe(true);
    }
    expect((await refs({ priority: "spam" })).sort()).toEqual([...all].sort());
    for (const r of all) {
      await triageSet(r, { priority: "normal" });
      expect((await minutes(r)).spam).toBeNull();
    }
  });

  it("another Correction to a Message already Spam doesn't move its date, and Spam again starts anew", async () => {
    const reference = await seed();
    await triageSet(reference, { priority: "spam" });
    await run("UPDATE messages SET spam_minute = ?", RECENT);
    await triageSet(reference, { tags: [TAG] });
    expect((await minutes(reference)).spam).toBe(RECENT);
    await triageSet(reference, { priority: "low" });
    await triageSet(reference, { priority: "spam" });
    expect(isNow((await minutes(reference)).spam)).toBe(true);
  });

  it("listing the inbox never starts the 30 days, and puts a stale start away", async () => {
    const reference = await seed({ correction: { priority: "spam" }, drifted: true });
    await refs();
    expect(await refs({ priority: "spam" })).toEqual([reference]);
    expect((await minutes(reference)).spam).toBeNull();
    // The Owner's next Correction starts them.
    await triageSet(reference, { tags: [TAG] });
    expect(isNow((await minutes(reference)).spam)).toBe(true);
    const other = await seed();
    await run("UPDATE messages SET priority = 0, spam_minute = ? WHERE reference = ?", RECENT, other);
    await refs();
    expect((await minutes(other)).spam).toBeNull();
  });

  it("security: a Correction to Spam starts the 30 days when the records didn't say Spam, though the copy did", async () => {
    const reference = await seed({ suggestion: { priority: "high" } });
    const early = now() - 29 * 1440;
    const other = await seed({ correction: { priority: "spam" } });
    await run("UPDATE messages SET priority = 0, spam_minute = ?", early);
    await triageSet(reference, { priority: "spam" });
    expect((await minutes(other)).spam).toBe(early);
    expect(isNow((await minutes(reference)).spam)).toBe(true);
    // Spam by its records now, so a later Correction keeps this start.
    await run("UPDATE messages SET spam_minute = ? WHERE reference = ?", early, reference);
    await triageSet(reference, { priority: "spam", tags: [TAG] });
    expect((await minutes(reference)).spam).toBe(early);
  });

  it("security: a start left beside a copy that doesn't say Spam never shortens the 30 days", async () => {
    const reference = await seed();
    await run("UPDATE messages SET spam_minute = ? WHERE reference = ?", now() - 11 * MONTH, reference);
    await triageSet(reference, { priority: "spam" });
    expect(isNow((await minutes(reference)).spam)).toBe(true);
  });

  it("taking a Message out of handled keeps when it was handled, handled twice doesn't restart it, and handled again does", async () => {
    const reference = await seed({ minute: now() - 11 * MONTH });
    await stateSet(reference, "handled");
    expect(isNow((await minutes(reference)).handled)).toBe(true);
    await run("UPDATE messages SET handled_minute = ?", RECENT);
    await stateSet(reference, "handled");
    expect((await minutes(reference)).handled).toBe(RECENT);
    for (const state of ["read", "received"]) {
      await stateSet(reference, state);
      expect((await minutes(reference)).handled).toBe(RECENT);
    }
    await stateSet(reference, "handled");
    expect(isNow((await minutes(reference)).handled)).toBe(true);
  });

  it("given an agent that blocked every sender in the inbox, each is listed with its count and can be unblocked", async () => {
    const people = [someone(), someone(), someone()];
    for (const who of people) await seed({ subject: who });
    for (const r of await refs()) await senderSet(r, "blocked");
    const listed = await senders();
    expect(listed).toHaveLength(3);
    expect(listed.every((s) => s.mark === "blocked" && s.dropped_in_30_days === 0)).toBe(true);
    for (const s of listed) await senderSet(s.reference as string, "none");
    expect(await senders()).toEqual([]);
    expect(await markChanges()).toHaveLength(6);
  });
});

it("security: a Mark set by one reference never touches another sender's", async () => {
  const [a, b] = [someone(), someone()];
  await mark(a, await seed({ subject: a }), "blocked");
  const other = await seed({ subject: b });
  await senderSet(other, "known");
  await senderSet(other, "none");
  expect(await senders()).toMatchObject([{ mark: "blocked" }]);
});
