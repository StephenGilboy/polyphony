// ANT-0003 PR 3, code review round 1: the send limits' pure parts on their
// own. parseSendLimits fails closed on every value it can't hold (a null
// would bind as SQL NULL and stop that count: fail open), and countWindows
// puts a send in its own hour and day.
import { describe, expect, it } from "vitest";
import { countWindows, parseSendLimits, referenceFrom } from "../src/domain/limits.ts";
import { SPAM_MINUTES } from "../src/shell/retention.ts";
import { TEST_SEND_LIMITS } from "./fixtures/config.ts";

const good = { ...TEST_SEND_LIMITS };
const text = (v: unknown) => JSON.stringify(v);

describe("parseSendLimits", () => {
  it("reads exactly the five limits, each a whole number from 1 to a million", () => {
    expect(parseSendLimits(text(good), SPAM_MINUTES)).toEqual(good);
    const edges = { burst_per_minute: 1, per_hour: 1, per_day: 1_000_000, global_per_day: 1_000_000, duplicate_window_minutes: SPAM_MINUTES };
    expect(parseSendLimits(text(edges), SPAM_MINUTES)).toEqual(edges);
  });

  it.each(Object.keys(TEST_SEND_LIMITS))("refuses %s when it is null, missing, zero, negative, fractional, too big, a string, a boolean or a list", (key) => {
    for (const bad of [null, 0, -1, 1.5, 1_000_001, Number.MAX_SAFE_INTEGER + 2, "3", true, [3], {}]) {
      expect(parseSendLimits(text({ ...good, [key]: bad }), SPAM_MINUTES), `${key}: ${JSON.stringify(bad)}`).toBeNull();
    }
    const { [key as keyof typeof good]: _gone, ...missing } = good;
    expect(parseSendLimits(text(missing), SPAM_MINUTES), `${key} missing`).toBeNull();
  });

  it("security: refuses a duplicate window longer than Spam is kept, which would tell a sender what was judged Spam (D-447)", () => {
    expect(SPAM_MINUTES).toBe(30 * 24 * 60);
    expect(parseSendLimits(text({ ...good, duplicate_window_minutes: SPAM_MINUTES + 1 }), SPAM_MINUTES)).toBeNull();
  });

  it("refuses an extra key, a non-object, bad JSON and a value that isn't text", () => {
    expect(parseSendLimits(text({ ...good, per_week: 9 }), SPAM_MINUTES)).toBeNull();
    for (const t of ["[]", "null", "3", '"x"', "{", ""]) expect(parseSendLimits(t, SPAM_MINUTES), t).toBeNull();
    for (const v of [undefined, null, 3, good]) expect(parseSendLimits(v, SPAM_MINUTES)).toBeNull();
  });
});

describe("countWindows", () => {
  const subject = `${"A".repeat(43)}`;
  const day = 86_400 * 20_000; // a UTC midnight

  it("puts a send in its Subject's hour and day and the global day, each starting on the boundary", () => {
    const now = day + 5 * 3600 + 17 * 60 + 9;
    expect(countWindows(subject, now)).toEqual([
      { key: `sender:${subject}:hour`, start: day + 5 * 3600, limit: "per_hour" },
      { key: `sender:${subject}:day`, start: day, limit: "per_day" },
      { key: "global:day", start: day, limit: "global_per_day" },
    ]);
  });

  it("starts a new hour a second after the last one ends, and a new day at midnight", () => {
    const [lastHour] = countWindows(subject, day + 3600 - 1);
    const [nextHour] = countWindows(subject, day + 3600);
    expect(lastHour?.start).toBe(day);
    expect(nextHour?.start).toBe(day + 3600);
    const [, lastDay, lastGlobal] = countWindows(subject, day - 1);
    const [, nextDay, nextGlobal] = countWindows(subject, day);
    expect([lastDay?.start, lastGlobal?.start]).toEqual([day - 86_400, day - 86_400]);
    expect([nextDay?.start, nextGlobal?.start]).toEqual([day, day]);
  });

  it("keys the Subject's counts by the Subject and the global count by nothing else", () => {
    const [h1, d1, g1] = countWindows(subject, day);
    const [h2, d2, g2] = countWindows(`${"B".repeat(42)}A`, day);
    expect(h1?.key).not.toBe(h2?.key);
    expect(d1?.key).not.toBe(d2?.key);
    expect(g1?.key).toBe(g2?.key);
  });
});

describe("referenceFrom", () => {
  it("writes 8 bytes as AN- and 13 Crockford base32 characters, as antiphon-core does", () => {
    expect(referenceFrom(new Uint8Array(8))).toBe("AN-0000000000000");
    expect(referenceFrom(new Uint8Array(8).fill(255))).toBe("AN-FZZZZZZZZZZZZ");
    expect(() => referenceFrom(new Uint8Array(7))).toThrow(RangeError);
  });
});
