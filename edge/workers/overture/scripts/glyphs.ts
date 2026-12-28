// Draws the glyph sheet that link previews' pictures take their letters from
// (OVT-0016): JetBrains Mono (OFL 1.1, its licence beside the sheet) in the
// sizes, weights and letters of src/domain/picture/layout.ts, as shades.
// Run it after a change to any of those, look at a picture, and raise LOOK
// (src/domain/picture/draw.ts). Another Chromium draws the edges a little
// differently, so no test compares the bytes with a new run's.
//   node scripts/glyphs.ts <JetBrainsMono-Bold.ttf> <JetBrainsMono-Regular.ttf>
// The fonts are version 2.304's, from its own releases; they aren't kept
// here. CHROMIUM names another browser than Playwright's own.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { chromium } from "@playwright/test";
import { ADVANCE, LETTERS, PAD, STYLES, cellOf } from "../src/domain/picture/layout.ts";

const [bold, regular] = process.argv.slice(2);
if (bold === undefined || regular === undefined) throw new Error("usage: node scripts/glyphs.ts <JetBrainsMono-Bold.ttf> <JetBrainsMono-Regular.ttf>");

/** In the page: every letter's ink as one byte of coverage a pixel, in its cell. */
const DRAW = `async ({ font, size, cell, letters, advance, pad }) => {
  const face = new FontFace("Look", "url(data:font/ttf;base64," + font + ")");
  document.fonts.add(await face.load());
  // Room around the cell, so that ink outside it is seen and not cut off.
  const [w, h] = [cell.width + 40, cell.height + 40];
  const canvas = new OffscreenCanvas(w, h);
  const c = canvas.getContext("2d", { willReadFrequently: true });
  c.font = size + "px Look";
  c.fontKerning = "none";
  c.textRendering = "geometricPrecision";
  const out = [];
  for (const letter of letters) {
    // A letter the font lacks comes from another one, of another width.
    if (Math.abs(c.measureText(letter).width - advance * size) > 0.01) throw new Error("the font has no " + letter);
    c.clearRect(0, 0, w, h);
    c.fillText(letter, 20 + pad, 20 + cell.baseline);
    const { data } = c.getImageData(0, 0, w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ink = data[(y * w + x) * 4 + 3];
      const inside = x >= 20 && x < 20 + cell.width && y >= 20 && y < 20 + cell.height;
      if (inside) out.push(ink);
      else if (ink > 127) throw new Error(letter + " at " + size + " leaves its cell");
    }
  }
  document.fonts.clear();
  return out;
}`;

const own = process.env["CHROMIUM"];
const browser = await chromium.launch(own === undefined ? {} : { executablePath: own });
try {
  const tab = await browser.newPage();
  const parts: Buffer[] = [];
  for (const style of STYLES) {
    const font = readFileSync(style.weight === "bold" ? bold : regular).toString("base64");
    const ink: number[] = await tab.evaluate(`(${DRAW})(${JSON.stringify({ font, size: style.size, cell: cellOf(style), letters: LETTERS, advance: ADVANCE, pad: PAD })})`);
    parts.push(deflateRawSync(Uint8Array.from(ink, (v) => Math.round((v * style.shades) / 255)), { level: 9 }));
  }
  const lengths = Buffer.alloc(STYLES.length * 4);
  parts.forEach((p, i) => lengths.writeUInt32LE(p.length, i * 4));
  const file = fileURLToPath(new URL("../src/shell/picture/glyphs.bin", import.meta.url));
  writeFileSync(file, Buffer.concat([lengths, ...parts]));
  console.log(`wrote ${file}: ${parts.map((p) => p.length).join(" + ")} bytes`);
} finally {
  await browser.close();
}
