// The glyph sheet's file (OVT-0016): the length of each style's part, four
// bytes each with the lowest first, then the parts in STYLES' order, each
// compressed on its own (raw deflate), so a picture unpacks only the sizes
// it shows. `scripts/glyphs.ts` writes it. Pure.
import { STYLES, type StyleIndex } from "./layout.ts";

/** A style's compressed part of the sheet. */
export function partOf(sheet: Uint8Array, style: StyleIndex): Uint8Array {
  const view = new DataView(sheet.buffer, sheet.byteOffset, sheet.byteLength);
  let from = STYLES.length * 4;
  for (let i = 0; i < style; i++) from += view.getUint32(i * 4, true);
  return sheet.subarray(from, from + view.getUint32(style * 4, true));
}
