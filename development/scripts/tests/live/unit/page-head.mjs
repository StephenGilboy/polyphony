// The head tags of a page and the Link header of a twin, for the in-process
// sites these tests check (OVT-0016): written by Overture's own renderer.
import { readFileSync } from "node:fs";
import { SITE_PICTURE, TWINS } from "../../../../live/overture/head.mjs";
import { headTags } from "../../../../../edge/workers/overture/src/domain/head.ts";
import { canonicalLink } from "../../../../../edge/workers/overture/src/domain/headers.ts";

/** The site's own picture (PR 4a), which the pages name. */
export const PICTURE_PATH = SITE_PICTURE;
/** Any picture of the right size: the file in the repository. */
export const PICTURE_FILE = readFileSync(new URL(`../../../../../edge/workers/overture/public/connect/assets/preview.png`, import.meta.url));
export const pictureAnswer = (headers = {}) => new Response(PICTURE_FILE, { status: 200, headers: { "content-type": "image/png", ...headers } });

/** What a Post's head has beside every page's (PR 3). */
const ARTICLE = { headline: "A post", author: "Example Owner", published: "2026-12-12T09:30:00Z", updated: "2026-12-14T10:00:00Z" };
export const headFor = (host, path) => `<head>\n${headTags({ title: "A page", siteName: "Example Site", description: null, address: `https://${host}${path}`, picture: { address: `https://${host}${PICTURE_PATH}?v=1`, alt: "A picture" }, links: [], website: null, article: path.startsWith("/posts/") ? { ...ARTICLE, home: `https://${host}/` } : null })}</head>`;
/** A twin's own header; none for any other path. */
export const linkFor = (host, path) => (Object.hasOwn(TWINS, path) ? canonicalLink("markdown", `https://${host}${TWINS[path]}`) : {});
