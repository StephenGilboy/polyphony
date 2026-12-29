// A picture for shared links as a file (OVT-0016): drawn from its layout, and
// kept in this data centre's Cache API, in a named cache of the
// environment's own, by the hash of all that is on it: never by an address
// or a slug. So a picture is drawn about once in each data centre, however
// often it is asked for, and whoever asks here must already know that its
// words may show.
import { PICTURE } from "../../domain/head.ts";
import { namesTag } from "../../domain/headers.ts";
import { LOOK, draw, stylesOf } from "../../domain/picture/draw.ts";
import type { PictureLayout } from "../../domain/picture/layout.ts";
import { png } from "../../domain/picture/png.ts";
import { partOf } from "../../domain/picture/sheet.ts";
import SHEET from "./glyphs.bin";

const KEPT_SECS = 30 * 24 * 3600;

export interface DrawnPicture {
  readonly layout: PictureLayout;
  /** The start of the hash of the layout and the look: another picture has another one. */
  readonly version: string;
}

export async function pictured(layout: PictureLayout): Promise<DrawnPicture> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([LOOK, layout])));
  return { layout, version: Array.from(new Uint8Array(hash, 0, 12), (b) => b.toString(16).padStart(2, "0")).join("") };
}

/** What in a request for a picture decides whether its file is sent. */
export interface PictureAsk {
  readonly ifNoneMatch: string | null;
  readonly head: boolean;
}
export const pictureAsk = (request: Request): PictureAsk => ({ ifNoneMatch: request.headers.get("if-none-match"), head: request.method === "HEAD" });

/** Where a drawn picture is kept. */
export interface PictureStore {
  readonly environment: string;
  readonly origin: string;
  readonly waitUntil: (p: Promise<unknown>) => void;
}

export interface SentPicture {
  readonly status: 200 | 304;
  readonly etag: string;
  /** Null when only the headers go out: then nothing is drawn or looked up. */
  readonly file: Uint8Array | null;
  readonly how: "drawn" | "kept" | "unsent";
}

export async function sendPicture(picture: DrawnPicture, { ifNoneMatch, head }: PictureAsk, store: PictureStore): Promise<SentPicture> {
  const etag = `"${picture.version}"`;
  const status = namesTag(ifNoneMatch, etag) ? 304 : 200;
  if (status === 304 || head) return { status, etag, file: null, how: "unsent" };
  return { status, etag, ...(await fileOf(picture, store)) };
}

/** The kept file, or a new one, which is then kept. A cache that fails only means drawing it again. */
async function fileOf({ layout, version }: DrawnPicture, { environment, origin, waitUntil }: PictureStore): Promise<Pick<SentPicture, "file" | "how">> {
  const address = `${origin}/pictures/${version}`;
  const cache = await caches.open(`overture-pictures-${environment}`).catch(() => null);
  const kept = await cache?.match(address).then((r) => r?.arrayBuffer()).catch(() => undefined);
  if (kept !== undefined) return { file: new Uint8Array(kept), how: "kept" };
  const file = await drawn(layout);
  if (cache !== null) waitUntil(cache.put(address, new Response(file as Uint8Array<ArrayBuffer>, { headers: { "content-type": PICTURE.type, "cache-control": `public, max-age=${KEPT_SECS}` } })).catch(() => undefined));
  return { file, how: "drawn" };
}

const through = async (bytes: Uint8Array, by: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(by)).arrayBuffer());

async function drawn(layout: PictureLayout): Promise<Uint8Array> {
  const sheet = new Uint8Array(SHEET);
  const parts = new Map(await Promise.all(stylesOf(layout).map(async (style) => [style, await through(partOf(sheet, style), new DecompressionStream("deflate-raw"))] as const)));
  return png(draw(layout, (style) => parts.get(style) ?? new Uint8Array()), (bytes) => through(bytes, new CompressionStream("deflate")));
}
