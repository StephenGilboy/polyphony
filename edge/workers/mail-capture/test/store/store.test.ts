// INFRA-0007 acceptance 2 and 3, security 4: the capture store, against the
// real local Durable Object. read once, only `since` onward, bounded, and
// emptied by its alarm once retention passes.
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { MAX_STORED, RETENTION_MS } from "../../src/domain/limits.ts";
import { type CaptureStoreNamespace, captureStore, STORE_NAME } from "../../src/shell/store.ts";
import { HOST, SIGN_IN } from "../fixtures/mail.ts";

const ns = env["CAPTURE_STORE"] as CaptureStoreNamespace;
const store = () => captureStore(ns);
const stub = () => ns.get(ns.idFromName(STORE_NAME));
/** What the table holds and when the alarm is set, read directly (not through take, which sweeps). */
const inside = () =>
  runInDurableObject(stub(), async (_, state) => ({
    rows: state.storage.sql.exec<{ received_at: number }>("SELECT received_at FROM captured ORDER BY received_at").toArray().map((r) => r.received_at),
    alarm: await state.storage.getAlarm(),
  }));
const link = (n: number) => `https://${HOST}/sign-in/complete?code=fixture-${n}`;

beforeEach(async () => {
  await store().take(0, Date.now());
});

describe("given a stored message", () => {
  it("when CI takes since before it arrived, then it gets the links once and the store is empty after", async () => {
    const now = Date.now();
    expect(await store().put([SIGN_IN], now)).toBe("stored");
    expect(await store().take(now - 1000, now)).toEqual([{ receivedAt: now, links: [SIGN_IN] }]);
    expect(await store().take(now - 1000, now)).toEqual([]);
  });
  it("when CI takes since after it arrived, then it gets nothing and the message stays", async () => {
    const now = Date.now();
    await store().put([link(1)], now - 5000);
    await store().put([link(2)], now);
    expect(await store().take(now - 1000, now)).toEqual([{ receivedAt: now, links: [link(2)] }]);
    expect(await store().take(0, now)).toEqual([{ receivedAt: now - 5000, links: [link(1)] }]);
  });
});

describe("security: given the store holds the most messages it may", () => {
  it("when another message arrives, then it is refused and nothing is added", async () => {
    const now = Date.now();
    for (let i = 0; i < MAX_STORED; i++) expect(await store().put([link(i)], now)).toBe("stored");
    expect(await store().put([link(999)], now)).toBe("full");
    const all = await store().take(0, now);
    expect(all).toHaveLength(MAX_STORED);
    expect(all.flatMap((c) => c.links)).not.toContain(link(999));
  });
});

describe("security: given a message older than retention", () => {
  it("when a newer message arrives (which sweeps it) and the alarm runs, then only the newer one stays and the alarm is armed for it", async () => {
    const now = Date.now();
    await store().put([link(1)], now - RETENTION_MS - 1);
    await store().put([link(2)], now);
    expect(await runDurableObjectAlarm(stub())).toBe(true);
    expect(await inside()).toEqual({ rows: [now], alarm: now + RETENTION_MS });
    expect(await store().take(0, Date.now())).toEqual([{ receivedAt: now, links: [link(2)] }]);
  });
  it("when the only message expires and the alarm runs, then the table is empty and no alarm is left", async () => {
    const now = Date.now();
    await store().put([link(1)], now - RETENTION_MS - 1);
    expect(await runDurableObjectAlarm(stub())).toBe(true);
    expect(await inside()).toEqual({ rows: [], alarm: null });
  });
  it("when CI takes before the alarm has run, then the expired message isn't returned", async () => {
    const now = Date.now();
    await store().put([link(1)], now - RETENTION_MS - 1);
    expect(await store().take(0, now)).toEqual([]);
  });
  it("when expired messages fill the store, then new mail is still stored", async () => {
    const now = Date.now();
    for (let i = 0; i < MAX_STORED; i++) await store().put([link(i)], now - RETENTION_MS - 1);
    expect(await store().put([SIGN_IN], now)).toBe("stored");
  });
  it("when the last message is taken, then no alarm is left armed", async () => {
    const now = Date.now();
    await store().put([SIGN_IN], now);
    await store().take(0, now);
    expect(await runDurableObjectAlarm(stub())).toBe(false);
    expect(await inside()).toEqual({ rows: [], alarm: null });
  });
});
