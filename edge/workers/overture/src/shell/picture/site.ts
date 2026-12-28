// The site's own picture, with its name and host from the site config
// (OVT-0016, D-104), at an address of its own under the shell's assets. It
// holds only config, so nothing is read for it: Lockdown, PAGES and Fugue
// have no say. A drawn picture is kept in this data centre's Cache API, in a
// named cache of the environment's own, by the hash of all that is on it.
import type { SiteConfig } from "../../domain/config.ts";
import { PICTURE, PICTURE_LINE } from "../../domain/head.ts";
import { assetHeaders } from "../../domain/headers.ts";
import type { PageAssets } from "../../domain/home.ts";
import { LOOK, draw, stylesOf } from "../../domain/picture/draw.ts";
import { type PictureLayout, pictureOf } from "../../domain/picture/layout.ts";
import { png } from "../../domain/picture/png.ts";
import { partOf } from "../../domain/picture/sheet.ts";
import { SITE_PICTURE_PATH } from "../../domain/routes.ts";
import { PAGE_ASSETS } from "../assets.ts";
import SHEET from "./glyphs.bin";

const KEPT_SECS = 30 * 24 * 3600;

export interface DrawnPicture {
  readonly layout: PictureLayout;
  /** The start of the hash of the layout and the look: another picture has another one. */
  readonly version: string;
}

const known = new WeakMap<SiteConfig, DrawnPicture | null>();

/** The site's own picture, or null when its name can't be drawn. */
export async function sitePicture(config: SiteConfig): Promise<DrawnPicture | null> {
  const before = known.get(config);
  if (before !== undefined) return before;
  const layout = pictureOf({ title: config.siteName, host: new URL(config.origin).host, small: PICTURE_LINE });
  const picture = layout === null ? null : { layout, version: await versionOf(layout) };
  known.set(config, picture);
  return picture;
}

async function versionOf(layout: PictureLayout): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([LOOK, layout])));
  return Array.from(new Uint8Array(hash, 0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The shell's assets as the site's pages name them: with its own picture, or the one without a name when there is none. */
export async function siteAssets(config: SiteConfig): Promise<PageAssets> {
  const picture = await sitePicture(config);
  return picture === null ? PAGE_ASSETS : { ...PAGE_ASSETS, picture: { href: `${SITE_PICTURE_PATH}?v=${picture.version}`, alt: picture.layout.alt } };
}

const through = async (bytes: Uint8Array, by: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(by)).arrayBuffer());

async function drawn(layout: PictureLayout): Promise<Uint8Array> {
  const sheet = new Uint8Array(SHEET);
  const parts = new Map(await Promise.all(stylesOf(layout).map(async (style) => [style, await through(partOf(sheet, style), new DecompressionStream("deflate-raw"))] as const)));
  return png(draw(layout, (style) => parts.get(style) ?? new Uint8Array()), (bytes) => through(bytes, new CompressionStream("deflate")));
}

/** The kept file, or a new one, which is then kept. A cache that fails only means drawing it again. */
async function fileOf({ layout, version }: DrawnPicture, environment: string, origin: string, waitUntil: (p: Promise<unknown>) => void): Promise<Uint8Array> {
  const address = `${origin}/pictures/${version}`;
  const cache = await caches.open(`overture-pictures-${environment}`).catch(() => null);
  const kept = await cache?.match(address).then((r) => r?.arrayBuffer()).catch(() => undefined);
  if (kept !== undefined) return new Uint8Array(kept);
  const file = await drawn(layout);
  if (cache !== null) waitUntil(cache.put(address, new Response(file as Uint8Array<ArrayBuffer>, { headers: { "content-type": PICTURE.type, "cache-control": `public, max-age=${KEPT_SECS}` } })).catch(() => undefined));
  return file;
}

/** The answer at the picture's address, or null for the site's ordinary 404 when its name can't be drawn. */
export async function serveSitePicture(request: Request, config: SiteConfig, environment: string, waitUntil: (p: Promise<unknown>) => void = () => undefined): Promise<Response | null> {
  const picture = await sitePicture(config);
  if (picture === null) return null;
  const etag = `"${picture.version}"`;
  const headers = { ...assetHeaders(PICTURE.type, config.hsts), etag };
  if (request.headers.get("if-none-match")?.includes(etag) === true) return new Response(null, { status: 304, headers });
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response((await fileOf(picture, environment, config.origin, waitUntil)) as Uint8Array<ArrayBuffer>, { status: 200, headers });
}
