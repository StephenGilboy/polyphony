// What each page tells search engines and link previews (OVT-0016): one
// canonical address on this host, the Open Graph tags, and a description
// wherever the page shows an opening paragraph. Each page names a picture on
// this host, which answers as a PNG of the size the page gives. The site's
// own picture, with its name, answers at its bare address too, or is a 404
// where no page names it: a name the letters can't draw. Each twin names its
// page. Once /posts is open, the list and its newest Post are read too, and
// the Post says that it is an article, with its dates and structured data,
// which name a picture only if it is the Post's own; while /posts is a 404,
// neither is read.
// Read-only, on staging and production. The result never says what a tag
// held. overture.test.mjs holds the shapes to what Overture's renderer writes.
import { fail, pass } from "../fermata/scenarios.mjs";

export const PAGES = ["/", "/chat", "/privacy", "/terms"];
export const TWINS = { "/index.md": "/", "/privacy.md": "/privacy", "/terms.md": "/terms" };
const PROPERTIES = ["title", "type", "url", "site_name", "image", "image:type", "image:width", "image:height", "image:alt"];
/** The address of the site's own picture, which the pages name with its version. */
export const SITE_PICTURE = "/connect/assets/site-preview.png";
const PNG = "89504e470d0a1a0a";

const contents = (head, attribute, name) => [...head.matchAll(new RegExp(`<meta ${attribute}="${name}" content="([^"]*)">`, "g"))].map((m) => m[1]);

/** The address of the picture a page names, or null for none on the page's own host. */
export function pictureIn(body, address) {
  const [named = ""] = contents(body.split("</head>")[0], "property", "og:image");
  return URL.canParse(named) && new URL(named).origin === new URL(address).origin ? named : null;
}

/** What is wrong with a picture's answer, by the size and type the page gave. */
export function readPicture(res, body) {
  if (res.status !== 200) return `status ${res.status}`;
  const head = body.split("</head>")[0];
  const [type, width, height] = ["type", "width", "height"].map((p) => contents(head, "property", `og:image:${p}`)[0]);
  if (type !== "image/png" || res.header("content-type") !== type) return "another type than image/png";
  const file = Buffer.from(res.bytes);
  if (file.length < 24 || file.subarray(0, 8).toString("hex") !== PNG) return "a file that isn't a PNG";
  return width === "1200" && height === "630" && file.readUInt32BE(16) === 1200 && file.readUInt32BE(20) === 630 ? null : "a size that isn't 1200 by 630";
}

/** What is wrong with one page's head, in fixed words. */
export function readHead(body, address) {
  const head = body.split("</head>")[0];
  const bad = [];
  const canonical = [...head.matchAll(/<link rel="canonical" href="([^"]*)">/g)].map((m) => m[1]);
  if (canonical.length !== 1) bad.push(`${canonical.length} canonical addresses`);
  else if (canonical[0] !== address) bad.push("a canonical address that isn't its own");
  for (const property of PROPERTIES) {
    const values = contents(head, "property", `og:${property}`);
    if (values.length !== 1 || values[0] === "") bad.push(`no single og:${property}`);
    else if (property === "url" && values[0] !== address) bad.push("an og:url that isn't its own address");
  }
  if (pictureIn(body, address) === null) bad.push("no picture on its own host");
  const descriptions = contents(head, "name", "description");
  // The opening paragraph shows as the lead under the h1; a Panel can have a lead of its own further down.
  const wanted = (body.split("<h1>")[1] ?? "").split("<h2")[0].includes('<p class="lead">') ? 1 : 0;
  if (descriptions.length !== wanted || descriptions.includes("")) bad.push(`${descriptions.length} descriptions, not ${wanted}`);
  return bad;
}

/** What is wrong with what a Post's head has beside every page's. */
function readArticle(body, address) {
  const head = body.split("</head>")[0];
  const bad = contents(head, "property", "og:type").join() === "article" ? [] : ["another type than article"];
  for (const name of ["published_time", "modified_time"]) if (contents(head, "property", `article:${name}`).length !== 1) bad.push(`no single article:${name}`);
  const blocks = [...head.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)].map((m) => m[1]);
  let data = null;
  try {
    if (blocks.length === 1) data = JSON.parse(blocks[0]);
  } catch {
    // Not JSON: no data.
  }
  if (data?.["@type"] !== "BlogPosting" || data.url !== address) bad.push("no structured data of its own");
  // At the Post's own address with .png, unless its title has a letter that can't be drawn: then the page names the site's.
  const picture = pictureIn(body, address);
  const own = picture !== null && picture.split("?")[0] === `${address}.png` ? picture : undefined;
  if (data !== null && data.image !== own) bad.push("structured data with another picture than the post's own");
  return bad;
}

/** The newest Post's path on the list, or null while it lists none. */
const newestOn = (list) => /<h2><a class="alone" href="(\/posts\/[a-z0-9-]+)">/.exec(list)?.[1] ?? null;

/** Asks for every page and twin with `options` (Access on staging). */
export async function checkHeads(ctx, options = {}) {
  const bad = [];
  const pictures = new Map();
  // The blog's two pages, while they are open. No result names a Post.
  const list = await ctx.http.request(ctx.url("/posts"), options);
  const newest = list.status === 200 ? newestOn(list.body) : null;
  const pages = [...PAGES.map((path) => [path, path]), ...(list.status === 404 ? [] : [["/posts", "/posts"]]), ...(newest === null ? [] : [[newest, "the newest post"]])];
  for (const [path, name] of pages) {
    const res = path === "/posts" ? list : await ctx.http.request(ctx.url(path), options);
    const problems = res.status === 200 ? [...readHead(res.body, ctx.url(path)), ...(path === newest ? readArticle(res.body, ctx.url(path)) : [])] : [`status ${res.status}`];
    if (problems.length > 0) bad.push(`${name} came with ${problems.join(", ")}`);
    const picture = res.status === 200 ? pictureIn(res.body, ctx.url(path)) : null;
    if (picture !== null && !pictures.has(picture)) pictures.set(picture, { path: name, body: res.body });
  }
  for (const [picture, { path, body }] of pictures) {
    const wrong = readPicture(await ctx.http.request(picture, { ...options, bytes: true }), body);
    if (wrong !== null) bad.push(`the picture ${path} names came with ${wrong}`);
  }
  if (pictures.size > 0) {
    const [, page] = [...pictures].find(([picture]) => new URL(picture).pathname === SITE_PICTURE) ?? [];
    const res = await ctx.http.request(ctx.url(SITE_PICTURE), { ...options, bytes: true });
    const wrong = page === undefined ? (res.status === 404 ? null : `status ${res.status}, though no page names it`) : readPicture(res, page.body);
    if (wrong !== null) bad.push(`the site's own picture came with ${wrong}`);
  }
  for (const [twin, path] of Object.entries(TWINS)) {
    const res = await ctx.http.request(ctx.url(twin), options);
    if (res.status !== 200) bad.push(`${twin} came with status ${res.status}`);
    else if (res.header("link") !== `<${ctx.url(path)}>; rel="canonical"`) bad.push(`${twin} doesn't name its page as canonical`);
  }
  return bad.length > 0 ? fail(bad.join("; ")) : pass(`${pages.length} pages name their own address, say what they are and show a picture; ${Object.keys(TWINS).length} twins name their page`);
}
