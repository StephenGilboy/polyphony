// "As of" in words (OVT-0010, D-384).
import { describe, expect, it } from "vitest";
import { asOf } from "../../src/domain/compose/as-of.ts";

const at = (iso: string) => Date.parse(iso) / 1000;
const NOW = at("2026-12-22T17:05:30Z");

describe("given a stale Copy", () => {
  it.each([
    [0, "As of 17:05 UTC, less than a minute ago."],
    [59, "As of 17:04 UTC, less than a minute ago."],
    [60, "As of 17:04 UTC, 1 minute ago."],
    [3_599, "As of 16:05 UTC, 59 minutes ago."],
    [3_600, "As of 16:05 UTC, 1 hour ago."],
    [3 * 3_600, "As of 14:05 UTC, 3 hours ago."],
    [86_399, "As of 21 December, 17:05 UTC, 23 hours ago."],
    [86_400, "As of 21 December, 17:05 UTC, 1 day ago."],
    [3 * 86_400, "As of 19 December, 17:05 UTC, 3 days ago."],
  ])("then %i seconds old reads %s", (age, words) => {
    expect(asOf(NOW - age, NOW)).toBe(words);
  });

  it("then a Copy from yesterday or last year says so, however few hours old", () => {
    expect(asOf(at("2026-12-21T23:59:00Z"), at("2026-12-22T00:30:00Z"))).toBe("As of 21 December, 23:59 UTC, 31 minutes ago.");
    expect(asOf(at("2025-12-31T23:59:00Z"), at("2026-01-01T00:30:00Z"))).toBe("As of 31 December 2025, 23:59 UTC, 31 minutes ago.");
  });
});
