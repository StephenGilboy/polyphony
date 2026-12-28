// The head tags of a page and the Link header of a twin, for the in-process
// sites these tests check (OVT-0016): written by Overture's own renderer.
import { readFileSync } from "node:fs";
import { TWINS } from "../../../../live/overture/head.mjs";
import { headTags } from "../../../../../edge/workers/overture/src/domain/head.ts";
import { canonicalLink } from "../../../../../edge/workers/overture/src/domain/headers.ts";

export const PICTURE_PATH = "/connect/assets/preview.png";
/** The file Overture serves there. */
export const PICTURE_FILE = readFileSync(new URL(`../../../../../edge/workers/overture/public${PICTURE_PATH}`, import.meta.url));
export const pictureAnswer = (headers = {}) => new Response(PICTURE_FILE, { status: 200, headers: { "content-type": "image/png", ...headers } });

export const headFor = (host, path) => `<head>\n${headTags({ title: "A page", siteName: "Example Site", description: null, address: `https://${host}${path}`, picture: { address: `https://${host}${PICTURE_PATH}?v=1`, alt: "A picture" }, links: [], website: null })}</head>`;
/** A twin's own header; none for any other path. */
export const linkFor = (host, path) => (Object.hasOwn(TWINS, path) ? canonicalLink("markdown", `https://${host}${TWINS[path]}`) : {});
