// OVT-0016 PR 4a: a link preview's picture as pixels and as a file, drawn
// with the real glyph sheet. Whether it answers as the pages say is in
// test/site-picture.test.ts.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { deflateSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ICON, ICON_COLOURS, LOOK, PALETTE, draw } from "../../src/domain/picture/draw.ts";
import { LETTERS, type PictureWords, STYLES, type StyleIndex, cellOf, pictureOf } from "../../src/domain/picture/layout.ts";
import { png } from "../../src/domain/picture/png.ts";
import { partOf } from "../../src/domain/picture/sheet.ts";

const file = readFileSync(new URL("../../src/shell/picture/glyphs.bin", import.meta.url));
const parts = STYLES.map((_, i) => inflateRawSync(partOf(file, i as StyleIndex)));
const WORDS: PictureWords = { title: "Example Site", host: "example.com", small: "A personal site your AI can talk to" };
const drawn = (over: Partial<PictureWords> = {}) => {
  const layout = pictureOf({ ...WORDS, ...over });
  if (layout === null) throw new Error("no picture");
  return draw(layout, (style) => parts[style] ?? new Uint8Array());
};
const [WIDTH, HEIGHT] = [1200, 630];
const [ACCENT, TITLE, HOST, SMALL] = [15, [4, 9], [10, 12], [13, 15]] as const;

/** The box around the pixels whose colour is between two, bar and icon left out. */
function boxOf(pixels: Uint8Array, [first, last]: readonly [number, number]) {
  const box = { left: WIDTH, right: -1, top: HEIGHT, bottom: -1 };
  for (let y = 0; y < HEIGHT - 14; y++)
    for (let x = 0; x < WIDTH; x++) {
      const colour = pixels[y * WIDTH + x] ?? 0;
      if (colour < first || colour > last || (x >= 72 && x < 176 && y >= 64 && y < 168)) continue;
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y);
    }
  return box;
}

/** sharp, which wrangler brings for local images: a real PNG decoder. */
interface Decoded {
  readonly data: Uint8Array;
  readonly info: { readonly width: number; readonly height: number; readonly channels: number };
}
const from = (package_: string, base: string) => createRequire(base).resolve(package_);
const sharp = createRequire(from("miniflare", from("wrangler", import.meta.url)))("sharp") as (f: Uint8Array) => { metadata(): Promise<{ format?: string; width?: number; height?: number }>; removeAlpha(): { raw(): { toBuffer(o: { resolveWithObject: true }): Promise<Decoded> } } };

describe("given the glyph sheet", () => {
  it("then it has a cell for every letter in every style, each with ink, in that style's shades", () => {
    expect(new Set(LETTERS).size).toBe(LETTERS.length);
    STYLES.forEach((style, i) => {
      const { width, height } = cellOf(style);
      const part = parts[i] ?? new Uint8Array();
      expect(part.length).toBe(LETTERS.length * width * height);
      expect(part.reduce((a, b) => Math.max(a, b), 0)).toBe(style.shades);
      LETTERS.forEach((letter, n) => expect(part.subarray(n * width * height, (n + 1) * width * height).some((s) => s > 0), `${letter} at ${style.size}`).toBe(true));
    });
  });

  it("security: then the file is those parts and nothing after them", () => {
    const lengths = STYLES.map((_, i) => file.readUInt32LE(i * 4));
    expect(file.length).toBe(STYLES.length * 4 + lengths.reduce((a, b) => a + b, 0));
    // What a part unpacks from is all of it: no bytes are left over behind the compressed ones.
    STYLES.forEach((_, i) => expect((inflateRawSync(partOf(file, i as StyleIndex), { info: true }) as unknown as { engine: { bytesWritten: number } }).engine.bytesWritten).toBe(lengths[i]));
  });

  it("then the font's licence is beside it", () => {
    expect(readFileSync(new URL("../../src/shell/picture/glyphs.OFL.txt", import.meta.url), "utf8")).toContain("SIL OPEN FONT LICENSE Version 1.1");
  });
});

describe("given a picture", () => {
  it("then its icon is the favicon", () => {
    const svg = readFileSync(new URL("../../public/connect/assets/favicon.svg", import.meta.url), "utf8");
    const grid = Array.from({ length: 16 }, () => Array.from({ length: 16 }, () => ""));
    for (const [, fill = "", path = ""] of svg.matchAll(/<path fill="(#\w{6})" d="([^"]*)"/g)) for (const [, x, y, w] of path.matchAll(/M(\d+) (\d+)h(\d+)v1H\d+z/g)) for (let i = 0; i < Number(w); i++) (grid[Number(y)] ?? [])[Number(x) + i] = fill;
    const colour = (name: string) => `#${(PALETTE[ICON_COLOURS[name] ?? 0] ?? []).map((c) => c.toString(16).padStart(2, "0")).join("")}`;
    expect(ICON.map((row) => [...row].map(colour))).toEqual(grid);
  });

  it("then a real decoder reads the file as those pixels in those colours, and the file holds nothing else", async () => {
    const pixels = drawn();
    const made = await png(pixels, async (b) => deflateSync(b));
    expect(await sharp(made).metadata()).toMatchObject({ format: "png", width: WIDTH, height: HEIGHT });
    const { data, info } = await sharp(made).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height, info.channels]).toEqual([WIDTH, HEIGHT, 3]);
    expect(Buffer.from(data).equals(Buffer.from([...pixels].flatMap((p) => [...(PALETTE[p] ?? [])])))).toBe(true);
    const names: string[] = [];
    const view = Buffer.from(made);
    for (let at = 8; at < view.length; at += 12 + view.readUInt32BE(at)) names.push(view.toString("latin1", at + 4, at + 8));
    expect(names).toEqual(["IHDR", "PLTE", "IDAT", "IEND"]);
    expect(made.length).toBeLessThan(100_000);
  });

  // The longest lines, and letters that reach furthest out of their own step.
  it.each(["x".repeat(16), "Å".repeat(32), "ĥŀĴģ".repeat(4), "ĥŀĴģ".repeat(30), "j".repeat(120), `${"Ŵ".repeat(24)} `.repeat(4), "ŷ".repeat(33)])("then no letter leaves the picture, its line or the title's place: %s", (title) => {
    const pixels = drawn({ title, host: "ģ".repeat(40), small: "Ŷģ".repeat(29) });
    const [t, h, s] = [TITLE, HOST, SMALL].map((c) => boxOf(pixels, c as readonly [number, number])) as [ReturnType<typeof boxOf>, ReturnType<typeof boxOf>, ReturnType<typeof boxOf>];
    for (const b of [t, h, s]) expect([b.left >= 60, b.right < 1140], JSON.stringify(b)).toEqual([true, true]);
    expect(h.bottom).toBeLessThan(t.top);
    expect(t.bottom).toBeLessThan(s.top);
    expect(s.bottom).toBeLessThan(HEIGHT - 14);
    expect(pixels.subarray(WIDTH * (HEIGHT - 14)).every((p) => p === ACCENT)).toBe(true);
  });

  it("then the look is as it was: if this fails, raise LOOK and pin the new hash, so that a changed picture gets a new address", () => {
    const pixels = drawn({ title: "An Example Site with a long name, ĥere" });
    const all = createHash("sha256").update(file).update(JSON.stringify(PALETTE)).update(pixels).digest("hex");
    expect([LOOK, all]).toEqual([1, "80be2e1df86002290f7f2cd4fd6d3d862dea20b176841b306b9e1091e964095b"]);
  });
});
