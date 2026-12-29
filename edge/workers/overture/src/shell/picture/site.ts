// The site's own picture, with its name and host from the site config
// (OVT-0016, D-104), at an address of its own under the shell's assets. It
// holds only config, so nothing is read for it: Lockdown, PAGES and Fugue
// have no say.
import type { SiteConfig } from "../../domain/config.ts";
import { PICTURE, PICTURE_LINE } from "../../domain/head.ts";
import { assetHeaders } from "../../domain/headers.ts";
import type { PageAssets } from "../../domain/home.ts";
import { pictureOf } from "../../domain/picture/layout.ts";
import { SITE_PICTURE_PATH } from "../../domain/routes.ts";
import { PAGE_ASSETS } from "../assets.ts";
import { type DrawnPicture, pictureAsk, pictured, sendPicture } from "./file.ts";

const known = new WeakMap<SiteConfig, DrawnPicture | null>();

/** The site's own picture, or null when its name can't be drawn. */
export async function sitePicture(config: SiteConfig): Promise<DrawnPicture | null> {
  const before = known.get(config);
  if (before !== undefined) return before;
  const layout = pictureOf({ title: config.siteName, host: new URL(config.origin).host, small: PICTURE_LINE });
  const picture = layout === null ? null : await pictured(layout);
  known.set(config, picture);
  return picture;
}

/** The shell's assets as the site's pages name them: with its own picture, or the one without a name when there is none. */
export async function siteAssets(config: SiteConfig): Promise<PageAssets> {
  const picture = await sitePicture(config);
  return picture === null ? PAGE_ASSETS : { ...PAGE_ASSETS, picture: { href: `${SITE_PICTURE_PATH}?v=${picture.version}`, alt: picture.layout.alt } };
}

/** The answer at the picture's address, or null for the site's ordinary 404 when its name can't be drawn. */
export async function serveSitePicture(request: Request, config: SiteConfig, environment: string, waitUntil: (p: Promise<unknown>) => void = () => undefined): Promise<Response | null> {
  const picture = await sitePicture(config);
  if (picture === null) return null;
  const { status, etag, file } = await sendPicture(picture, pictureAsk(request), { environment, origin: config.origin, waitUntil });
  return new Response(file as Uint8Array<ArrayBuffer> | null, { status, headers: { ...assetHeaders(PICTURE.type, config.hsts), etag } });
}
