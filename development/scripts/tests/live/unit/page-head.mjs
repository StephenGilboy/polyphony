// The head tags of a page and the Link header of a twin, for the in-process
// sites these tests check (OVT-0016): written by Overture's own renderer.
import { TWINS } from "../../../../live/overture/head.mjs";
import { headTags } from "../../../../../edge/workers/overture/src/domain/head.ts";
import { canonicalLink } from "../../../../../edge/workers/overture/src/domain/headers.ts";

export const headFor = (host, path) => `<head>\n${headTags({ title: "A page", siteName: "Example Site", description: null, address: `https://${host}${path}`, links: [], website: null })}</head>`;
/** A twin's own header; none for any other path. */
export const linkFor = (host, path) => (Object.hasOwn(TWINS, path) ? canonicalLink("markdown", `https://${host}${TWINS[path]}`) : {});
