// Draws a link preview's picture (OVT-0016): 1200 by 630 pixels of 16
// colours, the site's icon, the bar and the layout's letters. Pure: the
// letters' shapes come from the glyph sheet, which the shell reads.
import { PICTURE } from "../head.ts";
import { ADVANCE, PAD, type PictureLayout, STYLES, type StyleIndex, cellIndex, cellOf } from "./layout.ts";

/** Goes up when a picture of the same words looks different, so that it gets a new address. A pinned test says when. */
export const LOOK = 1;

type Colour = readonly [number, number, number];
const GROUND: Colour = [0x2b, 0x2b, 0x2b];
/** `count` steps from the ground to a colour, which is the last. */
const shades = (colour: Colour, count: number): Colour[] => Array.from({ length: count }, (_, i) => GROUND.map((g, c) => Math.round(g + (((colour[c] ?? 0) - g) * (i + 1)) / count)) as unknown as Colour);

/** The 16 colours: the ground, the icon's own, then the shades of the title, the host and the small line, whose last is the bar's and the icon's face too. */
export const PALETTE: readonly Colour[] = [GROUND, [0xd2, 0xd2, 0xff], [0x3f, 0x3f, 0xb8], [0x1e, 0x1e, 0x1e], ...shades([0xdf, 0xe6, 0xee], 6), ...shades([0xa9, 0xb7, 0xc6], 3), ...shades([0xa5, 0xa5, 0xff], 3)];
const ACCENT = 15;
/** The colour before each style's first shade, in STYLES' order. */
const BEFORE = [3, 3, 3, 3, 3, 9, 12] as const;

/** The favicon, 16 by 16: Light, Dark, Face, and `#` for the prompt. A test holds it to favicon.svg. */
export const ICON = [
  "LLLLLLLLLLLLLLLD",
  "LLLLLLLLLLLLLLDD",
  "LLFFFFFFFFFFFFDD",
  "LLF##FFFFFFFFFDD",
  "LLF###FFFFFFFFDD",
  "LLFF###FFFFFFFDD",
  "LLFFF###FFFFFFDD",
  "LLFFF###FFFFFFDD",
  "LLFF###FFFFFFFDD",
  "LLF###FFFFFFFFDD",
  "LLF##FFFFFFFFFDD",
  "LLFFFFFF#####FDD",
  "LLFFFFFF#####FDD",
  "LLFFFFFFFFFFFFDD",
  "LDDDDDDDDDDDDDDD",
  "DDDDDDDDDDDDDDDD",
] as const;
export const ICON_COLOURS: Readonly<Record<string, number>> = { L: 1, D: 2, "#": 3, F: ACCENT };
const ICON_AT = { left: 72, top: 64, size: 104 } as const;
const BAR = 14;

/** A style's part of the sheet: its letters' cells one after another, row by row, one shade (0 for none) to a byte. */
export type Glyphs = (style: StyleIndex) => Uint8Array;

/** The styles a layout needs from the sheet. */
export const stylesOf = (layout: PictureLayout): readonly StyleIndex[] => [...new Set(layout.lines.map((l) => l.style))];

/** The picture, one colour of PALETTE to a byte. */
export function draw(layout: PictureLayout, glyphs: Glyphs): Uint8Array {
  const { width, height } = PICTURE;
  const pixels = new Uint8Array(width * height);
  pixels.fill(ACCENT, width * (height - BAR));
  const { left, top, size } = ICON_AT;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) pixels[(top + y) * width + left + x] = ICON_COLOURS[ICON[Math.floor((y * 16) / size)]?.[Math.floor((x * 16) / size)] ?? ""] ?? 0;
  for (const line of layout.lines) {
    const style = STYLES[line.style];
    const sheet = glyphs(line.style);
    const cell = cellOf(style);
    const before = BEFORE[line.style];
    for (const [n, letter] of [...line.text].entries()) {
      const index = cellIndex(letter);
      if (index === undefined) continue;
      const x0 = Math.round(line.x + n * ADVANCE * style.size) - PAD;
      const y0 = line.baseline - cell.baseline;
      let from = index * cell.width * cell.height;
      for (let y = 0; y < cell.height; y++) {
        let at = (y0 + y) * width + x0;
        for (let x = 0; x < cell.width; x++, at++) {
          const shade = sheet[from++] ?? 0;
          // Cells overlap by their pads, where the stronger shade stays.
          if (shade > 0) pixels[at] = Math.max(pixels[at] ?? 0, before + shade);
        }
      }
    }
  }
  return pixels;
}
