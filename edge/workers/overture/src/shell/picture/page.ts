// A Post's or Page's own picture (OVT-0016), from the page as it goes out:
// there is one only where that page shows its title, so whatever closes the
// page closes its picture.
import type { ComposedPage } from "../../domain/compose/page.ts";
import { PICTURE } from "../../domain/head.ts";
import { pictureHeaders, pictureUnavailableHeaders } from "../../domain/headers.ts";
import type { PageView } from "../../domain/home.ts";
import { pictureOf } from "../../domain/picture/layout.ts";
import { type DrawnPicture, type PictureAsk, type PictureStore, type SentPicture, pictured, sendPicture } from "./file.ts";

/** The picture with the page's own title, or null when it shows none or its letters can't be drawn. Nothing is drawn yet. */
export async function ownPicture({ origin, pictured: words }: PageView): Promise<DrawnPicture | null> {
  const layout = words === undefined ? null : pictureOf({ ...words, host: new URL(origin).host });
  return layout === null ? null : pictured(layout);
}

export interface PagePicture {
  readonly status: number;
  readonly file: Uint8Array | null;
  readonly headers: Record<string, string>;
  readonly how: SentPicture["how"];
}

/** The answer at the picture's address for that page, or null for the site's ordinary 404. A 503 has no body: it says no more than its status. */
export async function servePagePicture(page: Extract<ComposedPage, { view: unknown }>, ask: PictureAsk, hsts: boolean, retrySecs: number, store: PictureStore): Promise<PagePicture | null> {
  if (page.status === 503) return { status: 503, file: null, headers: pictureUnavailableHeaders(hsts, retrySecs), how: "unsent" };
  const picture = await ownPicture(page.view);
  if (picture === null) return null;
  const { status, etag, file, how } = await sendPicture(picture, ask, store);
  return { status, file, headers: pictureHeaders(PICTURE.type, hsts, page, etag), how };
}
