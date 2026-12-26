// The "Built here" section (FU-753): the Owner shows the work on the Home
// page, a short paragraph, a row of facts and one or two links, all from the
// site config (D-104). Left out, there is no section.
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import { describe, expect, it } from "vitest";
import { parseSiteConfig, type Showcase } from "../../src/domain/config.ts";
import { homePage } from "../../src/domain/home.ts";
import { renderHtml } from "../../src/domain/render-html.ts";
import { renderMarkdown } from "../../src/domain/render-markdown.ts";
import { FAKE_ASSETS, HOSTILE, LOCAL_MCP_URL, SAMPLE_SHOWCASE, sampleConfig, siteVars } from "../fixtures/site.ts";
import { hostileStrings } from "./generate.ts";

const vars = (showcase: unknown) => ({ ...siteVars(LOCAL_MCP_URL), SHOWCASE: typeof showcase === "string" ? showcase : JSON.stringify(showcase) });
const page = (showcase: Showcase | null) => homePage(sampleConfig({ showcase }), FAKE_ASSETS);
const textOf = (h: string) => h.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const htmlHeadings = (h: string) => [...h.matchAll(/<h([12])[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => textOf(m[2] ?? ""));
const sectionOf = (h: string) => h.slice(h.indexOf('<section class="showcase"'), h.indexOf("</section>", h.indexOf('<section class="showcase"')));

describe("given the Owner's site config has a showcase", () => {
  it("then it is read with its heading, text, facts and links", () => {
    const r = parseSiteConfig(vars(SAMPLE_SHOWCASE));
    expect(r.ok && r.config.showcase).toEqual(SAMPLE_SHOWCASE);
  });

  it("then facts and links may be left out, and mean none", () => {
    const r = parseSiteConfig(vars({ heading: "Built here", text: "Some words." }));
    expect(r.ok && r.config.showcase).toEqual({ heading: "Built here", text: "Some words.", facts: [], links: [] });
  });

  it("then left out, or empty as the deploy fills it, there is no showcase", () => {
    const { SHOWCASE: _, ...out } = siteVars(LOCAL_MCP_URL);
    const none = parseSiteConfig(out);
    expect(none.ok && none.config.showcase).toBeNull();
    const empty = parseSiteConfig(vars(""));
    expect(empty.ok && empty.config.showcase).toBeNull();
  });

  const refused: [string, unknown][] = [
    ["not JSON", "not json"],
    ["a list", [SAMPLE_SHOWCASE]],
    ["no heading", { text: "x" }],
    ["no text", { heading: "x" }],
    ["an unknown member", { ...SAMPLE_SHOWCASE, extra: 1 }],
    ["a heading too long", { heading: "h".repeat(81), text: "x" }],
    ["a text too long", { heading: "x", text: "t".repeat(401) }],
    ["a fact with no label", { heading: "x", text: "x", facts: [{ value: "1" }] }],
    ["a fact value too long", { heading: "x", text: "x", facts: [{ value: "1".repeat(13), label: "x" }] }],
    ["a fact with an extra member", { heading: "x", text: "x", facts: [{ value: "1", label: "x", note: "x" }] }],
    ["more than six facts", { heading: "x", text: "x", facts: Array.from({ length: 7 }, () => ({ value: "1", label: "x" })) }],
    ["more than three links", { heading: "x", text: "x", links: Array.from({ length: 4 }, () => ({ label: "x", href: "https://x.example" })) }],
    ["a link with no href", { heading: "x", text: "x", links: [{ label: "x" }] }],
    ["a control character", { heading: "x\u0000y", text: "x" }],
    ["a bidi control in a fact", { heading: "x", text: "x", facts: [{ value: "1", label: "a\u202eb" }] }],
  ];
  it.each(refused)("then %s is refused, naming SHOWCASE, never its value", (_, value) => {
    const r = parseSiteConfig(vars(value));
    expect(r).toEqual({ ok: false, keys: ["SHOWCASE"] });
  });
});

describe("given a visitor opens / and a showcase is configured", () => {
  const html = renderHtml(page(SAMPLE_SHOWCASE));
  const md = renderMarkdown(page(SAMPLE_SHOWCASE));

  it("then the showcase sits after the intro and the connect panel and before the questions", () => {
    expect(htmlHeadings(html)).toEqual(["Example Site", "Connect your AI app", "Built here: Example Project", "Then ask", "About this site"]);
    expect(html.indexOf('<section class="showcase"')).toBeGreaterThan(html.indexOf('class="panel"'));
    expect(html.indexOf('<section class="showcase"')).toBeGreaterThan(html.indexOf("</div>", html.indexOf('<div class="hero">')));
  });

  it("then it says the text, each fact as its number then what it counts, and the links, the first one a button", () => {
    const s = sectionOf(html);
    expect(textOf(s)).toContain("I built the server behind this page.");
    expect(s).toMatch(/<ul class="facts">/);
    expect(s).toContain('<li><span class="fact-value">12</span> <span class="fact-label">days, first commit to production</span></li>');
    expect(s).toContain('<li><span class="fact-value">1,234</span> <span class="fact-label">tests on the rules</span></li>');
    expect(s).toContain('<ul class="actions">');
    expect(s).toContain('<li><a class="action primary" href="https://example.com/source">Read the source</a></li>');
    expect(s).toContain('<li><a class="action" href="https://example.com/how">How it was built</a></li>');
  });

  it("then the Markdown twin has the same heading in the same place, the text, each fact and each link", () => {
    expect([...md.matchAll(/^#{1,2} (.*)$/gm)].map((m) => (m[1] ?? "").replace(/\\(.)/g, "$1"))).toEqual(htmlHeadings(html));
    expect(md).toContain("I built the server behind this page.");
    expect(md).toContain("- **12** days, first commit to production");
    expect(md).toContain("- **1,234** tests on the rules");
    expect(md).toContain("- [Read the source](https://example.com/source)");
    expect(md).toContain("- [How it was built](https://example.com/how)");
  });

  it("then with no facts or links there is no empty list", () => {
    const bare = renderHtml(page({ heading: "Built here", text: "Words.", facts: [], links: [] }));
    expect(sectionOf(bare)).not.toMatch(/<ul/);
  });

  it("then the markup check finds nothing", async () => {
    expect(await checkMarkup(html)).toEqual([]);
  });
});

describe("given no showcase is configured", () => {
  it("then the Home page has no showcase section", () => {
    const html = renderHtml(page(null));
    expect(html).not.toContain('class="showcase"');
    expect(htmlHeadings(html)).toEqual(["Example Site", "Connect your AI app", "Then ask", "About this site"]);
  });
});

describe("security: given showcase values with markup or a non-https link (security 2)", () => {
  const tags = (h: string) => (h.match(/<[a-zA-Z!/]/g) ?? []).length;
  const hrefs = (h: string) => (h.match(/href=/g) ?? []).length;
  const mdLinks = (m: string) => (m.match(/\]\(/g) ?? []).length;
  const lines = (m: string) => m.split("\n").length;
  const hostile = (s: string): Showcase => ({ heading: s, text: s, facts: [{ value: s, label: s }], links: [{ label: s, href: "https://example.com/ok" }] });
  const benign = page(hostile("plain"));

  it("then every string renders as text: no new element, attribute, link or Markdown line", () => {
    for (const s of [...HOSTILE, ...hostileStrings(300)]) {
      const html = renderHtml(page(hostile(s)));
      const md = renderMarkdown(page(hostile(s)));
      expect(tags(html), s).toBe(tags(renderHtml(benign)));
      expect(hrefs(html), s).toBe(hrefs(renderHtml(benign)));
      expect(mdLinks(md), s).toBe(mdLinks(renderMarkdown(benign)));
      expect(lines(md), s).toBe(lines(renderMarkdown(benign)));
    }
  });

  it("then a link that isn't https is shown as its label, not live, in both", () => {
    for (const href of ["http://example.com/old", "javascript:alert(1)", "data:text/html,x", "/local"]) {
      const model = page({ heading: "Built here", text: "x", facts: [], links: [{ label: "Old place", href }] });
      const html = renderHtml(model);
      const md = renderMarkdown(model);
      expect(textOf(sectionOf(html))).toContain("Old place");
      expect(html).not.toContain(`href="${href}"`);
      expect(md).not.toContain(`](${href})`);
    }
  });
});
