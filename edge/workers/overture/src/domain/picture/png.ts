// A picture as a PNG file (OVT-0016): 16 colours, two pixels to a byte, and
// nothing in the file but pixels. Pure; the compression is the caller's.
import { PICTURE } from "../head.ts";
import { PALETTE } from "./draw.ts";

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc = (bytes: Uint8Array) => (bytes.reduce((c, b) => (CRC[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

/** One part of the file: its length, name, content and check sum. */
function part(name: string, content: Uint8Array): Uint8Array {
  const out = new Uint8Array(content.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, content.length);
  out.set(new TextEncoder().encode(name), 4);
  out.set(content, 8);
  view.setUint32(content.length + 8, crc(out.subarray(4, content.length + 8)));
  return out;
}

/** `deflate` answers the zlib form, which PNG holds. */
export async function png(pixels: Uint8Array, deflate: (bytes: Uint8Array) => Promise<Uint8Array>): Promise<Uint8Array> {
  const { width, height } = PICTURE;
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  // Four bits a pixel, colours from the palette.
  header.set([4, 3], 8);
  // Each row begins with a 0: no filter.
  const row = width / 2 + 1;
  const rows = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x += 2) rows[y * row + 1 + x / 2] = ((pixels[y * width + x] ?? 0) << 4) | (pixels[y * width + x + 1] ?? 0);
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), part("IHDR", header), part("PLTE", Uint8Array.from(PALETTE.flat())), part("IDAT", await deflate(rows)), part("IEND", new Uint8Array())];
  const file = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    file.set(p, at);
    at += p.length;
  }
  return file;
}
