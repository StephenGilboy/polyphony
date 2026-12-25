// ANT-0006 PR 5: a Blocked sender (D-444, FU-787). Nothing they write is
// kept, the shared daily count doesn't move, and every answer is the one an
// unblocked sender gets. Through the Worker's pipeline over local D1; limit
// numbers are test config only.
import { beforeEach, describe, expect, it } from "vitest";
import { countWindows } from "../src/domain/limits.ts";
import type { D1Database } from "../src/shell/storage.ts";
import { holdClock } from "./fixtures/clock.ts";
import { TEST_SEND_LIMITS } from "./fixtures/config.ts";
import { FakeBurst, FakeQueue, direct, envWith } from "./fixtures/direct.ts";
import { RECENT, everything, mark, someone } from "./fixtures/inbox.ts";
import { DB, OWNER, TABLES, type ToolResult, body, call, reset } from "./fixtures/world.ts";
import { logsOf, nowSeconds } from "./helpers.ts";

holdClock();
beforeEach(() => reset());

type Ack = { reference: string };
type Mine = { messages: { reference: string; sent: string; state: string }[] };

const message = (n: number, over: Record<string, string> = {}) => ({ category: "speaking", request: `A talk, take ${n}.`, name: "Sam Example", event: "Example Conf", date: "2027-03-14", format: "online", ...over });
const run = (sql: string, ...v: unknown[]) => DB.prepare(sql).bind(...v).run();
const rows = async (sql: string, ...v: unknown[]) => (await DB.prepare(sql).bind(...v).all<Record<string, unknown>>()).results;
const send = (who: string, m: unknown, e = envWith()) => direct(e, "antiphon.send", m, { subject: who });
const sent = async (who: string, m: unknown, e = envWith()) => body<Ack>(await send(who, m, e)).reference;
const mine = async (who: string) => body<Mine>(await direct(envWith(), "antiphon.my_messages", {}, { subject: who })).messages;
const block = (who: string) => mark(who, `AN-${who}`, "blocked");
const counts = async (who: string) => {
  const all = await rows("SELECT key, n FROM counts");
  return countWindows(who, nowSeconds()).map((w) => all.find((r) => r.key === w.key)?.n ?? 0);
};
const setCount = async (who: string, at: 0 | 1 | 2, n: number) => {
  const w = countWindows(who, nowSeconds())[at];
  await run("INSERT INTO counts (key, window_start, n) VALUES (?, ?, ?)", w.key, w.start, n);
};

describe("security: a Blocked sender gets the answers anyone gets", () => {
  /** What `script` answers, each reference replaced by the order it was first seen in. */
  async function answers(blocked: boolean, script: (who: string, e: ReturnType<typeof envWith>) => Promise<ToolResult[]>): Promise<string> {
    await reset();
    const who = someone();
    if (blocked) await block(who);
    const seen: string[] = [];
    const text = JSON.stringify(await script(who, envWith({ burst: new FakeBurst(TEST_SEND_LIMITS.burst_per_minute) })));
    return text.replace(/AN-[0-9A-Z]{13}/g, (r) => {
      if (!seen.includes(r)) seen.push(r);
      return `#${seen.indexOf(r)}`;
    }).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>");
  }
  const list = (who: string, e: ReturnType<typeof envWith>) => direct(e, "antiphon.my_messages", {}, { subject: who });

  const scripts: [string, (who: string, e: ReturnType<typeof envWith>) => Promise<ToolResult[]>, RegExp][] = [
    ["a new text, the same again, another, and their own list", async (who, e) => [await send(who, message(1), e), await send(who, message(1), e), await send(who, message(2), e), await list(who, e)], /#0.*#0.*#1.*#1.*#0/],
    ["a refused Message", async (who, e) => [await send(who, message(1, { format: "pigeon" }), e), await list(who, e)], /Format is not one of the options/],
    ["sends past the hourly limit", async (who, e) => {
      const all: ToolResult[] = [];
      for (let i = 0; i <= TEST_SEND_LIMITS.per_hour; i++) all.push(await send(who, message(i), e));
      return [...all, await list(who, e)];
    }, /can't take your Message right now/],
    ["a send at the daily limit", async (who, e) => {
      await setCount(who, 1, TEST_SEND_LIMITS.per_day);
      return [await send(who, message(1), e)];
    }, /can't take your Message right now/],
    ["a send that the burst limit stops", async (who) => {
      const e = envWith({ burst: new FakeBurst(1) });
      return [await send(who, message(1), e), await send(who, message(2), e)];
    }, /can't take your Message right now/],
    ["a repeat after the duplicate window", async (who, e) => {
      const first = await send(who, message(1), e);
      for (const t of ["messages", "blocked_sends"]) await run(`UPDATE ${t} SET arrived_minute = arrived_minute - ?`, TEST_SEND_LIMITS.duplicate_window_minutes + 1);
      return [first, await send(who, message(1), e), await list(who, e)];
    }, /#0.*#1.*#1.*#0/],
    ["an empty list", async (who, e) => [await list(who, e)], /messages/],
  ];

  it.each(scripts)("for %s", async (_what, script, expected) => {
    const anyone = await answers(false, script);
    expect(anyone).toMatch(expected);
    expect(await answers(true, script)).toBe(anyone);
  });

  it.each([[-2, "ok"], [-1, "ok"], [0, "err"], [1, "err"]] as const)("with the shared daily count %i from its cap, both get %s", async (from, kind) => {
    for (const blocked of [false, true]) {
      await reset();
      const who = someone();
      if (blocked) await block(who);
      const n = TEST_SEND_LIMITS.global_per_day + from;
      await setCount(who, 2, n);
      expect((await send(who, message(1))).kind).toBe(kind);
      expect((await counts(who))[2]).toBe(n + (blocked || kind === "err" ? 0 : 1));
    }
  });

  it("runs the same statements for both, so only which insert lands differs", async () => {
    const real = DB as unknown as D1Database;
    const ran: string[][] = [];
    for (const blocked of [false, true]) {
      const who = someone();
      if (blocked) await block(who);
      const all: string[] = [];
      const db: D1Database = { prepare: (sql) => (all.push(sql), real.prepare(sql)), batch: (s) => real.batch(s) };
      await direct(envWith({ db }), "antiphon.send", message(1), { subject: who }, []);
      ran.push(all.filter((sql) => !sql.includes("queued_at")));
    }
    expect(ran[1]).toEqual(ran[0]);
  });
});

describe("security: nothing a Blocked sender writes is kept", () => {
  it("no column of any table holds it, their own counts rise, the shared one doesn't, and nothing is queued", async () => {
    const who = someone();
    await block(who);
    const queue = new FakeQueue();
    const typed = { request: "zqrequest", name: "zqname", organisation: "zqorg", role: "zqrole", reply_to: "zqreply@example.org", event: "zqevent" };
    const reference = await sent(who, message(1, typed), envWith({ queue }));
    expect(await everything(TABLES)).not.toMatch(/zq/);
    expect(await rows("SELECT * FROM messages")).toEqual([]);
    const [row, ...more] = await rows("SELECT * FROM blocked_sends");
    expect(more).toEqual([]);
    expect(row).toMatchObject({ reference, sender_key: who });
    expect(Object.keys(row as object).sort()).toEqual(["arrived_minute", "duplicate_key", "reference", "sender_key"]);
    expect(await counts(who)).toEqual([1, 1, 0]);
    expect(queue.sent).toEqual([]);
  });

  it("given a send refused at a limit, keeps no row and no count of it", async () => {
    const who = someone();
    await block(who);
    await setCount(who, 0, TEST_SEND_LIMITS.per_hour);
    const before = await everything(TABLES);
    expect((await send(who, message(1))).kind).toBe("err");
    expect(await everything(TABLES)).toBe(before);
  });

  it("given a block set after the send was read and before it is stored, still keeps nothing", async () => {
    const who = someone();
    const real = DB as unknown as D1Database;
    const db: D1Database = { prepare: (sql) => real.prepare(sql), batch: async (s) => (await block(who), real.batch(s)) };
    const queue = new FakeQueue();
    expect((await send(who, message(1), envWith({ db, queue }))).kind).toBe("ok");
    expect(await rows("SELECT * FROM messages")).toEqual([]);
    expect(queue.sent).toEqual([]);
  });

  it("a Known sender's Message, and an unmarked one's, are stored and counted as before", async () => {
    const [known, plain] = [someone(), someone()];
    await mark(known, "AN-known", "known");
    await block(someone());
    for (const who of [known, plain]) await sent(who, message(1));
    expect((await rows("SELECT sender_key FROM messages")).map((r) => r.sender_key).sort()).toEqual([known, plain].sort());
    expect(await rows("SELECT * FROM blocked_sends")).toEqual([]);
    expect((await counts(plain))[2]).toBe(2);
  });
});

describe("a block set or taken back while they write", () => {
  it("given a text stored before the block, a repeat gets its reference back and its count doesn't change", async () => {
    const who = someone();
    const first = await sent(who, message(1));
    await block(who);
    expect(await sent(who, message(1))).toBe(first);
    expect((await rows("SELECT count FROM messages"))[0]?.count).toBe(1);
    expect(await rows("SELECT * FROM blocked_sends")).toEqual([]);
  });

  it("given a repeat of a text sent while blocked, once unblocked it is stored as a new Message", async () => {
    const who = someone();
    await block(who);
    const dropped = await sent(who, message(1));
    await run("DELETE FROM senders");
    const kept = await sent(who, message(1));
    expect(kept).not.toBe(dropped);
    expect((await rows("SELECT reference FROM messages")).map((r) => r.reference)).toEqual([kept]);
    // Blocked again, the same text gets the latest one.
    await block(who);
    expect(await sent(who, message(1))).toBe(kept);
  });

  it("their own list has what they sent before, during and after, newest first, and nobody else's", async () => {
    const [who, other] = [someone(), someone()];
    const before = await sent(who, message(1));
    await run("UPDATE messages SET arrived_minute = arrived_minute - 9, state = 'read'");
    await block(who);
    await block(other);
    await sent(other, message(1));
    const during = await sent(who, message(2));
    await run("UPDATE blocked_sends SET arrived_minute = arrived_minute - 5");
    expect((await mine(who)).map((m) => [m.reference, m.state])).toEqual([[during, "received"], [before, "read"]]);
    await run("DELETE FROM senders");
    const after = await sent(who, message(3));
    expect((await mine(who)).map((m) => m.reference)).toEqual([after, during, before]);
  });

  it("one kept and two dropped in the same minute are listed newest first", async () => {
    const who = someone();
    const kept = await sent(who, message(0));
    await block(who);
    const all = [kept, await sent(who, message(1)), await sent(who, message(2))];
    for (const t of ["messages", "blocked_sends"]) await run(`UPDATE ${t} SET arrived_minute = ?`, RECENT);
    expect((await mine(who)).map((m) => m.reference)).toEqual(all.reverse());
  });
});

describe("security: an agent steered into blocking everyone", () => {
  it("each is listed with how many new sends were dropped, and once unblocked their next Message is stored", async () => {
    const people = [someone(), someone(), someone()];
    for (const who of people) await sent(who, message(0));
    const owner = async (tool: string, args: unknown) => body<Record<string, unknown>>(await call(tool, args, OWNER));
    for (const m of (await owner("antiphon.inbox", {})).messages as Ack[]) await owner("antiphon.sender_set", { reference: m.reference, mark: "blocked" });
    for (const who of people) for (const n of [1, 2]) await sent(who, message(n));
    const listed = (await owner("antiphon.senders", {})).senders as { reference: string; mark: string; dropped_in_30_days: number }[];
    expect(listed.map((s) => [s.mark, s.dropped_in_30_days])).toEqual(people.map(() => ["blocked", 2]));
    for (const s of listed) await owner("antiphon.sender_set", { reference: s.reference, mark: "none" });
    // Their hour is used up by now.
    await run("DELETE FROM counts");
    for (const who of people) await sent(who, message(3));
    expect(await rows("SELECT * FROM messages")).toHaveLength(6);
  });
});

describe("security: queueing comes after the answer, for everyone", () => {
  it("given the Queue doesn't answer, send answers anyway, and records the Message as queued only once it does", async () => {
    let answer = () => {};
    const queue = new FakeQueue();
    queue.send = () => new Promise<void>((resolve) => (answer = resolve));
    const later: Promise<unknown>[] = [];
    const lines = await logsOf(async () => {
      expect((await direct(envWith({ queue }), "antiphon.send", message(1), {}, later)).kind).toBe("ok");
    });
    expect(lines).toHaveLength(1);
    expect(later).toHaveLength(1);
    const queued = async () => (await rows("SELECT queued_at FROM messages"))[0]?.queued_at;
    expect(await queued()).toBeNull();
    answer();
    await Promise.all(later);
    expect(await queued()).not.toBeNull();
  });

  it("given the Queue failing, answers as usual and writes one more line, send_not_queued, with nothing the sender typed", async () => {
    const lines = await logsOf(async () => {
      expect((await direct(envWith({ queue: new FakeQueue(true) }), "antiphon.send", message(1, { name: "zqname" }))).kind).toBe("ok");
    });
    const [first, second, ...more] = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(more).toEqual([]);
    expect(first).toMatchObject({ outcome: "ok", tool: "antiphon.send", reason: null });
    expect(second).toMatchObject({ outcome: "send_not_queued", tool: "antiphon.send", request_id: first?.request_id });
    expect(lines.join()).not.toMatch(/zq|queue unavailable/);
    expect((await rows("SELECT queued_at FROM messages"))[0]?.queued_at).toBeNull();
  });

  it("leaves nothing for later on a repeat, a refusal or a Blocked sender's send", async () => {
    const who = someone();
    const later: Promise<unknown>[] = [];
    await send(who, message(1));
    await direct(envWith(), "antiphon.send", message(1), { subject: who }, later);
    await direct(envWith({ limits: undefined }), "antiphon.send", message(2), { subject: who }, later);
    await block(who);
    await direct(envWith(), "antiphon.send", message(3), { subject: who }, later);
    expect(later).toEqual([]);
  });
});
