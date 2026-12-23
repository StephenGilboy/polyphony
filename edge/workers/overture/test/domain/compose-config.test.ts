// PAGES (OVT-0010): the times a composed page is built under.
import { describe, expect, it } from "vitest";
import { MAX_REFRESH_DEADLINE_MS, parsePages } from "../../src/domain/compose/config.ts";

const GOOD = { page_deadline_ms: 20, read_deadline_ms: 10, source_deadline_ms: 5, refresh_deadline_ms: 30, copy_fresh_secs: 1, copy_stale_secs: 2, retry_secs: 1 };
const kindOf = (over: Record<string, unknown>) => parsePages(JSON.stringify({ ...GOOD, ...over })).kind;

describe("given PAGES", () => {
  it("then left out, or empty as a deploy fills it, it is absent", () => {
    expect(parsePages(undefined)).toEqual({ kind: "absent" });
    expect(parsePages("")).toEqual({ kind: "absent" });
  });

  it("then its seven times are read", () => {
    expect(parsePages(JSON.stringify(GOOD))).toEqual({ kind: "ok", pages: { pageDeadlineMs: 20, readDeadlineMs: 10, sourceDeadlineMs: 5, refreshDeadlineMs: 30, copyFreshSecs: 1, copyStaleSecs: 2, retrySecs: 1 } });
  });

  it("then Cadence always gets less time than the page has", () => {
    expect(kindOf({ read_deadline_ms: 19 })).toBe("ok");
    expect(kindOf({ read_deadline_ms: 20 })).toBe("malformed");
  });

  it("then the Page itself gets at most half of the reads' time (OVT-0011)", () => {
    expect(kindOf({ read_deadline_ms: 11 })).toBe("ok");
    expect(kindOf({ source_deadline_ms: 6 })).toBe("malformed");
    expect(kindOf({ read_deadline_ms: 9 })).toBe("malformed");
  });

  it("then a Copy is stale only after it stops being fresh", () => {
    expect(kindOf({ copy_stale_secs: 1 })).toBe("malformed");
  });

  it("then a refresh gets more time than a page's read, and ends before the runtime stops it", () => {
    expect(kindOf({ refresh_deadline_ms: 11 })).toBe("ok");
    expect(kindOf({ refresh_deadline_ms: 10 })).toBe("malformed");
    expect(kindOf({ refresh_deadline_ms: MAX_REFRESH_DEADLINE_MS })).toBe("ok");
    expect(kindOf({ refresh_deadline_ms: MAX_REFRESH_DEADLINE_MS + 1 })).toBe("malformed");
  });

  it("then anything but exactly those members, each a positive whole number, is malformed", () => {
    for (const bad of [0, -1, 1.5, "1", null, true, 2 ** 53]) expect(kindOf({ retry_secs: bad }), String(bad)).toBe("malformed");
    expect(kindOf({ extra: 1 })).toBe("malformed");
    const { retry_secs: _, ...short } = GOOD;
    expect(parsePages(JSON.stringify(short)).kind).toBe("malformed");
    expect(parsePages(JSON.stringify({ ...short, retry_sec: 1 })).kind).toBe("malformed");
    for (const bad of ["not json", "[]", "null", "1", GOOD, 5, null]) expect(parsePages(bad).kind).toBe("malformed");
  });
});
