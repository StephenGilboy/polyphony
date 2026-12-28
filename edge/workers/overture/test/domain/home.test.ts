// The Home page and its Markdown twin (acceptance 1, 2, 4, 5, 15, 16;
// security 2), from one page model, rendered by pure functions (D-80, D-86).
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import { describe, expect, it } from "vitest";
import type { SpineFlags } from "../../src/domain/compose/spine.ts";
import type { SiteConfig } from "../../src/domain/config.ts";
import { CONNECT_PAGE, STATUS_PAGE, homePage } from "../../src/domain/home.ts";
import { ACCENTS } from "../../src/domain/pages.ts";
import { renderHtml } from "../../src/domain/render-html.ts";
import { renderMarkdown } from "../../src/domain/render-markdown.ts";
import { homeSamples } from "../fixtures/a11y-site.ts";
import { FAKE_ASSETS, HOSTILE, sampleConfig } from "../fixtures/site.ts";
import { hostileStrings } from "./generate.ts";

const HEADINGS = ["Connect your AI app", "Then ask", "About this site"];

const page = (over: Partial<SiteConfig> = {}, flags?: SpineFlags) => homePage(sampleConfig(over), FAKE_ASSETS, flags);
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

  it("then the page leads with what this is, then the MCP URL with how to add it and the chat beside it, then what to ask, in that order, with no lockdown section (D-80, D-369)", () => {
    expect(htmlHeadings(html)).toEqual(["1:Example Site", ...HEADINGS.map((h) => `2:${h}`)]);
    const intro = html.slice(html.indexOf("<h1"), html.indexOf("<h2"));
    expect(intro).toContain("A personal MCP server: ask your AI agent about Example Owner&#39;s work.");
    const connect = sectionOf(html, "Connect your AI app");
    expect(connect).toContain("https://example.com/mcp");
    expect(connect).toMatch(/<ol class="steps">/);
    expect(connect).toMatch(/No AI app\?/);
    expect(connect).toMatch(/chat/i);
    expect(connect).toMatch(/install/i);
    expect(html).not.toMatch(/lockdown/i);
  });

  it("then each thing is said once: the site's name only as the h1, the description as the only intro line, and the URL once (FU-748)", () => {
    const body = html.slice(html.indexOf("<body"));
    expect(body.match(/Example Site/g)).toHaveLength(1);
    expect(body).not.toContain('class="site-header"');
    const intro = html.slice(html.indexOf("<h1"), html.indexOf("<h2"));
    expect(intro.match(/<p\b/g)).toHaveLength(1);
    expect(body.match(/https:\/\/example\.com\/mcp/g)).toHaveLength(1);
    expect(textOf(body)).not.toMatch(/Add it to your agent|What your agent can ask|Add this MCP URL/);
  });

  it("then the intro and the connect panel open the page side by side, and the configured links sit under the intro, not in the footer (FU-748)", () => {
    const hero = html.slice(html.indexOf('<div class="hero">'), html.indexOf("Then ask"));
    expect(hero).toContain("<h1");
    expect(hero).toContain('class="panel"');
    const intro = html.slice(html.indexOf('<div class="intro">'), html.indexOf('class="panel"'));
    expect(intro).toContain('<nav class="links" aria-label="Elsewhere">');
    expect(intro).toContain('href="https://example.com/blog"');
    const footer = html.slice(html.indexOf("<footer"));
    expect(footer).not.toContain("https://example.com/blog");
  });

  it("then each example question has its own Copy button, described by the question, and one polite status region says what happened", () => {
    const ask = sectionOf(html, "Then ask");
    const model = page();
    model.examples.forEach((q, i) => {
      const id = `question-${i + 1}`;
      expect(ask).toContain(`<span id="${id}">`);
      expect(ask).toMatch(new RegExp(`<button class="copy-question" type="button" data-copy-from="${id}" aria-describedby="${id}" hidden>Copy</button>`));
    });
    expect(ask.match(/role="status"/g)).toHaveLength(1);
  });

  it("then the browser's title is the site's name, as its h1 is (OVT-0017)", () => {
    expect(/<title>([^<]*)<\/title>/.exec(html)?.[1]).toBe("Example Site");
  });

  it("then the connect section says what to do for someone who has never heard of MCP: what it is comes first, and no step needs the word (D-455)", () => {
    for (const s of [sectionOf(html, "Connect your AI app"), renderMarkdown(page())]) {
      const said = textOf(s);
      expect(said.indexOf("Ask from an app you already use, such as Claude. It connects through MCP, a standard way for AI apps to use other services.")).toBeLessThan(said.indexOf("https://example.com/mcp"));
      expect(said).toContain("It connects through MCP, a standard way for AI apps to use other services.");
    }
    expect(textOf(html.slice(html.indexOf("<main")))).not.toMatch(/MCP URL|MCP server with|your agent's|when your agent/);
  });

  it("then the copy button's confirmation goes to a polite status region, and type is in rem", () => {
    expect(html).toMatch(/<button[^>]*id="copy-url"[^>]*>/);
    expect(html).toMatch(/<p[^>]*id="copy-status"[^>]*role="status"[^>]*><\/p>/);
    expect(html).not.toContain("aria-live=\"assertive\"");
    expect(html).not.toMatch(/style=/);
  });

  it("then the chat offer links to /chat, and until the connection and status pages exist nothing links to them (FU-482)", () => {
    expect([CONNECT_PAGE, STATUS_PAGE]).toEqual([false, false]);
    expect(sectionOf(html, "Connect your AI app")).toContain('href="/chat"');
    expect(html).not.toMatch(/href="\/(connect|status)"/);
  });

  it("then once they exist, the steps link to /connect and the footer to /status, in both", () => {
    const on = renderHtml(page({}, { connectPage: true, statusPage: true, postsPage: false }));
    expect(sectionOf(on, "Connect your AI app")).toContain('href="/connect"');
    expect(sectionOf(on, "About this site")).toContain('href="/status"');
    const md = renderMarkdown(page({}, { connectPage: true, statusPage: true, postsPage: false }));
    expect(md).toContain("](/connect)");
    expect(md).toContain("](/status)");
  });

  it("then with no links configured there is no links list", () => {
    const none = renderHtml(page({ links: [] }));
    expect(none).not.toContain('class="links"');
    expect(renderMarkdown(page({ links: [] }))).not.toContain("https://example.com/blog");
  });

  it("then the accent picker offers the fixed set, the default first, each a dot of its colour named for readers (D-88, FU-748)", () => {
    const picks = [...html.matchAll(/data-accent-choice="([a-z]+)"/g)].map((m) => m[1]);
    expect(picks).toEqual([...ACCENTS]);
    expect(ACCENTS[0]).toBe("indigo");
    for (const a of ACCENTS) expect(html).toContain(`<span class="swatch swatch-${a}"></span><span class="visually-hidden">${a.charAt(0).toUpperCase() + a.slice(1)}</span>`);
  });

  it("then the footer is one line: its heading is there for readers but not shown", () => {
    const footer = html.slice(html.indexOf("<footer"));
    expect(footer).toContain('<footer class="site-footer home">');
    expect(footer).toContain('<h2 id="about-site" class="visually-hidden">About this site</h2>');
  });
});

describe("given JavaScript is off (acceptance 4)", () => {
  const html = renderHtml(page());
  const withoutScripts = html.replace(/<script[^>]*><\/script>/g, "");

  it("then the MCP URL and the questions are selectable text, and only the copy buttons and the accent picker are hidden", () => {
    expect(withoutScripts).toMatch(/<pre[^>]*><code[^>]*id="mcp-url"[^>]*>https:\/\/example\.com\/mcp<\/code><\/pre>/);
    expect(withoutScripts).toMatch(/<button[^>]*id="copy-url"[^>]*\bhidden\b/);
    expect(withoutScripts).toMatch(/id="accent-picker"[^>]*\bhidden\b/);
    const hidden = [...withoutScripts.matchAll(/<[a-z]+[^>]*\shidden[\s>][^>]*>?/g)].map((m) => m[0]);
    const questions = page().examples.length;
    expect(hidden).toHaveLength(2 + questions);
    expect(hidden.filter((h) => h.includes('class="copy-question"'))).toHaveLength(questions);
  });

  it("then every section and the chat offer are there, and nothing sits in a noscript", () => {
    expect(htmlHeadings(withoutScripts)).toEqual(htmlHeadings(html));
    expect(withoutScripts).not.toContain("<noscript");
    expect(withoutScripts).toMatch(/No AI app\?/);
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
    expect(md).toContain("No AI app?");
    expect(md).not.toMatch(/lockdown/i);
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
      expect(html).not.toMatch(/<script>alert|<img|(?:href|src)="javascript:/);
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
