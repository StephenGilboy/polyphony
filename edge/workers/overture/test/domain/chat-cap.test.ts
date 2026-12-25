// OVT-0005 PR 2: the daily cap's decisions (D-29) and the input bound
// (security 22, 23). Property tests with a seeded generator: reservations
// never sum past the cap, and the bound is never below the tokens of a
// worst-case byte-level tokenizer (one token per byte of the NFC text it
// sees), whatever the language, emoji or characters NFC grows.
import { describe, expect, it } from "vitest";
import { CALL_MARGIN, MESSAGE_MARGIN, capDay, fits, inputBound, reportedUsage, settleDelta, utf8Bytes } from "../../src/domain/chat/cap.ts";

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0);
}

/** Text from every hard corner: ASCII, CJK, emoji with joiners, combining marks, and characters NFC grows (U+FB2C, U+0344). */
const PIECES = ["a", " ", "Owner", "漢字", "日本語", "한국어", "😀", "👩‍👩‍👧", "🇺🇸", "e\u0301", "\uFB2C", "\u0344", "\u0958", "\u{1D15E}", "\u0000", "\uFFFD", "\n"];

function texts(next: () => number, count: number): string[] {
  return Array.from({ length: count }, () => Array.from({ length: next() % 40 }, () => PIECES[next() % PIECES.length]).join(""));
}

/** A worst-case byte-level tokenizer: NFC (as Qwen's does), then one token per byte. */
const worstTokens = (s: string) => new TextEncoder().encode(s.normalize("NFC")).byteLength;

describe("given the input bound (security 22)", () => {
  it("then it counts UTF-8 bytes after NFC, plus a margin per message and per call", () => {
    expect(inputBound(["abc"], 1)).toBe(3 + MESSAGE_MARGIN + CALL_MARGIN);
    expect(utf8Bytes("漢")).toBe(3);
    expect(utf8Bytes("😀")).toBe(4);
    expect(utf8Bytes("\uFB2C")).toBe(6);
  });

  it("property: it is never below a worst-case byte-level tokenizer's count, whatever the text", () => {
    const next = rng(0x0715);
    for (let i = 0; i < 500; i++) {
      const t = texts(next, 1 + (next() % 8));
      const tokens = t.reduce((n, s) => n + worstTokens(s), 0);
      expect(inputBound(t, t.length)).toBeGreaterThanOrEqual(tokens + CALL_MARGIN + MESSAGE_MARGIN * t.length);
    }
  });

  it("then a message of emoji, CJK and NFC-growing characters at the size limit still fits its bound", () => {
    // As typed: 501 code points, 1,503 UTF-8 bytes; after NFC, U+FB2C is three code points of 6 bytes.
    const message = ["😀", "漢", "\uFB2C"].join("").repeat(167);
    expect(new TextEncoder().encode(message).byteLength).toBe(167 * 10);
    expect(inputBound([message], 1)).toBe(167 * 13 + MESSAGE_MARGIN + CALL_MARGIN);
    expect(inputBound([message], 1)).toBeGreaterThanOrEqual(worstTokens(message) + MESSAGE_MARGIN + CALL_MARGIN);
  });
});

describe("given the cap's reservations (acceptance 7, security 22)", () => {
  const cap = { requests: 3, tokens: 100 };

  it("then below the cap a reservation fits, at it it fits, and past it it doesn't", () => {
    expect(fits({ requests: 0, tokens: 0 }, cap, 99)).toBe(true);
    expect(fits({ requests: 2, tokens: 0 }, cap, 100)).toBe(true);
    expect(fits({ requests: 3, tokens: 0 }, cap, 1)).toBe(false);
    expect(fits({ requests: 0, tokens: 1 }, cap, 100)).toBe(false);
  });

  it("property: however many reservations of any size arrive, the counted total never passes the cap", () => {
    const next = rng(0xcafe);
    for (let run = 0; run < 200; run++) {
      const c = { requests: next() % 50, tokens: next() % 10_000 };
      let used = { requests: 0, tokens: 0 };
      for (let i = 0; i < 100; i++) {
        const t = next() % 2_000;
        if (fits(used, c, t)) used = { requests: used.requests + 1, tokens: used.tokens + t };
        expect(used.requests).toBeLessThanOrEqual(c.requests);
        expect(used.tokens).toBeLessThanOrEqual(c.tokens);
      }
    }
  });

  it("then settling counts the reported usage in full, even past the reservation", () => {
    expect(settleDelta(100, 40)).toBe(-60);
    expect(settleDelta(100, 130)).toBe(30);
  });

  it("security: then a missing or unsound usage keeps the whole reservation (security 23)", () => {
    expect(settleDelta(100, null)).toBe(0);
    for (const v of [undefined, null, 0, -0, -1, 1.5, "40", Number.NaN]) expect(reportedUsage(v)).toBeNull();
    expect(reportedUsage(1)).toBe(1);
  });

  it("then the cap's day is the UTC day", () => {
    expect(capDay(1_900_000_000)).toBe("2030-03-17");
    expect(capDay(Date.UTC(2026, 11, 18, 23, 59, 59) / 1000)).toBe("2026-12-18");
  });
});
