// OVT-0005 PR 1: ChatGuard's redeemed-token record, through the CHAT_GUARD
// binding (real RPC, real SQLite storage). A token's hash is recorded for
// its 300-second life; a second use inside it is refused; anything
// malformed is refused and writes nothing; the sweep deletes what has ended.
import { runDurableObjectAlarm } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { TOKEN_LIFE_SECONDS } from "../../src/shell/chat/guard.ts";
import { sha256Hex } from "../../src/shell/chat/keys.ts";

type Reserved = { ok: true; id: string } | { ok: false; full: boolean };
type Stub = {
  redeem(hash: unknown, now: unknown): Promise<{ ok: boolean }>;
  redeemedCount(): Promise<number>;
  reserve(model: unknown, day: unknown, tokens: unknown, cap: unknown): Promise<Reserved>;
  settle(id: unknown, used: unknown): Promise<{ ok: boolean; over?: boolean }>;
  usedOn(model: string, day: string): Promise<{ requests: number; tokens: number }>;
};
const namespace = workerEnv["CHAT_GUARD"] as { getByName(name: string): Stub };
const fresh = () => namespace.getByName(crypto.randomUUID());
const NOW = 1_900_000_000;

describe("given ChatGuard's redeemed-token record", () => {
  it("then a token is redeemed once within its 300-second life", async () => {
    const g = fresh();
    const h = await sha256Hex("a-token");
    expect(TOKEN_LIFE_SECONDS).toBe(300);
    expect(await g.redeem(h, NOW)).toEqual({ ok: true });
    expect(await g.redeem(h, NOW + 299)).toEqual({ ok: false });
    expect(await g.redeem(h, NOW + 300)).toEqual({ ok: true });
    expect(await g.redeemedCount()).toBe(1);
  });

  it("then different tokens don't affect each other", async () => {
    const g = fresh();
    expect(await g.redeem(await sha256Hex("one"), NOW)).toEqual({ ok: true });
    expect(await g.redeem(await sha256Hex("two"), NOW)).toEqual({ ok: true });
    expect(await g.redeemedCount()).toBe(2);
  });

  it.each([
    ["a raw token", "not-a-hash", NOW],
    ["an upper-case hash", "A".repeat(64), NOW],
    ["a short hash", "a".repeat(63), NOW],
    ["a fractional time", "a".repeat(64), NOW + 0.5],
    ["a negative time", "a".repeat(64), -1],
    ["a time as text", "a".repeat(64), String(NOW)],
  ])("security: then %s is refused and writes nothing", async (_label, hash, now) => {
    const g = fresh();
    expect(await g.redeem(hash, now)).toEqual({ ok: false });
    expect(await g.redeemedCount()).toBe(0);
  });

  it("then its sweep deletes every record whose life has ended", async () => {
    const g = fresh();
    const past = Math.floor(Date.now() / 1000) - 1000;
    await g.redeem(await sha256Hex("old"), past);
    expect(await g.redeemedCount()).toBe(1);
    expect(await runDurableObjectAlarm(g as never)).toBe(true);
    expect(await g.redeemedCount()).toBe(0);
  });
});

// OVT-0005 PR 2: the daily cap (D-29). Reservations are checked and counted
// in one call, settled to the usage reported, and kept whole without one.
describe("given ChatGuard's daily cap (acceptance 7)", () => {
  const DAY = "2026-12-18";
  const cap = { requests: 3, tokens: 1000 };
  const reserveOk = async (g: Stub, tokens: number, model = "glm-flash", day = DAY, c: unknown = cap) => {
    const r = await g.reserve(model, day, tokens, c);
    if (!r.ok) throw new Error("refused");
    return r.id;
  };

  it("then below and at the cap a reservation is counted, and past it it is refused and counts nothing", async () => {
    const g = fresh();
    await reserveOk(g, 400);
    await reserveOk(g, 600);
    expect(await g.usedOn("glm-flash", DAY)).toEqual({ requests: 2, tokens: 1000 });
    expect(await g.reserve("glm-flash", DAY, 1, cap)).toEqual({ ok: false, full: true });
    expect(await g.usedOn("glm-flash", DAY)).toEqual({ requests: 2, tokens: 1000 });
  });

  it("then the request cap refuses too, and each model and day has its own count", async () => {
    const g = fresh();
    for (let i = 0; i < 3; i++) await reserveOk(g, 1);
    expect(await g.reserve("glm-flash", DAY, 1, cap)).toEqual({ ok: false, full: true });
    expect((await g.reserve("qwen-27b", DAY, 1, cap)).ok).toBe(true);
    expect((await g.reserve("glm-flash", "2026-12-19", 1, cap)).ok).toBe(true);
  });

  it("then settling counts the reported usage, below or past the reservation, once", async () => {
    const g = fresh();
    const a = await reserveOk(g, 500);
    expect(await g.settle(a, 120)).toEqual({ ok: true, over: false });
    expect(await g.usedOn("glm-flash", DAY)).toEqual({ requests: 1, tokens: 120 });
    const b = await reserveOk(g, 100);
    expect(await g.settle(b, 250)).toEqual({ ok: true, over: true });
    expect(await g.usedOn("glm-flash", DAY)).toEqual({ requests: 2, tokens: 370 });
    expect(await g.settle(b, 0)).toEqual({ ok: false });
    expect(await g.usedOn("glm-flash", DAY)).toEqual({ requests: 2, tokens: 370 });
  });

  it("security: then a model answer with no usage keeps the full reservation (security 23)", async () => {
    const g = fresh();
    for (const used of [null, undefined, 0, -5, 1.5, "10"]) await g.settle(await reserveOk(g, 100, "qwen-27b", DAY, { requests: 10, tokens: 1000 }), used);
    expect(await g.usedOn("qwen-27b", DAY)).toEqual({ requests: 6, tokens: 600 });
  });

  it("security: then many concurrent reservations never pass the cap (security 22)", async () => {
    const g = fresh();
    const big = { requests: 1000, tokens: 10_000 };
    const results = await Promise.all(Array.from({ length: 60 }, () => g.reserve("glm-flash", DAY, 333, big)));
    expect(results.filter((r) => r.ok)).toHaveLength(30);
    expect(await g.usedOn("glm-flash", DAY)).toEqual({ requests: 30, tokens: 9990 });
  });

  it.each([
    ["an unknown kind of model", "Bad Model", DAY, 1, cap],
    ["a malformed day", "glm-flash", "18/12/2026", 1, cap],
    ["negative tokens", "glm-flash", DAY, -1, cap],
    ["fractional tokens", "glm-flash", DAY, 1.5, cap],
    ["no cap", "glm-flash", DAY, 1, null],
    ["a cap as text", "glm-flash", DAY, 1, { requests: "3", tokens: 1000 }],
  ])("security: then %s is refused and counts nothing", async (_label, model, day, tokens, c) => {
    const g = fresh();
    expect(await g.reserve(model, day, tokens, c)).toEqual({ ok: false, full: false });
    expect(await g.usedOn("glm-flash", DAY)).toEqual({ requests: 0, tokens: 0 });
  });

  it("then its sweep deletes days before yesterday and keeps today's", async () => {
    const g = fresh();
    const today = new Date().toISOString().slice(0, 10);
    await reserveOk(g, 5, "glm-flash", "2020-01-01");
    await reserveOk(g, 5, "glm-flash", today);
    expect(await runDurableObjectAlarm(g as never)).toBe(true);
    expect(await g.usedOn("glm-flash", "2020-01-01")).toEqual({ requests: 0, tokens: 0 });
    expect(await g.usedOn("glm-flash", today)).toEqual({ requests: 1, tokens: 5 });
  });
});
