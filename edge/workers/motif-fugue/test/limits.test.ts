// FUG-0005 PR 2: every limit before any Response or Queue message, counted
// from the Send log with a reservation the core's refusal releases, and
// duplicate keys past their window. Limit numbers are test config only
// (test/fixtures/config.ts); the Worker reads them from FUGUE_CONFIG.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "./fixtures/config.ts";
import { FakeQueue, SENDER_KEY, asReader, readerFugue, response, responses } from "./fixtures/respond.ts";
import { DB, PROMPT_AND_POLL, count, now, postText, publish, reset } from "./fixtures/world.ts";

// Held still in each test: the cap on everyone's sends counts by UTC day, so a
// day that ended during a test would empty it (FU-1010).
beforeEach(() => void vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());
beforeEach(reset);

const L = CONFIG.limits;
const OTHER_KEY = `v1:verified:${"B".repeat(42)}A`;

async function publishTwo(): Promise<void> {
  await publish(1, [
    { text: postText("first-post", 1, "Some plain words.", PROMPT_AND_POLL), slug: "first-post", revision: 1 },
    { text: postText("second-post", 1, "More plain words."), slug: "second-post", revision: 1 },
  ]);
}

/** Seeds `n` Send log rows. */
async function seedSends(n: number, over: { kind?: string; sender?: string; post?: string; at?: number } = {}): Promise<void> {
  const stmt = DB.prepare("INSERT INTO sends (kind, sender_key, post, at) VALUES (?1, ?2, ?3, ?4)");
  const rows = Array.from({ length: n }, () => stmt.bind(over.kind ?? "response", over.sender ?? SENDER_KEY, over.post ?? "first-post", over.at ?? now()));
  if (rows.length > 0) await DB.batch(rows);
}

function text(n: number): Record<string, unknown> {
  return response({ text: `A distinct thought, number ${n}.` });
}

type Err = { kind: "err"; code: string; message: string };

async function refused(m: ReturnType<typeof readerFugue>, args: Record<string, unknown>): Promise<Err> {
  const r = await asReader(m, "fugue.respond", args);
  if (r.kind !== "err") throw new Error(`expected a refusal, got ${JSON.stringify(r)}`);
  return r;
}

describe("security: given a sender over a limit, or the global cap reached, when they respond", () => {
  it("over the per-Post hourly limit: the fixed refusal, no Response, no Queue message, and the reservation released", async () => {
    await publishTwo();
    const queue = new FakeQueue();
    const m = readerFugue(queue);
    for (let i = 0; i < L.post_per_hour; i++) expect((await asReader(m, "fugue.respond", text(i))).kind).toBe("ok");
    const sendsBefore = await count("sends");
    const r = await refused(m, text(99));
    expect(r.code).toBe("unavailable");
    expect(await count("responses")).toBe(L.post_per_hour);
    expect(queue.sent).toHaveLength(L.post_per_hour);
    expect(await count("sends")).toBe(sendsBefore);
    // Another Post is still open.
    expect((await asReader(m, "fugue.respond", { ...text(100), post: "second-post" })).kind).toBe("ok");
  });

  it("gives the same words for the per-Post, all-Posts and daily limits, naming none of them", async () => {
    await publishTwo();
    const m = readerFugue(new FakeQueue());
    const twoHoursAgo = now() - 2 * 3600;
    await seedSends(L.post_per_hour);
    const perPost = await refused(m, text(1));
    await reset();
    await publishTwo();
    await seedSends(L.total_per_hour, { post: "second-post" });
    const allPosts = await refused(m, text(2));
    await reset();
    await publishTwo();
    await seedSends(L.post_per_day, { at: twoHoursAgo });
    const daily = await refused(m, text(3));
    await reset();
    await publishTwo();
    await seedSends(L.total_per_day, { post: "second-post", at: twoHoursAgo });
    const allDaily = await refused(m, text(4));
    expect(allPosts).toEqual(perPost);
    expect(daily).toEqual(perPost);
    expect(allDaily).toEqual(perPost);
    expect(perPost.message).not.toMatch(/hour|day|post|limit|\d/i);
    expect(await count("responses")).toBe(0);
  });

  it("counts only the last hour for hourly limits: sends from two hours ago don't refuse", async () => {
    await publishTwo();
    await seedSends(L.post_per_hour, { at: now() - 2 * 3600 });
    expect((await asReader(readerFugue(new FakeQueue()), "fugue.respond", text(1))).kind).toBe("ok");
  });

  it("with everyone's sends today at the cap: the inbox-full words, unlike the slow-down ones, and nothing stored", async () => {
    await publishTwo();
    const queue = new FakeQueue();
    const m = readerFugue(queue);
    await seedSends(L.post_per_hour);
    const slow = await refused(m, text(1));
    await reset();
    await publishTwo();
    await seedSends(L.daily_stored_cap, { sender: OTHER_KEY, post: "second-post" });
    const full = await refused(m, text(2));
    expect(full.code).toBe("unavailable");
    expect(full.message).not.toBe(slow.message);
    expect(await count("responses")).toBe(0);
    expect(queue.sent).toEqual([]);
  });

  it("only counts other senders toward the global cap, never toward a sender's own limits", async () => {
    await publishTwo();
    await seedSends(L.post_per_hour + 1, { sender: OTHER_KEY });
    expect((await asReader(readerFugue(new FakeQueue()), "fugue.respond", text(1))).kind).toBe("ok");
  });

  it("a Response the core refuses is no send: nothing is reserved", async () => {
    await publishTwo();
    await asReader(readerFugue(new FakeQueue()), "fugue.respond", response({ kind: "rant" }));
    expect(await count("sends")).toBe(0);
  });

  it("given calls racing against the per-Post limit, then at most that many Responses are stored and queued", async () => {
    await publishTwo();
    const queue = new FakeQueue();
    const m = readerFugue(queue);
    const n = L.post_per_hour + 3;
    await Promise.all(Array.from({ length: n }, (_, i) => asReader(m, "fugue.respond", text(i))));
    expect(await count("responses")).toBeLessThanOrEqual(L.post_per_hour);
    expect(queue.sent.length).toBeLessThanOrEqual(L.post_per_hour);
  });
});

describe("where a limit's window starts", () => {
  const MIDNIGHT = Date.UTC(2027, 0, 15) / 1000;
  const AT = MIDNIGHT + 12 * 3600 + 30 * 60;

  // `at` is in Unix seconds. Every send but the one under test is seeded there.
  it.each([
    ["the hourly limit", "a send 3,599 seconds ago", AT - 3599, L.post_per_hour, SENDER_KEY, "err"],
    ["the hourly limit", "none 3,600 seconds ago", AT - 3600, L.post_per_hour, SENDER_KEY, "ok"],
    ["the cap on everyone's sends", "one at midnight UTC", MIDNIGHT, L.daily_stored_cap, OTHER_KEY, "err"],
    ["the cap on everyone's sends", "none from the second before midnight UTC", MIDNIGHT - 1, L.daily_stored_cap, OTHER_KEY, "ok"],
  ])("%s counts %s", async (_limit, _send, at, n, sender, kind) => {
    vi.setSystemTime(AT * 1000);
    await publishTwo();
    await seedSends(n, { sender, at });
    expect((await asReader(readerFugue(new FakeQueue()), "fugue.respond", text(1))).kind).toBe(kind);
  });
});

describe("duplicates", () => {
  it("security: given two identical Responses sent at once, then one Response exists and one moderation job is queued", async () => {
    await publishTwo();
    const queue = new FakeQueue();
    const m = readerFugue(queue);
    const [a, b] = await Promise.all([asReader(m, "fugue.respond", text(1)), asReader(m, "fugue.respond", text(1))]);
    expect(a).toEqual(b);
    expect(await count("responses")).toBe(1);
    expect(queue.sent).toHaveLength(1);
  });

  it("a duplicate still counts as a send toward the limits", async () => {
    await publishTwo();
    const m = readerFugue(new FakeQueue());
    await asReader(m, "fugue.respond", text(1));
    await asReader(m, "fugue.respond", text(1));
    expect(await count("sends")).toBe(2);
  });

  it("given a duplicate key past its window, when the same Response comes again, then it is stored and queued again", async () => {
    await publishTwo();
    const queue = new FakeQueue();
    const m = readerFugue(queue);
    await asReader(m, "fugue.respond", text(1));
    const past = now() - (CONFIG.retention.duplicate_key_hours + 1) * 3600;
    await DB.prepare("UPDATE duplicate_keys SET stored_at = ?1").bind(past).run();
    await DB.prepare("UPDATE sends SET at = ?1").bind(past).run();
    expect((await asReader(m, "fugue.respond", text(1))).kind).toBe("ok");
    const rows = await responses();
    expect(rows).toHaveLength(2);
    expect(rows[0]?.duplicate_key).toBe(rows[1]?.duplicate_key);
    expect(await count("duplicate_keys")).toBe(1);
    expect(queue.sent).toHaveLength(2);
  });

  it("given a duplicate key inside its window, then the acknowledgement and nothing new stored or queued", async () => {
    await publishTwo();
    const queue = new FakeQueue();
    const m = readerFugue(queue);
    const first = await asReader(m, "fugue.respond", text(1));
    await DB.prepare("UPDATE duplicate_keys SET stored_at = ?1").bind(now() - 3600).run();
    expect(await asReader(m, "fugue.respond", text(1))).toEqual(first);
    expect(await count("responses")).toBe(1);
    expect(queue.sent).toHaveLength(1);
  });
});
