// The purge (ANT-0007, D-99, D-448) on local D1 with a clock of its own:
// what it deletes on which day, that nothing goes a day early, and that what
// is due is shown by no Tool while it is still stored.
import { type RetentionCutoffs, deletionDay } from "@polyphony/antiphon";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countWindows } from "../src/domain/limits.ts";
import type { Env } from "../src/shell/motif.ts";
import { purge } from "../src/shell/purge.ts";
import { AntiphonStore, type D1Database } from "../src/shell/storage.ts";
import { TEST_SEND_LIMITS } from "./fixtures/config.ts";
import { direct, envWith } from "./fixtures/direct.ts";
import { type Seed, everything, mark, seed, someone, store } from "./fixtures/inbox.ts";
import { DB, OWNER, TABLES, body, call, reset } from "./fixtures/world.ts";
import { nowSeconds } from "./helpers.ts";

const DAY = 1440;
const TODAY = Math.floor(nowSeconds() / 86_400);
/** The first minute of the day `days` before today, or its last. */
const ago = (days: number, last = false) => (TODAY - days) * DAY + (last ? DAY - 1 : 0);
/** A moment of the day `days` after today, in seconds. */
const later = (days: number, second = 3600) => (TODAY + days) * 86_400 + second;

const run = (sql: string, ...v: unknown[]) => DB.prepare(sql).bind(...v).run();
const rows = async <T = Record<string, unknown>>(sql: string, ...v: unknown[]) => (await DB.prepare(sql).bind(...v).all<T>()).results;
const left = async () => (await rows<{ reference: string }>("SELECT reference FROM messages")).map((r) => r.reference).sort();
const STEPS = ["spam", "handled", "unhandled", "blocked_send", "mark_change", "count"];

/** Every log line `job` wrote, in order. A failure has to be at error level, which the Worker errors alert reads, and nothing else may be. */
async function linesOf(job: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  const failures: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((l: string) => void lines.push(l));
  const error = vi.spyOn(console, "error").mockImplementation((l: string) => void (lines.push(l), failures.push(l)));
  try {
    await job();
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  expect(failures).toEqual(lines.filter((l) => (JSON.parse(l) as { outcome: string }).outcome === "retention_failed"));
  return lines;
}

/** Runs the purge; each line's outcome, step and count. */
async function ran(now = later(0), e: Env = envWith()): Promise<[string, string, number][]> {
  const lines = await linesOf(() => purge(e, now));
  return lines.map((l) => JSON.parse(l) as { outcome: string; reason: string; count: number }).map((l) => [l.outcome, l.reason, l.count]);
}
const counts = async (now?: number, e?: Env) => Object.fromEntries((await ran(now, e)).map(([, step, n]) => [step, n]));
const NOTHING = Object.fromEntries(STEPS.map((s) => [s, 0]));

type Dates = { arrived: number; handled?: number; spam?: number; state?: "read" | "handled" };
/** A Message with these minutes, Spam by the Owner's Correction when `spam` is given. */
async function dated({ arrived, handled, spam, state }: Dates, s: Seed = {}): Promise<string> {
  const reference = await seed({ ...s, minute: arrived, ...(spam === undefined ? {} : { correction: { priority: "spam" } }) });
  await run("UPDATE messages SET handled_minute = ?, spam_minute = ?, state = ? WHERE reference = ?", handled ?? null, spam ?? null, state ?? (handled === undefined ? "received" : "handled"), reference);
  return reference;
}

/** An env whose D1 fails on every statement that `bad` matches. */
function breaking(bad: RegExp): Env {
  const db = DB as unknown as { prepare(sql: string): unknown; batch(s: unknown[]): unknown };
  return envWith({
    db: {
      prepare(sql: string) {
        if (bad.test(sql)) throw new Error(`secret ${sql}`);
        return db.prepare(sql);
      },
      batch: (s: unknown[]) => db.batch(s),
    },
  });
}

beforeEach(() => reset());
afterEach(() => vi.useRealTimers());

describe("given Messages past the schedule, when the purge runs", () => {
  // Each is due on its day and not on the day before, at the last second.
  it.each<[string, Dates, number, string]>([
    ["Spam, 30 days after it became Spam", { arrived: ago(200), spam: ago(0, true) }, 31, "spam"],
    ["Spam found on arrival", { arrived: ago(0), spam: ago(0) }, 31, "spam"],
    ["Spam that is handled", { arrived: ago(40), handled: ago(3), spam: ago(0) }, 31, "spam"],
    ["handled, 180 days after that", { arrived: ago(300), handled: ago(0, true) }, 181, "handled"],
    ["Spam found late, on the date it would have gone anyway", { arrived: ago(350), spam: ago(0) }, 16, "unhandled"],
    ["Spam found late on a handled one, on its date", { arrived: ago(200), handled: ago(170), spam: ago(0) }, 11, "handled"],
    ["Spam whose start was never recorded, on its ordinary date", { arrived: ago(0, true) }, 366, "unhandled"],
    ["not handled, a year after it arrived", { arrived: ago(0, true) }, 366, "unhandled"],
    ["handled, then taken back, the later of the two", { arrived: ago(360), handled: ago(0), state: "read" }, 181, "unhandled"],
    ["handled early, then taken back, a year after it arrived", { arrived: ago(100), handled: ago(90), state: "read" }, 266, "unhandled"],
    ["handled with no minute, as one not handled", { arrived: ago(0), state: "handled" }, 366, "unhandled"],
  ])("%s", async (what, dates, days, step) => {
    const reference = await dated(dates);
    if (what.includes("never recorded")) await run("UPDATE messages SET priority = 0");
    const before = await everything(TABLES.filter((t) => t !== "counts"));
    expect(Object.values(await counts(later(days - 1, 86_399))).slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
    expect(await everything(TABLES.filter((t) => t !== "counts"))).toBe(before);
    expect(await counts(later(days, 0))).toEqual({ ...NOTHING, [step]: 1 });
    expect(await left()).not.toContain(reference);
  });

  it("its Triage record, Correction, Tags, change records and Notification go with it, and nobody else's", async () => {
    const make = async (arrived: number) => {
      const r = await dated({ arrived }, { suggestion: { priority: "high", tags: [] }, correction: { category: "question" } });
      await run("INSERT INTO message_tags (reference, tag) VALUES (?, 't')", r);
      await run("INSERT INTO notifications (reference, plan) VALUES (?, '{}')", r);
      await run("INSERT INTO changes (reference, tool, field, previous, next, minute, grant_id) VALUES (?, 't', 'state', 'a', 'b', 1, 'g')", r);
      return r;
    };
    const [old, young] = [await make(ago(366)), await make(ago(365))];
    expect((await counts()).unhandled).toBe(1);
    for (const t of ["messages", "triage", "corrections", "message_tags", "notifications", "changes"]) {
      expect((await rows<{ reference: string }>(`SELECT reference FROM ${t}`)).map((r) => r.reference), t).toEqual([young]);
    }
    expect(old).not.toBe(young);
  });

  it("one whose text or records can't be read goes on its date like any other", async () => {
    const damaged = [await dated({ arrived: ago(31), spam: ago(31) }), await dated({ arrived: ago(366) }), await dated({ arrived: ago(300), handled: ago(181) })];
    const kept = await dated({ arrived: ago(30), spam: ago(30) });
    await run("UPDATE messages SET stored = 'not a record'");
    await run("UPDATE corrections SET record = '{'");
    expect(await counts()).toMatchObject({ spam: 1, unhandled: 1, handled: 1 });
    expect(await left()).toEqual([kept]);
    expect(damaged).toHaveLength(3);
  });

  it("clears 1,200 rows in one run, and only those", async () => {
    const [due, kept] = [await dated({ arrived: ago(31), spam: ago(31) }), await dated({ arrived: ago(3) })];
    const copy = (from: string, to: string, n: number) =>
      run(
        `WITH RECURSIVE i(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM i WHERE n < ${n}) INSERT INTO messages (reference, sender_key, stored, hash, duplicate_key, category, form_revision, arrived_minute, priority, spam_minute, handled_minute, state) ` +
          `SELECT ? || i.n, sender_key, 'x', hash, duplicate_key, category, form_revision, arrived_minute, priority, spam_minute, ${to === "handled" ? ago(181) : "handled_minute"}, ${to === "handled" ? "'handled'" : "state"} FROM messages, i WHERE reference = ?`,
        to,
        from,
      );
    await copy(due, "spam", 1199);
    await copy(kept, "handled", 1200);
    expect(await counts()).toMatchObject({ spam: 1200, handled: 1200, unhandled: 0 });
    expect(await left()).toEqual([kept]);
  });

  it("takes at most 5,000 rows a step in one run, and the next run takes the rest", async () => {
    await run("WITH RECURSIVE i(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM i WHERE n < 5001) INSERT INTO blocked_sends (reference, sender_key, duplicate_key, arrived_minute) SELECT 'AN-' || n, 'k', NULL, ? FROM i", ago(31));
    expect((await counts()).blocked_send).toBe(5000);
    expect((await counts()).blocked_send).toBe(1);
  });

  it("a Blocked sender's rows go after 30 days, and their hash once no repeat is looked for", async () => {
    const who = someone();
    const put = (r: string, minute: number) => run("INSERT INTO blocked_sends (reference, sender_key, duplicate_key, arrived_minute) VALUES (?, ?, 'k', ?)", r, who, minute);
    const now = later(0);
    const window = Math.floor(now / 60) - TEST_SEND_LIMITS.duplicate_window_minutes;
    await put("AN-due", ago(31, true));
    await put("AN-last", ago(30));
    await put("AN-out", window - 1);
    await put("AN-in", window);
    expect((await counts(now)).blocked_send).toBe(1);
    expect(await rows("SELECT reference, duplicate_key AS k FROM blocked_sends ORDER BY arrived_minute")).toEqual([
      { reference: "AN-last", k: null },
      { reference: "AN-out", k: null },
      { reference: "AN-in", k: "k" },
    ]);
  });

  it("with no send limits a Blocked sender's rows still go after 30 days", async () => {
    await run("INSERT INTO blocked_sends (reference, sender_key, duplicate_key, arrived_minute) VALUES ('a', 's', 'k', ?), ('b', 's', 'k', ?)", ago(31), ago(30));
    expect((await counts(later(0), envWith({ limits: undefined }))).blocked_send).toBe(1);
    expect(await rows("SELECT reference, duplicate_key AS k FROM blocked_sends")).toEqual([{ reference: "b", k: "k" }]);
  });

  it("records of changed Marks go a year after the change; Marks and the Vocabulary stay", async () => {
    const who = someone();
    await mark(who, await dated({ arrived: ago(400) }, { subject: who }), "blocked", ago(2000));
    for (const m of [ago(366, true), ago(365)]) await run("INSERT INTO mark_changes (sender_key, previous, next, minute, grant_id) VALUES (?, 'none', 'known', ?, 'g')", who, m);
    const vocabulary = await everything(["vocabulary_versions", "vocabulary_forms", "senders"]);
    expect(await counts()).toMatchObject({ mark_change: 1, unhandled: 1 });
    expect(await rows("SELECT minute FROM mark_changes")).toEqual([{ minute: ago(365) }]);
    expect(await everything(["vocabulary_versions", "vocabulary_forms", "senders"])).toBe(vocabulary);
  });

  it("send counts whose day has ended go, and today's stay (FU-768)", async () => {
    const who = someone();
    const put = async (now: number) => {
      for (const w of countWindows(who, now)) await run("INSERT INTO counts (key, window_start, n) VALUES (?, ?, 1) ON CONFLICT DO NOTHING", w.key, w.start);
    };
    await put(later(0, -1));
    await put(later(0, 0));
    expect((await counts(later(0, 7200))).count).toBe(3);
    expect((await rows<{ s: number }>("SELECT window_start AS s FROM counts")).map((r) => r.s)).toEqual([later(0, 0), later(0, 0), later(0, 0)]);
  });
});

describe("given nothing is due, or nothing is stored", () => {
  it("then every step logs 0 and changes nothing", async () => {
    expect(await ran()).toEqual(STEPS.map((s) => ["retention_ran", s, 0]));
    await dated({ arrived: ago(1), spam: ago(1) });
    await dated({ arrived: ago(1), handled: ago(1) });
    const before = await everything(TABLES);
    expect(await ran()).toEqual(STEPS.map((s) => ["retention_ran", s, 0]));
    expect(await everything(TABLES)).toBe(before);
  });

  it("then a clock at the start of time, or one the core refuses, deletes nothing", async () => {
    await dated({ arrived: 0, spam: 0 });
    await dated({ arrived: 5, handled: 5 });
    const before = await everything(TABLES);
    expect(await ran(0)).toEqual(STEPS.map((s) => ["retention_ran", s, 0]));
    for (const bad of [Number.NaN, -86_400, 1e300]) expect((await ran(bad)).map(([o, r]) => [o, r])).toEqual([["retention_failed", "cutoffs"]]);
    expect(await everything(TABLES)).toBe(before);
  });
});

describe("security: the purge deletes nothing early", () => {
  it("given Messages of any age corrected to Spam, handled or taken back, that night none goes that wasn't due before", async () => {
    const set = async (tool: string, args: object) => body(await call(tool, args, OWNER));
    for (const change of [{ priority: "spam" }, { state: "handled" }, { state: "received" }]) {
      await reset();
      for (const arrived of [ago(365), ago(200), ago(31), ago(0)]) {
        await dated({ arrived });
        await dated({ arrived, handled: Math.max(arrived, ago(180)) });
      }
      const all = await left();
      for (const reference of all) expect(await set("priority" in change ? "antiphon.triage_set" : "antiphon.state_set", { reference, ...change })).toMatchObject({ done: true });
      expect(await counts(), JSON.stringify(change)).toMatchObject({ spam: 0, handled: 0, unhandled: 0 });
      expect(await left()).toEqual(all);
    }
  });

  it("a copy that wrongly says Spam is put right, not deleted, and the log says so", async () => {
    const wrong = await dated({ arrived: ago(100) }, { suggestion: { priority: "high" } });
    const right = await dated({ arrived: ago(100), spam: ago(31) });
    await run("UPDATE messages SET priority = 0, spam_minute = ? WHERE reference = ?", ago(31), wrong);
    expect((await ran())[0]).toEqual(["retention_ran", "spam:inbox_drift", 1]);
    expect(await rows("SELECT reference, priority, spam_minute FROM messages")).toEqual([{ reference: wrong, priority: 3, spam_minute: null }]);
    expect(right).not.toBe(wrong);
  });

  it("a copy that wrongly says Spam and can't be put right fails the step, and the Message is kept", async () => {
    const wrong = await dated({ arrived: ago(100) });
    await run("UPDATE messages SET priority = 0, spam_minute = ? WHERE reference = ?", ago(40), wrong);
    expect((await ran(later(0), breaking(/UPDATE messages SET priority/)))[0]).toEqual(["retention_failed", "spam", 0]);
    expect(await left()).toEqual([wrong]);
  });

  it("a fault inside antiphon-core while a row's records are read fails the step, and the Message is kept", async () => {
    const wrong = await dated({ arrived: ago(100) }, { suggestion: { priority: "high" } });
    await run("UPDATE messages SET priority = 0, spam_minute = ? WHERE reference = ?", ago(40), wrong);
    vi.resetModules();
    vi.doMock("@polyphony/antiphon", async (original) => ({ ...(await original<object>()), inEffect: () => ({ ok: false, error: { type: "Internal" } }) }));
    try {
      const faulty = await import("../src/shell/purge.ts");
      const [line] = await linesOf(() => faulty.purge(envWith(), later(0)));
      expect(JSON.parse(line ?? "")).toMatchObject({ outcome: "retention_failed", reason: "spam", count: 0 });
    } finally {
      vi.doUnmock("@polyphony/antiphon");
      vi.resetModules();
    }
    expect(await left()).toEqual([wrong]);
  });

  it("one the Owner takes out of Spam while the purge runs is kept", async () => {
    const reference = await dated({ arrived: ago(100), spam: ago(31) });
    const db = DB as unknown as { prepare(sql: string): unknown; batch(s: unknown[]): unknown };
    let raced = false;
    // The Correction lands after the rows are read and checked, and before the delete.
    const e = envWith({
      db: {
        batch: (s: unknown[]) => db.batch(s),
        prepare(sql: string) {
          const statement = db.prepare(sql) as { bind(...v: unknown[]): { all(): Promise<unknown> } };
          if (!sql.startsWith("DELETE FROM messages AS m")) return statement;
          return {
            bind: (...v: unknown[]) => ({
              all: async () => {
                raced = true;
                await run("UPDATE messages SET priority = 2, spam_minute = NULL");
                return statement.bind(...v).all();
              },
            }),
          };
        },
      },
    });
    expect((await counts(later(0), e)).spam).toBe(0);
    expect(raced).toBe(true);
    expect(await left()).toEqual([reference]);
  });

  it("a step deletes nothing past the last row it checked", async () => {
    const refs = [await dated({ arrived: ago(100), spam: ago(31) }), await dated({ arrived: ago(100), spam: ago(31) })];
    const cutoffs = { spam: ago(30), handled: 0, unhandled: 0 };
    const [first] = await store().dueSpam(cutoffs, 1);
    expect(await store().deleteSpam(cutoffs, first?.row as number)).toBe(1);
    expect(await left()).toEqual([refs[1]]);
  });

  it.each(STEPS)("given it fails at %s, the other steps still run; run again it finishes, and deletes only what was due", async (failing) => {
    const FAILS: Record<string, RegExp> = {
      spam: /^DELETE FROM messages AS m/,
      handled: /^DELETE FROM messages WHERE.*m\.state = /,
      unhandled: /^DELETE FROM messages WHERE.*m\.state <> /,
      blocked_send: /^DELETE FROM blocked_sends/,
      mark_change: /^DELETE FROM mark_changes/,
      count: /^DELETE FROM counts/,
    };
    const due = async (days: number) => {
      const refs = [await dated({ arrived: ago(100), spam: ago(30 + days - 366) }), await dated({ arrived: ago(300), handled: ago(180 + days - 366) }), await dated({ arrived: ago(days - 1) })];
      await run("INSERT INTO blocked_sends (reference, sender_key, arrived_minute) VALUES (?, 's', ?)", `B${days}`, ago(30 + days - 366));
      await run("INSERT INTO mark_changes (sender_key, previous, next, minute, grant_id) VALUES ('s', 'none', 'known', ?, 'g')", ago(days - 1));
      await run("INSERT INTO counts (key, window_start, n) VALUES (?, ?, 1)", `c${days}`, later(366 - days));
      return refs;
    };
    await run("DELETE FROM counts");
    await due(367);
    const kept = await due(366);
    await run("DELETE FROM counts WHERE key NOT LIKE 'c%'");
    const first = await ran(later(0), breaking(FAILS[failing] as RegExp));
    expect(first).toEqual(STEPS.map((s) => (s === failing ? ["retention_failed", s, 0] : ["retention_ran", s, 1])));
    expect(await ran()).toEqual(STEPS.map((s) => ["retention_ran", s, s === failing ? 1 : 0]));
    expect(await left()).toEqual([...kept].sort());
    for (const t of ["blocked_sends", "mark_changes", "counts"]) expect(await rows(`SELECT 1 FROM ${t}`), t).toHaveLength(1);
  });

  it("the log holds a step and a count, never a reference, a SubjectId, a text or an error's words", async () => {
    const who = someone();
    const reference = await dated({ arrived: ago(400) }, { subject: who, message: { name: "Zebedee" } });
    const lines = (await linesOf(async () => {
      await purge(breaking(/^DELETE FROM counts/), later(0));
      await purge(envWith(), later(0));
    })).join("\n");
    for (const x of [reference, who, "Zebedee", "secret", "DELETE"]) expect(lines).not.toContain(x);
  });

  it("runs where Tools aren't served", async () => {
    await dated({ arrived: ago(400) });
    expect((await counts(later(0), { ...envWith(), POLYPHONY_ENVIRONMENT: "production" })).unhandled).toBe(1);
  });
});

/** Whether AntiphonStore.message shows each of `references`: its own statements, sent 250 to a batch. */
async function shownOf(references: string[], cutoffs: RetentionCutoffs): Promise<boolean[]> {
  type Statement = ReturnType<ReturnType<typeof DB.prepare>["bind"]>;
  const db = DB as unknown as { batch(s: Statement[]): Promise<{ results: unknown[] }[]> };
  const asked: Statement[] = [];
  const collecting = { prepare: (sql: string) => ({ bind: (...v: unknown[]) => ({ first: async () => void asked.push(DB.prepare(sql).bind(...v)) }) }) };
  const reader = new AntiphonStore(collecting as unknown as D1Database);
  for (const r of references) await reader.message(r, cutoffs);
  const shown: boolean[] = [];
  for (let i = 0; i < asked.length; i += 250) shown.push(...(await db.batch(asked.slice(i, i + 250))).map((r) => r.results.length === 1));
  expect(shown).toHaveLength(references.length);
  return shown;
}

describe("one schedule: SQL agrees with antiphon-core's deletion_day", () => {
  it("for every mix of dates, a Message is shown until its day and gone from it", async () => {
    const seeded = await seed();
    const days = [0, 1, 29, 30, 31, 32, 179, 180, 181, 182, 364, 365, 366, 367];
    const cutoffs = { spam: ago(30), handled: ago(180), unhandled: ago(365) };
    const at = (d: number | null, last: boolean) => (d === null ? null : ago(d, last));
    const mixes = days.flatMap((arrived) => {
      const since = [null, ...days.filter((d) => d <= arrived)];
      return since.flatMap((handled) => since.flatMap((spam) => ["received", "handled"].map((state) => ({ arrived, handled, spam, state }))));
    });
    // Each mix is a row of its own, stored in one statement and read in batches: a D1 call for each took most of the time limit in CI (FU-996).
    const name = (i: number) => `mix-${i}`;
    const values = mixes.map((m, i) => [name(i), ago(m.arrived), at(m.handled, true), at(m.spam, false), m.spam === null ? 2 : 0, m.state]);
    await run(
      "INSERT INTO messages (reference, sender_key, stored, hash, duplicate_key, category, form_revision, arrived_minute, handled_minute, spam_minute, priority, state) " +
        "SELECT v.value ->> 0, m.sender_key, m.stored, m.hash, m.duplicate_key, m.category, m.form_revision, v.value ->> 1, v.value ->> 2, v.value ->> 3, v.value ->> 4, v.value ->> 5 FROM json_each(?) v, messages m WHERE m.reference = ?",
      JSON.stringify(values),
      seeded,
    );
    expect(await rows("SELECT COUNT(*) AS n FROM messages WHERE reference LIKE 'mix-%'")).toEqual([{ n: mixes.length }]);
    const shown = await shownOf(mixes.map((_, i) => name(i)), cutoffs);
    const wrong = mixes.flatMap((m, i) => {
      const day = deletionDay(ago(m.arrived), at(m.handled, true), m.state === "handled", at(m.spam, false));
      return day.ok && shown[i] === day.value > TODAY ? [] : [{ ...m, shown: shown[i], day }];
    });
    expect(wrong.slice(0, 3)).toEqual([]);
  });
});

describe("given a Message past its date that is still stored", () => {
  it("then no Tool shows it and no write brings it back, and one a day younger is there", async () => {
    const DUE: Dates[] = [{ arrived: ago(366) }, { arrived: ago(200), handled: ago(181) }, { arrived: ago(100), spam: ago(31) }];
    const YOUNG: Dates[] = [{ arrived: ago(365) }, { arrived: ago(200), handled: ago(180) }, { arrived: ago(100), spam: ago(30) }];
    for (const [i, dates] of [...DUE, ...YOUNG].entries()) {
      const there = i >= DUE.length;
      await reset();
      const who = someone();
      const reference = await dated(dates, { subject: who, message: { name: "Zebedee" } });
      const listed = JSON.stringify([
        body(await call("antiphon.inbox", { state: dates.handled === undefined ? "received" : "handled" }, OWNER)),
        body(await call("antiphon.inbox", { priority: dates.spam === undefined ? "normal" : "spam", state: dates.handled === undefined ? "received" : "handled" }, OWNER)),
      ]);
      expect(listed.includes(reference), JSON.stringify(dates)).toBe(there);
      const before = await everything(TABLES);
      for (const [tool, args] of [["antiphon.message", {}], ["antiphon.triage_set", { priority: "high" }], ["antiphon.state_set", { state: "read" }], ["antiphon.sender_set", { mark: "known" }]] as const) {
        const r = await call(tool, { reference, ...args }, OWNER);
        if (there) expect(r.kind, tool).toBe("ok");
        else expect(r, tool).toMatchObject({ kind: "err", code: "not_found" });
      }
      if (!there) expect(await everything(TABLES)).toBe(before);
    }
  });

  it("then antiphon.senders lists the Mark without the name it gave, and the Mark can still be taken back by its reference", async () => {
    const who = someone();
    const reference = await dated({ arrived: ago(366) }, { subject: who, message: { name: "Zebedee" } });
    await mark(who, reference, "blocked");
    const { senders } = body<{ senders: object[] }>(await call("antiphon.senders", {}, OWNER));
    expect(senders).toHaveLength(1);
    expect(JSON.stringify(senders)).not.toContain("Zebedee");
    expect(body(await call("antiphon.sender_set", { reference, mark: "none" }, OWNER))).toMatchObject({ done: true });
    expect(await rows("SELECT * FROM senders")).toEqual([]);
  });
});

describe("given a Blocked sender's rows past their date that are still stored", () => {
  it("then their own list leaves them out, as it does anyone's Messages of that age (D-444, D-447)", async () => {
    const who = someone();
    const place = "INSERT INTO blocked_sends (reference, sender_key, duplicate_key, arrived_minute) VALUES (?, ?, NULL, ?)";
    await run(place, "AN-0000000000001", who, ago(31, true));
    await run(place, "AN-0000000000002", who, ago(30));
    const mine = body<{ messages: { reference: string }[] }>(await direct(envWith(), "antiphon.my_messages", {}, { subject: who }));
    expect(mine.messages.map((m) => m.reference)).toEqual(["AN-0000000000002"]);
  });
});

describe("the date a Spam Message goes is shown", () => {
  it("in the inbox and on the Message, and on no other", async () => {
    const date = (days: number) => new Date((TODAY + days) * 86_400_000).toISOString().slice(0, 10);
    const spam = await dated({ arrived: ago(100), spam: ago(10) });
    const late = await dated({ arrived: ago(360), spam: ago(0) });
    const normal = await dated({ arrived: ago(100), handled: ago(1), state: "read" });
    const listed = body<{ messages: { reference: string; deleted_on?: string }[] }>(await call("antiphon.inbox", {}, OWNER)).messages;
    expect(Object.fromEntries(listed.map((m) => [m.reference, m.deleted_on]))).toEqual({ [spam]: date(21), [late]: date(6), [normal]: undefined });
    for (const m of listed) expect(body<{ deleted_on?: string }>(await call("antiphon.message", { reference: m.reference }, OWNER)).deleted_on).toBe(m.deleted_on);
    expect(listed.every((m) => m.deleted_on !== undefined || !("deleted_on" in m))).toBe(true);
  });

  it("and it is the day the purge deletes it", async () => {
    const reference = await seed();
    await call("antiphon.triage_set", { reference, priority: "spam" }, OWNER);
    const { deleted_on } = body<{ deleted_on: string }>(await call("antiphon.message", { reference }, OWNER));
    const day = Date.parse(deleted_on) / 1000;
    expect((await counts(day - 1)).spam).toBe(0);
    expect((await counts(day)).spam).toBe(1);
  });
});

describe("security: a sender can't tell what was judged Spam (D-447)", () => {
  it("on every day from 0 to 366, with the purge run each night, their list and a repeated text answer alike", async () => {
    const [spammer, other, blocked] = [someone(), someone(), someone()];
    const limits = JSON.stringify({ burst_per_minute: 1000, per_hour: 1000, per_day: 1000, global_per_day: 1_000_000, duplicate_window_minutes: 30 * DAY });
    const e = envWith({ limits });
    const text = (who: string) => ({ category: "speaking", request: `A talk from ${who}.`, name: "Sam", event: "Example Conf", date: "2027-03-14", format: "online" });
    const start = later(0, 43_200) * 1000;
    vi.useFakeTimers({ now: start, toFake: ["Date"] });
    const first: Record<string, string> = {};
    const send = async (who: string) => body<{ reference: string }>(await direct(e, "antiphon.send", text(who), { subject: who })).reference;
    for (const who of [spammer, other]) first[who] = await send(who);
    await mark(blocked, "AN-MARK", "blocked");
    first[blocked] = await send(blocked);
    await direct(e, "antiphon.triage_set", { reference: first[spammer], priority: "spam" }, OWNER);
    const list = async (who: string) => body<{ messages: unknown[] }>(await direct(e, "antiphon.my_messages", {}, { subject: who })).messages.length;
    // Every day near a boundary, and every tenth between.
    for (let day = 0; day <= 366; day++) {
      if (day > 35 && day % 10 !== 0 && ![180, 181, 182, 365, 366].includes(day)) continue;
      vi.setSystemTime(start + day * 86_400_000);
      await purge(e, Math.floor(Date.now() / 1000));
      const seen = await Promise.all([spammer, other, blocked].map(list));
      expect(seen, `day ${day}`).toEqual(Array(3).fill(day <= 30 ? 1 : 0));
      if (day !== 29 && day !== 30) continue;
      // A repeat inside the window gives each the reference they already have.
      for (const who of [spammer, other, blocked]) expect(await send(who), `day ${day}`).toBe(first[who]);
    }
    // After it, each text is a new Message again.
    for (const who of [spammer, other, blocked]) expect(await send(who)).not.toBe(first[who]);
  });
});
