// Which Copy keys rest, and who may read them again (OVT-0010, D-384).
import { describe, expect, it } from "vitest";
import { MAX_RESTING, RestingKeys } from "../../src/domain/compose/resting.ts";

const RETRY = 45_000;
const HOLD = 5_000 + RETRY;
const table = () => new RestingKeys({ refreshDeadlineMs: 5_000, retrySecs: 45 });
const [a, b] = [Symbol("a"), Symbol("b")];

describe("given a key nobody has failed on", () => {
  it("then it neither rests nor is due, and one request can take it", () => {
    const t = table();
    expect([t.rests("k", 0), t.due("k", 0)]).toEqual([false, false]);
    expect(t.take("k", a, 0)).toBe(true);
    expect(t.take("k", b, 0)).toBe(false);
    expect([t.rests("k", HOLD - 1), t.rests("k", HOLD)]).toEqual([true, false]);
  });
});

describe("given a request that holds a key", () => {
  it("then its own rest doesn't stop it, and the time starts again as it takes it again", () => {
    const t = table();
    t.take("k", a, 0);
    expect(t.take("k", a, 1_000)).toBe(true);
    expect([t.rests("k", HOLD + 999), t.rests("k", HOLD + 1_000)]).toEqual([true, false]);
  });

  it("then a failure rests for the retry time, held by nobody, and is due after it", () => {
    const t = table();
    t.take("k", a, 0);
    t.end("k", a, true, 100);
    expect(t.take("k", a, 101)).toBe(false);
    expect([t.rests("k", 99 + RETRY), t.due("k", 99 + RETRY)]).toEqual([true, false]);
    expect([t.rests("k", 100 + RETRY), t.due("k", 100 + RETRY)]).toEqual([false, true]);
    expect(t.take("k", b, 100 + RETRY)).toBe(true);
  });

  it("then an answer forgets the key", () => {
    const t = table();
    t.take("k", a, 0);
    t.end("k", a, false, 100);
    expect([t.rests("k", 101), t.due("k", 101)]).toEqual([false, false]);
  });

  it("then a hold that learned nothing is given back: the next request takes the key", () => {
    const t = table();
    t.take("k", a, 0);
    t.giveBack("k", a, 100);
    expect(t.due("k", 100)).toBe(true);
    expect(t.take("k", b, 100)).toBe(true);
  });

  it("then nobody else's end, return or failure changes it", () => {
    const t = table();
    t.take("k", a, 0);
    t.end("k", b, false, 1);
    t.end("k", b, true, 1);
    t.giveBack("k", b, 1);
    t.rest("k", 1);
    expect([t.rests("k", HOLD - 1), t.rests("k", HOLD)]).toEqual([true, false]);
    expect(t.take("k", a, 2)).toBe(true);
  });

  it("then one that died loses the key once its time passes, and changes nothing when it comes back late", () => {
    const t = table();
    t.take("k", a, 0);
    expect(t.take("k", b, HOLD)).toBe(true);
    t.end("k", a, false, HOLD + 1);
    expect(t.rests("k", HOLD + 1)).toBe(true);
    expect(t.take("k", a, HOLD + 1)).toBe(false);
  });
});

describe("given a failed read nobody holds the key for", () => {
  it("then the key rests for the retry time, and a second failure doesn't move it", () => {
    const t = table();
    t.rest("k", 0);
    t.rest("k", 10_000);
    expect([t.rests("k", RETRY - 1), t.rests("k", RETRY)]).toEqual([true, false]);
  });
});

describe("security: given more keys than the table holds", () => {
  const full = (each: (t: RestingKeys, key: string) => void) => {
    const t = table();
    for (let i = 0; i < MAX_RESTING; i++) each(t, `k${i}`);
    return t;
  };

  it("then the oldest that nobody holds goes first", () => {
    const t = full((t, k) => (k === "k0" ? t.take(k, a, 0) : t.rest(k, 0)));
    t.rest("new", 1);
    expect(["k0", "k1", "k2", "new"].map((k) => t.rests(k, 2))).toEqual([true, false, true, true]);
  });

  it("then a key that failed again counts from then", () => {
    const t = full((t, k) => t.rest(k, 0));
    t.rest("k0", RETRY);
    t.rest("new", RETRY);
    expect(["k0", "new"].map((k) => t.rests(k, RETRY + 1))).toEqual([true, true]);
  });

  it("then with every key held none is dropped: a new one can't be taken and doesn't rest", () => {
    const t = full((t, k) => t.take(k, a, 0));
    expect(t.take("new", b, 1)).toBe(false);
    t.rest("new", 1);
    expect(t.rests("new", 2)).toBe(false);
    expect(t.rests("k0", 2)).toBe(true);
    expect(t.take("k5", a, 2)).toBe(true);
  });

  it("then holders that died leave room once their time is up", () => {
    const t = full((t, k) => t.take(k, a, 0));
    expect(t.take("new", b, HOLD - 1)).toBe(false);
    expect(t.take("new", b, HOLD)).toBe(true);
  });
});
