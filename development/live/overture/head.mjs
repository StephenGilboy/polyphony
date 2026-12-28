// What each page tells search engines and link previews (OVT-0016): one
// canonical address on this host, the Open Graph tags, and a description
// wherever the page shows an opening paragraph. Each twin names its page.
// Read-only, on staging and production. The result never says what a tag
// held. overture.test.mjs holds the shapes to what Overture's renderer writes.
import { fail, pass } from "../fermata/scenarios.mjs";

export const PAGES = ["/", "/chat", "/privacy", "/terms"];
export const TWINS = { "/index.md": "/", "/privacy.md": "/privacy", "/terms.md": "/terms" };
const PROPERTIES = ["title", "type", "url", "site_name"];

const contents = (head, attribute, name) => [...head.matchAll(new RegExp(`<meta ${attribute}="${name}" content="([^"]*)">`, "g"))].map((m) => m[1]);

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
  const descriptions = contents(head, "name", "description");
  // The opening paragraph shows as the lead under the h1; a Panel can have a lead of its own further down.
  const wanted = (body.split("<h1>")[1] ?? "").split("<h2")[0].includes('<p class="lead">') ? 1 : 0;
  if (descriptions.length !== wanted || descriptions.includes("")) bad.push(`${descriptions.length} descriptions, not ${wanted}`);
  return bad;
}

/** Asks for every page and twin with `options` (Access on staging). */
export async function checkHeads(ctx, options = {}) {
  const bad = [];
  for (const path of PAGES) {
    const res = await ctx.http.request(ctx.url(path), options);
    const problems = res.status === 200 ? readHead(res.body, ctx.url(path)) : [`status ${res.status}`];
    if (problems.length > 0) bad.push(`${path} came with ${problems.join(", ")}`);
  }
  for (const [twin, path] of Object.entries(TWINS)) {
    const res = await ctx.http.request(ctx.url(twin), options);
    if (res.status !== 200) bad.push(`${twin} came with status ${res.status}`);
    else if (res.header("link") !== `<${ctx.url(path)}>; rel="canonical"`) bad.push(`${twin} doesn't name its page as canonical`);
  }
  return bad.length > 0 ? fail(bad.join("; ")) : pass(`${PAGES.length} pages name their own address and say what they are; ${Object.keys(TWINS).length} twins name their page`);
}
