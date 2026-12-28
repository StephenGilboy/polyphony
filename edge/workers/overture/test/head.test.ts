// OVT-0016 PR 1 through the Worker, as env.staging configures it: every
// page's address comes from the site config, and errors carry no tag.
import { describe, expect, it } from "vitest";
import { get } from "./helpers.ts";

const ORIGIN = "https://staging.example.com";
const PAGES = ["/", "/chat", "/privacy", "/terms"];
const TWINS = { "/index.md": "/", "/privacy.md": "/privacy", "/terms.md": "/terms" };
const TAG = /canonical|property="og:|name="description"|twitter:|ld\+json/;

describe("given a preview service or a crawler on a public page", () => {
  it.each(PAGES)("then %s has one title, one description, one canonical address and one of each Open Graph tag", async (path) => {
    const r = await get(path);
    expect([r.status, r.headers.get("link")]).toEqual([200, null]);
    const head = (await r.text()).split("</head>")[0] ?? "";
    expect(head.match(/<title>[^<]+<\/title>/g)).toHaveLength(1);
    expect([...head.matchAll(/<link rel="canonical" href="([^"]*)">/g)].map((m) => m[1])).toEqual([`${ORIGIN}${path}`]);
    for (const tag of ['name="description"', ...["title", "type", "url", "site_name", "description", "image", "image:type", "image:width", "image:height", "image:alt"].map((p) => `property="og:${p}"`)]) expect(head.split(`<meta ${tag} content="`), tag).toHaveLength(2);
  });

  // Which picture, and how it answers: test/site-picture.test.ts.
  it("then each gives its picture's type and size and asks for the large card, and no page's CSP is opened for it", async () => {
    for (const path of PAGES) {
      const r = await get(path);
      const head = (await r.text()).split("</head>")[0] ?? "";
      const meta = (p: string) => new RegExp(`<meta property="og:${p}" content="([^"]*)">`).exec(head)?.[1] ?? "";
      expect(["image:type", "image:width", "image:height"].map(meta)).toEqual(["image/png", "1200", "630"]);
      expect(head).toContain('<meta name="twitter:card" content="summary_large_image">');
      expect(r.headers.get("content-security-policy")).toContain("img-src 'self';");
    }
  });

  it("then / is described by the site config's sentence while it shows that", async () => {
    expect(await (await get("/")).text()).toContain('<meta name="description" content="A personal MCP server: ask your AI agent about Example Owner&#39;s work.">');
  });

  it.each(Object.entries(TWINS))("then the twin %s names %s as canonical in its Link header, and so does the page read as Markdown", async (twin, path) => {
    const wanted = `<${ORIGIN}${path}>; rel="canonical"`;
    expect((await get(twin)).headers.get("link")).toBe(wanted);
    expect((await get(path, { headers: { accept: "text/markdown" } })).headers.get("link")).toBe(wanted);
    expect((await get(twin, { method: "HEAD" })).headers.get("link")).toBe(wanted);
  });

  it("then a path nobody serves answers without any tag", async () => {
    for (const path of ["/nothing-here", "/pages/none", "/pages/none.md"]) {
      const r = await get(path);
      expect([r.status, r.headers.get("link")], path).toEqual([404, null]);
      expect(await r.text()).not.toMatch(TAG);
    }
  });
});

describe("security: given a request that names another host or carries a query", () => {
  it.each([...PAGES, ...Object.keys(TWINS)])("then nothing of it is in %s or its headers", async (path) => {
    const plain = await get(path);
    const crafted = await get(`${path}?fbclid=1&x=%22%3E%3Cscript%3E`, { base: "https://evil.example", headers: { "x-forwarded-host": "evil.example", forwarded: "host=evil.example" } });
    expect(await crafted.text()).toBe(await plain.text());
    expect([...crafted.headers]).toEqual([...plain.headers]);
    expect(JSON.stringify([...crafted.headers])).not.toMatch(/evil|fbclid/);
  });
});
