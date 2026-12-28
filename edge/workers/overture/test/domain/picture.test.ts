// OVT-0016 PR 4a: which words a link preview's picture shows, and how large.
// Pure; what is drawn from it is in test/node/picture.test.ts.
import { describe, expect, it } from "vitest";
import { PICTURE_LINE } from "../../src/domain/head.ts";
import { LETTERS, type PictureWords, STYLES, pictureOf } from "../../src/domain/picture/layout.ts";
import { hostileStrings } from "./generate.ts";

const WORDS: PictureWords = { title: "Example Site", host: "example.com", small: PICTURE_LINE };
const linesOf = (over: Partial<PictureWords>) => pictureOf({ ...WORDS, ...over })?.lines ?? null;
/** The title's lines: those in bold. */
const titled = (title: string) => (linesOf({ title }) ?? []).filter((l) => STYLES[l.style].weight === "bold");
const sizeOf = (title: string) => new Set(titled(title).map((l) => STYLES[l.style].size));
const texts = (over: Partial<PictureWords>) => linesOf(over)?.map((l) => l.text) ?? null;

describe("given the words of a picture", () => {
  it("then it shows the title, the host and the small line, and says them for people who can't see it", () => {
    expect(texts({})).toEqual(["Example Site", "example.com", PICTURE_LINE]);
    expect(pictureOf(WORDS)?.alt).toBe(`Example Site. example.com. ${PICTURE_LINE}`);
  });

  it.each([
    [104, "a".repeat(16)],
    [104, `${"a".repeat(16)} ${"b".repeat(16)}`],
    [72, "a".repeat(17)],
    [72, "a".repeat(24)],
    [52, "a".repeat(25)],
    [52, "a".repeat(33)],
    [44, "a".repeat(34)],
    [44, "a".repeat(40)],
    [36, "a".repeat(41)],
    [36, "a".repeat(120)],
  ])("then the title is at %i, the largest size that takes it with no word cut: %s", (size, title) => {
    expect([...sizeOf(title)]).toEqual([size]);
    expect(titled(title).map((l) => l.text).join("").replaceAll(" ", "")).toBe(title.replaceAll(" ", ""));
  });

  it("then a word longer than a line fills the line it starts on and goes on in the next", () => {
    expect(titled(`ab ${"c".repeat(60)} d`).map((l) => l.text)).toEqual([`ab ${"c".repeat(45)}`, `${"c".repeat(15)} d`]);
  });

  it("then a title of any length to 120, however its words break, fits, whole, in order and clear of the small line", () => {
    const titles = Array.from({ length: 120 }, (_, i) => i + 1).flatMap((n) => ["x".repeat(n), "word ".repeat(24).slice(0, n), "sesquipedalianism ".repeat(7).slice(0, n), `${"y".repeat(25)} `.repeat(5).slice(0, n)]);
    for (const title of titles) {
      const lines = titled(title);
      expect(lines.length, title).toBeGreaterThan(0);
      expect(lines.map((l) => l.text).join("").replaceAll(" ", ""), title).toBe(title.replaceAll(" ", ""));
      for (const l of lines) {
        const { size } = STYLES[l.style];
        expect(72 + l.text.length * 0.6 * size, title).toBeLessThanOrEqual(1128);
        expect(l.baseline + 0.3 * size, title).toBeLessThan(531);
      }
    }
  });

  it("then an accent written apart is its letter, and space of any kind is one space", () => {
    expect(texts({ title: " Zoe\u0308  \u00a0Site\n" })?.[0]).toBe("Zoë Site");
    expect(pictureOf({ ...WORDS, title: " Zoe\u0308 " })?.alt).toMatch(/^Zoë\. /);
  });
});

describe("given words the sheet lacks a letter for, or that are too long", () => {
  const LACKING = ["Пример", "例え", "a\u200bb", "ab\u202ec", "🙂", "Ĳ", "a\u0301\u0302"];

  it.each([...LACKING, "", "  "])("then a title of %j gives no picture", (title) => {
    expect(pictureOf({ ...WORDS, title })).toBeNull();
  });

  it.each(LACKING)("then a host or a small line of %j is left out, from the words for people who can't see it too", (text) => {
    expect(texts({ host: text })).toEqual(["Example Site", PICTURE_LINE]);
    expect(texts({ small: text })).toEqual(["Example Site", "example.com"]);
    expect(pictureOf({ ...WORDS, host: text, small: text })?.alt).toBe("Example Site");
  });

  it("then a host of 40 letters and a small line of 58 are drawn, and one letter more is left out", () => {
    expect(texts({ host: "h".repeat(40), small: "s".repeat(58) })).toEqual(["Example Site", "h".repeat(40), "s".repeat(58)]);
    expect(texts({ host: "h".repeat(41) })).toEqual(["Example Site", PICTURE_LINE]);
    expect(texts({ small: "s".repeat(59) })).toEqual(["Example Site", "example.com"]);
    // A Post by the longest name the site config takes.
    expect(texts({ small: `Post by ${"n".repeat(80)}` })).toEqual(["Example Site", "example.com"]);
  });

  it("then a title too long for the smallest size gives none", () => {
    expect(titled("x".repeat(48 * 6))).toHaveLength(6);
    expect(pictureOf({ ...WORDS, title: "x".repeat(48 * 6 + 1) })).toBeNull();
  });

  it("security: then whatever the words, each is drawn whole or not at all", () => {
    const drawable = new Set([...LETTERS, " "]);
    for (const text of hostileStrings(500)) {
      const tidy = text.normalize("NFC").replace(/\s+/g, " ").trim();
      const can = tidy !== "" && [...tidy].every((c) => drawable.has(c));
      const lines = linesOf({ title: text, host: text, small: text });
      expect(lines !== null, JSON.stringify(text)).toBe(can);
      for (const l of lines ?? []) expect([...l.text].every((c) => drawable.has(c))).toBe(true);
    }
  });
});
