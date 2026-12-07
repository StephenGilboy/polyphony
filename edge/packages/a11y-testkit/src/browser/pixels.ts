// The pixel side of the focus measures (D-124), pure apart from zlib:
// a PNG reader for Playwright's screenshots, and the measures on a pair of
// screenshots of the same clip, unfocused (before) and focused (after).
//   2.4.13: the pixels whose before/after contrast is at least 3:1 must
//           cover at least a 2 CSS px perimeter of the element (4w + 4h).
//   1.4.11: the indicator's main colour against the colour just outside it,
//           at least 3:1.
// These are pixel measures, approximate by nature (antialiasing, the main
// colour heuristic); the contrast table is the exact proof of the tokens.

import { inflateSync } from "node:zlib";
import { WCAG } from "../findings.ts";
import { luminanceOf, ratioOfLuminances } from "../contrast.ts";

export interface Rgba {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function decodePng(png: Uint8Array): Rgba {
  if (png.length < 8 || SIGNATURE.some((b, i) => png[i] !== b)) throw new Error("not a PNG");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Uint8Array[] = [];
  for (let o = 8; o + 8 <= png.length; ) {
    const len = view.getUint32(o);
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const body = png.subarray(o + 8, o + 8 + len);
    if (type === "IHDR") {
      width = view.getUint32(o + 8);
      height = view.getUint32(o + 12);
      const depth = body[8];
      const colour = body[9];
      if (depth !== 8 || (colour !== 6 && colour !== 2) || body[12] !== 0) throw new Error("not a PNG this reader handles (8-bit RGB or RGBA, not interlaced)");
      channels = colour === 6 ? 4 : 3;
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rows = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? (rows[y * stride + x - channels] ?? 0) : 0;
      const b = y > 0 ? (rows[(y - 1) * stride + x] ?? 0) : 0;
      const c = x >= channels && y > 0 ? (rows[(y - 1) * stride + x - channels] ?? 0) : 0;
      const v = src[x] ?? 0;
      let out: number;
      switch (filter) {
        case 0: out = v; break;
        case 1: out = v + a; break;
        case 2: out = v + b; break;
        case 3: out = v + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          out = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: throw new Error(`not a PNG this reader handles (filter ${String(filter)})`);
      }
      rows[y * stride + x] = out & 255;
    }
  }
  if (channels === 4) return { width, height, data: rows };
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([rows[i * 3] ?? 0, rows[i * 3 + 1] ?? 0, rows[i * 3 + 2] ?? 0, 255], i * 4);
  return { width, height, data };
}

export interface FocusMeasure {
  /** Pixels whose colour changed visibly between unfocused and focused. */
  readonly changedPixels: number;
  /** Changed pixels with at least 3:1 between their two colours (2.4.13). */
  readonly strongPixels: number;
  /** A 2 CSS px perimeter of the element: 4w + 4h. */
  readonly neededPixels: number;
  readonly indicatorColour: string;
  readonly outsideColour: string;
  /** The indicator's main colour against the colour just outside it (1.4.11). */
  readonly indicatorRatio: number;
}

/** A visible change: some channel moves by more than this. */
const VISIBLE_DELTA = 32;

const hex = (k: number) => `#${k.toString(16).padStart(6, "0")}`;

function mostCommon(counts: Map<number, number>): number | undefined {
  let best: number | undefined;
  let n = -1;
  for (const [k, c] of counts) if (c > n) [best, n] = [k, c];
  return best;
}

export function measureFocus(before: Rgba, after: Rgba, element: Box): FocusMeasure {
  if (before.width !== after.width || before.height !== after.height) throw new Error("the two screenshots differ in size");
  const { width, height } = after;
  const changed = new Uint8Array(width * height);
  const strongColours = new Map<number, number>();
  const changedColours = new Map<number, number>();
  let changedPixels = 0;
  let strongPixels = 0;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const [r1, g1, b1] = [before.data[o] ?? 0, before.data[o + 1] ?? 0, before.data[o + 2] ?? 0];
    const [r2, g2, b2] = [after.data[o] ?? 0, after.data[o + 1] ?? 0, after.data[o + 2] ?? 0];
    if (Math.max(Math.abs(r1 - r2), Math.abs(g1 - g2), Math.abs(b1 - b2)) <= VISIBLE_DELTA) continue;
    changed[i] = 1;
    changedPixels++;
    const key = (r2 << 16) | (g2 << 8) | b2;
    changedColours.set(key, (changedColours.get(key) ?? 0) + 1);
    if (ratioOfLuminances(luminanceOf(r1, g1, b1), luminanceOf(r2, g2, b2)) >= 3) {
      strongPixels++;
      strongColours.set(key, (strongColours.get(key) ?? 0) + 1);
    }
  }
  const outside = new Map<number, number>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (changed[i]) continue;
      const touches = (x > 0 && changed[i - 1]) || (x + 1 < width && changed[i + 1]) || (y > 0 && changed[i - width]) || (y + 1 < height && changed[i + width]);
      if (!touches) continue;
      const o = i * 4;
      const key = ((after.data[o] ?? 0) << 16) | ((after.data[o + 1] ?? 0) << 8) | (after.data[o + 2] ?? 0);
      outside.set(key, (outside.get(key) ?? 0) + 1);
    }
  }
  const indicator = mostCommon(strongColours.size > 0 ? strongColours : changedColours) ?? 0;
  const around = mostCommon(outside) ?? indicator;
  const lum = (k: number) => luminanceOf((k >> 16) & 255, (k >> 8) & 255, k & 255);
  return {
    changedPixels,
    strongPixels,
    neededPixels: Math.round(4 * element.width + 4 * element.height),
    indicatorColour: hex(indicator),
    outsideColour: hex(around),
    indicatorRatio: ratioOfLuminances(lum(indicator), lum(around)),
  };
}

export interface FocusRuleResult {
  readonly rule: "focus-not-visible" | "focus-appearance" | "focus-contrast";
  readonly message: string;
  readonly help: string;
}

export function focusFindings(m: FocusMeasure): FocusRuleResult[] {
  if (m.changedPixels < Math.max(8, m.neededPixels / 4)) {
    return [{ rule: "focus-not-visible", message: `focusing it changes only ${m.changedPixels} pixels`, help: WCAG.focusVisible }];
  }
  const out: FocusRuleResult[] = [];
  if (m.strongPixels < m.neededPixels) {
    out.push({ rule: "focus-appearance", message: `${m.strongPixels} pixels change by 3:1 or more; a 2 px perimeter is ${m.neededPixels}`, help: WCAG.focusAppearance });
  }
  if (m.indicatorRatio < 3) {
    out.push({ rule: "focus-contrast", message: `the indicator ${m.indicatorColour} against ${m.outsideColour} is ${m.indicatorRatio.toFixed(2)}:1, needs 3:1`, help: WCAG.nonTextContrast });
  }
  return out;
}
