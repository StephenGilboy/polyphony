// OVT-0005 PR 1: ChatGuard's redeemed-token record, through the CHAT_GUARD
// binding (real RPC, real SQLite storage). A token's hash is recorded for
// its 300-second life; a second use inside it is refused; anything
// malformed is refused and writes nothing; the sweep deletes what has ended.
import { runDurableObjectAlarm } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { TOKEN_LIFE_SECONDS } from "../../src/shell/chat/guard.ts";
import { sha256Hex } from "../../src/shell/chat/keys.ts";

type Stub = { redeem(hash: unknown, now: unknown): Promise<{ ok: boolean }>; redeemedCount(): Promise<number> };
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
