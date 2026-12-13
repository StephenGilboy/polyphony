// The Home page and its Markdown twin (acceptance 1, 2, 4, 5, 15, 16;
// security 2), from one page model, rendered by pure functions (D-80, D-86).
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import { describe, expect, it } from "vitest";
import type { SiteConfig } from "../../src/domain/config.ts";
import { CHAT, CONNECT_PAGE, homePage } from "../../src/domain/home.ts";
import { ACCENTS } from "../../src/domain/pages.ts";
import { renderHtml } from "../../src/domain/render-html.ts";
import { renderMarkdown } from "../../src/domain/render-markdown.ts";
import { homeSamples } from "../fixtures/a11y-site.ts";
import { FAKE_ASSETS, HOSTILE, sampleConfig } from "../fixtures/site.ts";
import { hostileStrings } from "./generate.ts";

const HEADINGS = ["Connect your agent", "Add it to your agent", "What your agent can ask", "How the lockdown works", "Elsewhere on this site", "About this site"];

const page = (over: Partial<SiteConfig> = {}, flags?: { connectPage: boolean; chat: boolean }) => homePage(sampleConfig(over), FAKE_ASSETS, flags);
const textOf = (h: string) => h.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
const htmlHeadings = (h: string) => [...h.matchAll(/<h([12])[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => `${m[1]}:${textOf(m[2] ?? "")}`);
const mdHeadings = (m: string) => [...m.matchAll(/^(#{1,2}) (.*)$/gm)].map((x) => `${x[1]?.length}:${(x[2] ?? "").replace(/\\(.)/g, "$1")}`);
/** The HTML between a heading's start and the next h2 (or the end). */
const sectionOf = (h: string, heading: string) => {
  const start = h.indexOf(`>${heading}</h2>`);
  const next = h.indexOf("<h2", start + 1);
  return h.slice(start, next < 0 ? undefined : next);
};

describe("given a visitor opens /", () => {
  const html = renderHtml(page());

  it("then the page leads with what this is, then the MCP URL with the chat beside it, how to add it, what to ask and the lockdown, in that order (D-80)", () => {
    expect(htmlHeadings(html)).toEqual(["1:Example Site", ...HEADINGS.map((h) => `2:${h}`)]);
    const intro = html.slice(html.indexOf("<h1"), html.indexOf("<h2"));
    expect(intro).toContain("A personal MCP server: ask your AI agent about Example Owner&#39;s work.");
    expect(intro).toMatch(/Example Owner/);
    const connect = sectionOf(html, "Connect your agent");
    expect(connect).toContain("https://example.com/mcp");
    expect(connect).toMatch(/No agent\?/);
    expect(connect).toMatch(/chat/i);
    expect(connect).toMatch(/install/i);
    const lockdown = sectionOf(html, "How the lockdown works");
    for (const w of ["Scopes", "expir", "revoke", "Last used"]) expect(lockdown).toMatch(new RegExp(w, "i"));
    // FER-0005 PR 4b: where a person sees and revokes their own Grants, a plain link to Fermata's page (D-87).
    expect(lockdown).toContain('<p><a href="https://example.com/oauth/grants">Your connections</a>: see each one and revoke it.</p>');
  });

  it("then the title names the page and contains its h1", () => {
    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "";
    expect(title).toContain("Example Site");
    expect(title).not.toBe("Example Site");
  });

  it("then the copy button's confirmation goes to a polite status region, and type is in rem", () => {
    expect(html).toMatch(/<button[^>]*id="copy-url"[^>]*>/);
    expect(html).toMatch(/<p[^>]*id="copy-status"[^>]*role="status"[^>]*><\/p>/);
    expect(html).not.toContain("aria-live=\"assertive\"");
    expect(html).not.toMatch(/style=/);
  });

  it("then until the connection and chat pages exist, the chat offer is text in the same place and nothing links to them (FU-482)", () => {
    expect(CONNECT_PAGE).toBe(false);
    expect(CHAT).toBe(false);
    expect(html).not.toMatch(/href="\/(connect|chat)"/);
    expect(sectionOf(html, "Connect your agent")).toMatch(/No agent\?/);
  });

  it("then once they exist, the chat offer links to /chat beside the URL and the lockdown section links to /connect", () => {
    const on = renderHtml(page({}, { connectPage: true, chat: true }));
    expect(sectionOf(on, "Connect your agent")).toContain('href="/chat"');
    expect(sectionOf(on, "How the lockdown works")).toContain('href="/connect"');
    const md = renderMarkdown(page({}, { connectPage: true, chat: true }));
    expect(md).toContain("](/chat)");
    expect(md).toContain("](/connect)");
  });

  it("then with no links configured there is no Elsewhere section", () => {
    const none = renderHtml(page({ links: [] }));
    expect(htmlHeadings(none)).not.toContain("2:Elsewhere on this site");
    expect(mdHeadings(renderMarkdown(page({ links: [] })))).not.toContain("2:Elsewhere on this site");
  });

  it("then the accent picker offers the fixed set, the default first (D-88)", () => {
    const picks = [...html.matchAll(/data-accent-choice="([a-z]+)"/g)].map((m) => m[1]);
    expect(picks).toEqual([...ACCENTS]);
    expect(ACCENTS[0]).toBe("indigo");
  });
});

describe("given JavaScript is off (acceptance 4)", () => {
  const html = renderHtml(page());
  const withoutScripts = html.replace(/<script[^>]*><\/script>/g, "");

  it("then the MCP URL is selectable text in a code block, and only the copy button and the accent picker are hidden", () => {
    expect(withoutScripts).toMatch(/<pre[^>]*><code[^>]*id="mcp-url"[^>]*>https:\/\/example\.com\/mcp<\/code><\/pre>/);
    expect(withoutScripts).toMatch(/<button[^>]*id="copy-url"[^>]*\bhidden\b/);
    expect(withoutScripts).toMatch(/id="accent-picker"[^>]*\bhidden\b/);
    const hidden = [...withoutScripts.matchAll(/<[a-z]+[^>]*\bhidden\b[^>]*>/g)].map((m) => m[0]);
    expect(hidden).toHaveLength(2);
  });

  it("then every section and the chat offer are there, and nothing sits in a noscript", () => {
    expect(htmlHeadings(withoutScripts)).toEqual(htmlHeadings(html));
    expect(withoutScripts).not.toContain("<noscript");
    expect(withoutScripts).toMatch(/No agent\?/);
  });

  it("then the scripts are external, with SRI, and the accent script runs before first paint", () => {
    const scripts = [...html.matchAll(/<script([^>]*)><\/script>/g)].map((m) => m[1] ?? "");
    expect(scripts).toHaveLength(2);
    expect(scripts[0]).toContain('src="/connect/assets/accent.js"');
    expect(scripts[0]).toContain('integrity="sha384-accent"');
    expect(scripts[0]).not.toMatch(/defer|async|module/);
    expect(scripts[1]).toContain('src="/connect/assets/page.js"');
    expect(scripts[1]).toContain('type="module"');
    expect(html).toContain('<link rel="stylesheet" href="/connect/assets/tokens.css" integrity="sha384-tokens">');
    expect(html).toContain('<link rel="stylesheet" href="/connect/assets/overture.css" integrity="sha384-site">');
    expect(html.indexOf("tokens.css")).toBeLessThan(html.indexOf("accent.js"));
  });
});

describe("given the Markdown twin (acceptance 2, 16)", () => {
  it("then it has the HTML's headings in the same order", () => {
    const model = page();
    expect(mdHeadings(renderMarkdown(model))).toEqual(htmlHeadings(renderHtml(model)));
  });

  it("then it says the same things: the MCP URL, the description, every example and every link", () => {
    const model = page();
    const md = renderMarkdown(model);
    const html = renderHtml(model);
    for (const fact of ["https://example.com/mcp", ...model.examples]) {
      expect(md).toContain(fact.replace(/([?'])/g, "$1"));
      expect(textOf(html)).toContain(fact);
    }
    expect(md).toContain("[Blog](https://example.com/blog)");
    expect(html).toContain('href="https://example.com/blog"');
    expect(md).toMatch(/```\nhttps:\/\/example\.com\/mcp\n```/);
    for (const w of ["Scopes", "Last used", "No agent?"]) expect(md).toContain(w);
  });

  it("then it holds no HTML and no script", () => {
    const md = renderMarkdown(page());
    expect(md).not.toMatch(/<[a-z!/]/i);
  });
});

describe("security: given config values with markup or a non-https link (security 2)", () => {
  const tags = (h: string) => (h.match(/<[a-zA-Z!/]/g) ?? []).length;
  const hrefs = (h: string) => (h.match(/href=/g) ?? []).length;
  const mdLinks = (m: string) => (m.match(/\]\(/g) ?? []).length;
  const lines = (m: string) => m.split("\n").length;

  const hostileConfig = (s: string): Partial<SiteConfig> => ({
    siteName: s,
    ownerName: s,
    description: s,
    examples: [s, s],
    links: [{ label: s, href: "https://example.com/ok" }],
  });
  const benign = page(hostileConfig("plain"));

  it("then every string renders as text: no new element, attribute, link or Markdown line", () => {
    for (const s of [...HOSTILE, ...hostileStrings(300)]) {
      const model = page(hostileConfig(s));
      const html = renderHtml(model);
      const md = renderMarkdown(model);
      expect(tags(html), s).toBe(tags(renderHtml(benign)));
      expect(hrefs(html), s).toBe(hrefs(renderHtml(benign)));
      expect(mdLinks(md), s).toBe(mdLinks(renderMarkdown(benign)));
      expect(lines(md), s).toBe(lines(renderMarkdown(benign)));
      expect(html).not.toMatch(/<script>alert|<img|javascript:alert\(1\)"/);
    }
  });

  it("then a link that isn't https is shown as its label, not live, in both", () => {
    for (const href of ["http://example.com/old", "javascript:alert(1)", "data:text/html,x", "/local"]) {
      const model = page({ links: [{ label: "Old place", href }] });
      const html = renderHtml(model);
      const md = renderMarkdown(model);
      expect(html).toContain("Old place");
      expect(html).not.toContain(`href="${href}"`);
      expect(md).toContain("Old place");
      expect(md).not.toContain(`](${href})`);
    }
  });
});

describe("given every sample page model (D-121 layer 1)", () => {
  it("then the markup check finds nothing", async () => {
    for (const model of homeSamples) expect(await checkMarkup(renderHtml(model))).toEqual([]);
  });
});
