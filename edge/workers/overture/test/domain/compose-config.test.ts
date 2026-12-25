// PAGES, the switch for composed pages, and the times they are built under (OVT-0010, OVT-0011).
import { describe, expect, it } from "vitest";
import { MAX_REFRESH_DEADLINE_MS, PAGE_TIMES, pagesSwitch } from "../../src/domain/compose/config.ts";

describe("given PAGES", () => {
  it("then only `on` turns composed pages on", () => {
    expect(pagesSwitch("on")).toBe("on");
    for (const off of [undefined, "", "off"]) expect(pagesSwitch(off), String(off)).toBe("off");
  });

  it("then anything else is malformed, so it never turns them on", () => {
    for (const bad of ["ON", "On", " on", "on ", "true", "1", "{}", '{"page_deadline_ms":3000}', true, 1, null, {}, ["on"]]) expect(pagesSwitch(bad), JSON.stringify(bad)).toBe("malformed");
  });
});

describe("given the times of a composed page", () => {
  it("then each is a positive whole number", () => {
    for (const [name, n] of Object.entries(PAGE_TIMES)) expect(Number.isSafeInteger(n) && n > 0, name).toBe(true);
  });

  it("then Cadence gets less time than the page has, and the Page itself at most half of that", () => {
    expect(PAGE_TIMES.readDeadlineMs).toBeLessThan(PAGE_TIMES.pageDeadlineMs);
    expect(2 * PAGE_TIMES.sourceDeadlineMs).toBeLessThanOrEqual(PAGE_TIMES.readDeadlineMs);
  });

  it("then a refresh gets more time than a page's read, and ends before the runtime stops it", () => {
    expect(PAGE_TIMES.refreshDeadlineMs).toBeGreaterThan(PAGE_TIMES.readDeadlineMs);
    expect(PAGE_TIMES.refreshDeadlineMs).toBeLessThanOrEqual(MAX_REFRESH_DEADLINE_MS);
  });

  it("then a change shows within a minute, and a saved copy covers a day of trouble (D-452)", () => {
    expect([PAGE_TIMES.copyFreshSecs, PAGE_TIMES.copyStaleSecs]).toEqual([60, 86_400]);
  });
});
