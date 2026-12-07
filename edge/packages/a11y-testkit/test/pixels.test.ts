// The pure part of the focus measures (D-124): 2.4.13's area and change
// contrast, 1.4.11's contrast against what is next to the indicator, and the
// PNG reader they run on. Synthetic images, no browser.
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodePng, focusFindings, measureFocus, type Rgba } from "../src/browser/pixels.ts";

type Px = readonly [number, number, number];
const WHITE: Px = [255, 255, 255];
const INDIGO: Px = [58, 58, 184];
const PALE: Px = [221, 221, 221];

/** A w x h image filled with bg, then each painter run in order. */
function image(w: number, h: number, bg: Px, ...paint: ((x: number, y: number) => Px | undefined)[]): Rgba {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let c = bg;
      for (const p of paint) c = p(x, y) ?? c;
      data.set([c[0], c[1], c[2], 255], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
}

// The element is 40 x 20 at (12, 12) inside a clip with 8 px around a 4 px ring.
const BOX = { x: 12, y: 12, width: 40, height: 20 };
const W = BOX.width + 24;
const H = BOX.height + 24;
const ring = (thickness: number, gap: number, colour: Px) => (x: number, y: number) => {
  const inOuter = x >= BOX.x - gap - thickness && x < BOX.x + BOX.width + gap + thickness && y >= BOX.y - gap - thickness && y < BOX.y + BOX.height + gap + thickness;
  const inInner = x >= BOX.x - gap && x < BOX.x + BOX.width + gap && y >= BOX.y - gap && y < BOX.y + BOX.height + gap;
  return inOuter && !inInner ? colour : undefined;
};
const button = (x: number, y: number): Px | undefined =>
  x >= BOX.x && x < BOX.x + BOX.width && y >= BOX.y && y < BOX.y + BOX.height ? [240, 240, 240] : undefined;

const rules = (before: Rgba, after: Rgba) => focusFindings(measureFocus(before, after, BOX)).map((r) => r.rule);

describe("the focus measures", () => {
  const before = image(W, H, WHITE, button);
  it("given D-124's two rings (page colour inside a 2 px accent ring), then 2.4.13 and 1.4.11 pass", () => {
    const after = image(W, H, WHITE, button, ring(2, 2, INDIGO));
    expect(rules(before, after)).toEqual([]);
    const m = measureFocus(before, after, BOX);
    expect(m.strongPixels).toBeGreaterThanOrEqual(m.neededPixels);
    expect(m.indicatorRatio).toBeGreaterThanOrEqual(3);
  });
  it("given a 1 px ring, then 2.4.13's area fails", () => {
    expect(rules(before, image(W, H, WHITE, button, ring(1, 2, INDIGO)))).toEqual(["focus-appearance"]);
  });
  it("given a pale ring, then both the change contrast (2.4.13) and the contrast with its neighbours (1.4.11) fail", () => {
    expect(rules(before, image(W, H, WHITE, button, ring(2, 2, PALE)))).toEqual(["focus-appearance", "focus-contrast"]);
  });
  it("given no visible change at all, then only 'not visible' is named", () => {
    expect(rules(before, image(W, H, WHITE, button))).toEqual(["focus-not-visible"]);
  });
  it("given a few anti-aliased pixels that differ, then that is still not a visible indicator", () => {
    const speck = (x: number, y: number): Px | undefined => (x === 3 && y === 3 ? [200, 200, 200] : undefined);
    expect(rules(before, image(W, H, WHITE, button, speck))).toEqual(["focus-not-visible"]);
  });
});

describe("the PNG reader", () => {
  function png(img: Rgba, filter: number): Uint8Array {
    const rows: number[] = [];
    for (let y = 0; y < img.height; y++) {
      rows.push(filter);
      for (let x = 0; x < img.width * 4; x++) {
        const i = y * img.width * 4 + x;
        const raw = img.data[i] ?? 0;
        const left = x >= 4 ? (img.data[i - 4] ?? 0) : 0;
        const up = y > 0 ? (img.data[i - img.width * 4] ?? 0) : 0;
        rows.push(filter === 1 ? (raw - left) & 255 : filter === 2 ? (raw - up) & 255 : raw);
      }
    }
    const chunk = (type: string, body: Uint8Array) => {
      const out = new Uint8Array(12 + body.length);
      new DataView(out.buffer).setUint32(0, body.length);
      out.set(new TextEncoder().encode(type), 4);
      out.set(body, 8);
      return out; // the CRC is not checked by the reader
    };
    const ihdr = new Uint8Array(13);
    const v = new DataView(ihdr.buffer);
    v.setUint32(0, img.width);
    v.setUint32(4, img.height);
    ihdr.set([8, 6, 0, 0, 0], 8);
    const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(new Uint8Array(rows))), chunk("IEND", new Uint8Array())];
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      all.set(p, o);
      o += p.length;
    }
    return all;
  }
  it.each([0, 1, 2])("given an RGBA PNG with filter %i, then it reads back pixel for pixel", (filter) => {
    const img = image(7, 5, WHITE, ring(1, 0, INDIGO), (x, y) => (x === y ? PALE : undefined));
    expect(decodePng(png(img, filter))).toEqual(img);
  });
  it("given something that is not a PNG, then it refuses it", () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3]))).toThrow(/not a PNG/);
  });
});
