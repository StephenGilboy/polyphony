// ANT-0003 PR 3: antiphon.send, its limits and duplicates, through the
// Worker's pipeline over local D1 with a fake burst limiter and Queue
// (test/fixtures/direct.ts). Limit numbers are test config only.
import { TEST_SUBJECT } from "@polyphony/testkit/claims";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countWindows } from "../src/domain/limits.ts";
import { REFUSED, nowSeconds } from "./helpers.ts";
import { holdClock } from "./fixtures/clock.ts";
import { TEST_SEND_LIMITS } from "./fixtures/config.ts";
import { FakeBurst, FakeQueue, direct, envWith } from "./fixtures/direct.ts";
import { DB, body, call, reset, written } from "./fixtures/world.ts";

holdClock();
beforeEach(() => reset());

const OTHER = `${"B".repeat(42)}A`;
const THIRD = `${"C".repeat(42)}A`;
const LIMIT_REFUSAL = {
  kind: "err",
  code: "unavailable",
  message: "This switchboard can't take your Message right now. Nothing was stored. Try again later.",
};
const NOT_TAKING = { kind: "err", code: "unavailable", message: "This switchboard is not taking Messages yet. Nothing was stored." };

function message(n = 0) {
  return {
    category: "speaking",
    request: `A talk on agents, take ${n}.`,
    name: "Sam Example",
    reply_to: "sam@example.org",
    event: "Example Conf",
    date: "2027-03-14",
    format: "online",
  };
}

type Ack = { reference: string; closing: string; delivered: string };
type Row = { reference: string; sender_key: string; stored: string; count: number; queued_at: number | null; state: string; category: string };

async function rows(): Promise<Row[]> {
  return (await DB.prepare("SELECT reference, sender_key, stored, count, queued_at, state, category FROM messages ORDER BY reference").bind().all<Row>()).results;
}

async function seedCount(key: string, start: number, n: number): Promise<void> {
  await DB.prepare("INSERT INTO counts (key, window_start, n) VALUES (?, ?, ?)").bind(key, start, n).run();
}

describe("antiphon.send", () => {
  it("stores a complete Message unconfirmed, keyed by the claims' Subject, and answers the acknowledgement with its reference (until FU-090)", async () => {
    const queue = new FakeQueue();
    const r = await direct(envWith({ queue }), "antiphon.send", message());
    const ack = body<Ack>(r);
    expect(ack.reference).toMatch(/^AN-[0-9A-F][0-9A-HJKMNP-TV-Z]{12}$/);
    expect(ack.closing).toBe("Thanks. If it fits, you'll hear back.");
    expect(typeof ack.delivered).toBe("string");
    expect(Object.keys(ack).sort()).toEqual(["closing", "delivered", "reference"]);
    const [row] = await rows();
    expect(row).toMatchObject({ reference: ack.reference, sender_key: TEST_SUBJECT, count: 1, state: "received", category: "speaking" });
    expect(JSON.parse(row?.stored ?? "{}")).toMatchObject({ confirmation: "unconfirmed", sender: { verified: TEST_SUBJECT } });
  });

  it("holds no Tag, Priority, summary or Fit hint result in its answer", async () => {
    // Its only keys are the reference and two fixed lines: the Source line and the Category's Closing line.
    const ack = body<Ack>(await direct(envWith(), "antiphon.send", message()));
    expect(Object.keys(ack).sort()).toEqual(["closing", "delivered", "reference"]);
    expect(ack.delivered).toBe("Your Message was delivered. A person reads every Message; no reply time is promised.");
    for (const word of ["tag", "priority", "summary", "hint", "urgent", "spam"]) expect(JSON.stringify(ack).toLowerCase()).not.toContain(word);
  });

  it("puts a Triage job on the Queue with the Message's reference only, then records when it was queued", async () => {
    const queue = new FakeQueue();
    const ack = body<Ack>(await direct(envWith({ queue }), "antiphon.send", message()));
    expect(queue.sent).toEqual([{ reference: ack.reference }]);
    expect((await rows())[0]?.queued_at).not.toBeNull();
  });

  it("given no Vocabulary set, answers 'not taking Messages yet' and stores nothing (D-104)", async () => {
    await reset(null);
    const queue = new FakeQueue();
    expect(await direct(envWith({ queue }), "antiphon.send", message())).toEqual(NOT_TAKING);
    expect(await written()).toBe(0);
    expect(queue.sent).toEqual([]);
  });

  it("given a refused answer, names the Field by its label and says what is accepted, and stores nothing (D-123)", async () => {
    const r = await direct(envWith(), "antiphon.send", { ...message(), format: "by carrier pigeon" });
    expect(r.kind === "err" && r.code).toBe("invalid_arguments");
    expect(r.kind === "err" ? r.message : "").toContain("Format is not one of the options: give one of: In person, Online.");
    expect(await written()).toBe(0);
  });
});

describe("duplicates", () => {
  it("given the same Message again within the window, raises the existing Message's count, queues nothing and answers the same acknowledgement", async () => {
    const queue = new FakeQueue();
    const e = envWith({ queue });
    const first = await direct(e, "antiphon.send", message());
    const second = await direct(e, "antiphon.send", message());
    expect(second).toEqual(first);
    expect((await rows()).map((r) => r.count)).toEqual([2]);
    expect(queue.sent).toHaveLength(1);
  });

  it("given the same Message well inside the window, still a duplicate", async () => {
    const e = envWith();
    const first = await direct(e, "antiphon.send", message());
    await DB.prepare("UPDATE messages SET arrived_minute = arrived_minute - ?").bind(Math.floor(TEST_SEND_LIMITS.duplicate_window_minutes / 2)).run();
    expect(await direct(e, "antiphon.send", message())).toEqual(first);
    expect((await rows()).map((r) => r.count)).toEqual([2]);
  });

  it("given the same Message after the window, stores a new Message", async () => {
    const e = envWith();
    const first = body<Ack>(await direct(e, "antiphon.send", message()));
    await DB.prepare("UPDATE messages SET arrived_minute = arrived_minute - ?").bind(TEST_SEND_LIMITS.duplicate_window_minutes + 1).run();
    const second = body<Ack>(await direct(e, "antiphon.send", message()));
    expect(second.reference).not.toBe(first.reference);
    expect((await rows()).map((r) => r.count)).toEqual([1, 1]);
  });

  it("from another sender is never a duplicate", async () => {
    const e = envWith();
    await direct(e, "antiphon.send", message());
    await direct(e, "antiphon.send", message(), { subject: OTHER });
    expect(await rows()).toHaveLength(2);
  });
});

describe("security: limits (D-97)", () => {
  it("given a sender over their hourly limit, refuses with the fixed refusal before any write or Queue message", async () => {
    const queue = new FakeQueue();
    const e = envWith({ queue });
    for (let i = 0; i < TEST_SEND_LIMITS.per_hour; i++) expect((await direct(e, "antiphon.send", message(i))).kind).toBe("ok");
    expect(await direct(e, "antiphon.send", message(99))).toEqual(LIMIT_REFUSAL);
    expect(await rows()).toHaveLength(TEST_SEND_LIMITS.per_hour);
    expect(queue.sent).toHaveLength(TEST_SEND_LIMITS.per_hour);
  });

  it("given a sender over their daily limit, or the global daily cap reached, refuses with the same fixed refusal and stores nothing", async () => {
    const now = nowSeconds();
    const [, day, global] = countWindows(TEST_SUBJECT, now);
    await seedCount(day!.key, day!.start, TEST_SEND_LIMITS.per_day);
    const queue = new FakeQueue();
    expect(await direct(envWith({ queue }), "antiphon.send", message())).toEqual(LIMIT_REFUSAL);
    await reset();
    await seedCount(global!.key, global!.start, TEST_SEND_LIMITS.global_per_day);
    expect(await direct(envWith({ queue }), "antiphon.send", message(), { subject: THIRD })).toEqual(LIMIT_REFUSAL);
    expect(await rows()).toHaveLength(0);
    expect(queue.sent).toEqual([]);
  });

  it("given a sender at their hourly limit in the hour's last second, takes their next Message a second later", async () => {
    const hourEnds = Date.UTC(2027, 0, 15, 13);
    const e = envWith();
    vi.setSystemTime(hourEnds - 1000);
    for (let i = 0; i < TEST_SEND_LIMITS.per_hour; i++) await direct(e, "antiphon.send", message(i));
    expect(await direct(e, "antiphon.send", message(99))).toEqual(LIMIT_REFUSAL);
    vi.setSystemTime(hourEnds);
    expect((await direct(e, "antiphon.send", message(99))).kind).toBe("ok");
  });

  it("given a sender at their daily limit, or everyone at the global one, in the day's last second, takes a Message a second later", async () => {
    const dayEnds = Date.UTC(2027, 0, 16);
    const last = countWindows(TEST_SUBJECT, dayEnds / 1000 - 1);
    for (const [w, n] of [[last[1], TEST_SEND_LIMITS.per_day], [last[2], TEST_SEND_LIMITS.global_per_day]] as const) {
      await reset();
      await seedCount(w.key, w.start, n);
      vi.setSystemTime(dayEnds - 1000);
      expect(await direct(envWith(), "antiphon.send", message()), w.key).toEqual(LIMIT_REFUSAL);
      vi.setSystemTime(dayEnds);
      expect((await direct(envWith(), "antiphon.send", message())).kind, w.key).toBe("ok");
    }
  });

  it("given the burst limit, refuses with the same fixed refusal, keyed by the claims' Subject, before any write", async () => {
    const burst = new FakeBurst(1);
    const e = envWith({ burst });
    expect((await direct(e, "antiphon.send", message(1))).kind).toBe("ok");
    expect(await direct(e, "antiphon.send", message(2))).toEqual(LIMIT_REFUSAL);
    expect(burst.keys).toEqual([TEST_SUBJECT, TEST_SUBJECT]);
    expect(await rows()).toHaveLength(1);
  });

  it("counts a duplicate against the limits, so resending the same text can't flood", async () => {
    const e = envWith();
    for (let i = 0; i < TEST_SEND_LIMITS.per_hour; i++) await direct(e, "antiphon.send", message());
    expect(await direct(e, "antiphon.send", message())).toEqual(LIMIT_REFUSAL);
  });

  it("given two concurrent sends at a limit, stores at most the limit", async () => {
    const now = nowSeconds();
    const [hour] = countWindows(TEST_SUBJECT, now);
    await seedCount(hour!.key, hour!.start, TEST_SEND_LIMITS.per_hour - 1);
    const e = envWith();
    const answers = await Promise.all([direct(e, "antiphon.send", message(1)), direct(e, "antiphon.send", message(2))]);
    expect(answers.filter((a) => a.kind === "ok")).toHaveLength(1);
    expect(answers.filter((a) => JSON.stringify(a) === JSON.stringify(LIMIT_REFUSAL))).toHaveLength(1);
    expect(await rows()).toHaveLength(1);
  });

  it("given the limits config missing or invalid, or no burst limiter, refuses every send with the same refusal (fail closed)", async () => {
    for (const e of [envWith({ limits: undefined }), envWith({ limits: "{}" }), envWith({ limits: '{"per_hour":-1}' }), envWith({ burst: undefined })]) {
      expect(await direct(e, "antiphon.send", message())).toEqual(LIMIT_REFUSAL);
    }
    expect(await written()).toBe(0);
  });

  it("is what the deployed Worker answers today: no level has a burst limiter until ANT-0008", async () => {
    expect(await call("antiphon.send", message())).toEqual(LIMIT_REFUSAL);
    expect(await written()).toBe(0);
  });

  it("aborts the batch only on the named limit constraint: any other failure is internal, with nothing half-stored", async () => {
    const e = envWith();
    const ack = body<Ack>(await direct(e, "antiphon.send", message()));
    // A second Message with the first's reference fails the primary key, not the limit.
    const fixed = envWith();
    const original = crypto.getRandomValues.bind(crypto);
    const bytes = referenceBytes(ack.reference);
    crypto.getRandomValues = (<T extends ArrayBufferView | null>(a: T): T => {
      if (a instanceof Uint8Array && a.length === 8) a.set(bytes);
      return a;
    }) as typeof crypto.getRandomValues;
    try {
      expect(await direct(fixed, "antiphon.send", message(7))).toEqual(REFUSED_INTERNAL);
    } finally {
      crypto.getRandomValues = original;
    }
    expect(await rows()).toHaveLength(1);
    const counted = await DB.prepare("SELECT SUM(n) AS n FROM counts").first<{ n: number }>();
    expect(counted?.n).toBe(3); // the first send's three counts only
  });
});

const REFUSED_INTERNAL = { kind: "err", code: "internal", message: "internal" };

/** The 8 bytes a reference was made from (Crockford base32, 13 characters, the top bit pad first). */
function referenceBytes(reference: string): Uint8Array {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let n = 0n;
  for (const c of reference.slice(3)) n = (n << 5n) | BigInt(alphabet.indexOf(c));
  const out = new Uint8Array(8);
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

describe("security: senders", () => {
  it("given a Blocked sender, answers the same acknowledgement shape as anyone else's, and stores no Message (D-444)", async () => {
    await DB.prepare("INSERT INTO senders (subject, mark, reference, marked_minute) VALUES (?, 'blocked', 'AN-0', 0)").bind(OTHER).run();
    const e = envWith();
    const blocked = body<Ack>(await direct(e, "antiphon.send", message(), { subject: OTHER }));
    const anyone = body<Ack>(await direct(e, "antiphon.send", message(), { subject: THIRD }));
    expect({ ...blocked, reference: "" }).toEqual({ ...anyone, reference: "" });
    expect((await rows()).map((r) => r.sender_key)).toEqual([THIRD]);
  });

  it("given the chat Subject, refuses the send before any limit is counted", async () => {
    const burst = new FakeBurst();
    expect(await direct(envWith({ burst }), "antiphon.send", message(), { subject: "chat" })).toEqual(REFUSED);
    expect(burst.keys).toEqual([]);
    expect(await written()).toBe(0);
  });

  it("given SQL metacharacters in any field, stores the text as given", async () => {
    const tricky = { ...message(), request: "'); DROP TABLE messages; --", name: "Robert'); --", event: '"; DELETE FROM counts; --' };
    expect((await direct(envWith(), "antiphon.send", tricky)).kind).toBe("ok");
    const stored = JSON.parse((await rows())[0]?.stored ?? "{}") as { message: Record<string, unknown> };
    expect(JSON.stringify(stored.message)).toContain("'); DROP TABLE messages; --");
    expect(JSON.stringify(stored.message)).toContain("Robert'); --");
  });
});
