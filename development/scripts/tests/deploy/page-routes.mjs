// The stub site's answers for Overture's pages and their Markdown twins on
// https://example.net, as JSON routes without the brackets: each with the
// tags, or the Link header, that production.page-heads reads, and their
// picture (OVT-0016).
// `/` comes from a home Page (OVT-0017 PR 4), and /chat has a real (non-test)
// sitekey and the chat CSP (OVT-0007 PR 4).
import { PAGES, TWINS } from "../../../live/overture/head.mjs";
import { PICTURE_FILE, PICTURE_PATH, headFor, linkFor } from "../live/unit/page-head.mjs";

const HOST = "example.net";
const MORE = {
  "/": { headers: { "polyphony-home-source": "page" } },
  "/index.md": { headers: { "polyphony-home-source": "page" } },
  "/chat": { body: '<textarea id="chat-question"></textarea><div data-sitekey="0x4AAAAAAAstubbed-real"></div>', headers: { "content-security-policy": "default-src 'none'; script-src 'self' https://challenges.cloudflare.com" } },
};
const routes = [...PAGES, ...Object.keys(TWINS)].map((path) => ({
  url: `^https://${HOST}${path}`.replaceAll(".", "\\.") + "(\\?.*)?$",
  raw: true,
  body: `${PAGES.includes(path) ? headFor(HOST, path) : "# A page\n"}${MORE[path]?.body ?? ""}`,
  headers: { "content-type": PAGES.includes(path) ? "text/html" : "text/markdown", "x-content-type-options": "nosniff", ...linkFor(HOST, path), ...MORE[path]?.headers },
}));
routes.push({ url: `^https://${HOST}${PICTURE_PATH}`.replaceAll(".", "\\.") + "(\\?v=1)?$", base64: PICTURE_FILE.toString("base64"), headers: { "content-type": "image/png", "x-content-type-options": "nosniff" } });
process.stdout.write(JSON.stringify(routes).slice(1, -1));
