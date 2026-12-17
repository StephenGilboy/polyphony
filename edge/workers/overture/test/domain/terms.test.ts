// The terms of use and their Markdown twin (OVT-0009 acceptance 4 and 5):
// acceptable use, no warranty, the content licence from config and the date
// the words last changed, which a pinned hash keeps honest.
import { createHash } from "node:crypto";
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import { describe, expect, it } from "vitest";
import type { SiteConfig } from "../../src/domain/config.ts";
import { TERMS_CHANGED, termsPage, termsView } from "../../src/domain/legal/terms.ts";
import { renderTermsHtml } from "../../src/domain/pages.ts";
import { renderMarkdownPage } from "../../src/domain/render-markdown.ts";
import { FAKE_ASSETS, HOSTILE, sampleConfig } from "../fixtures/site.ts";
import { hostileStrings } from "./generate.ts";

const page = (over: Partial<SiteConfig> = {}) => termsPage(sampleConfig(over), FAKE_ASSETS);
const html = (over: Partial<SiteConfig> = {}) => renderTermsHtml(page(over));
const markdown = (over: Partial<SiteConfig> = {}) => renderMarkdownPage(termsView(page(over)));
const textOf = (h: string) => h.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
const htmlHeadings = (h: string) => [...h.matchAll(/<h([12])[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => `${m[1]}:${textOf(m[2] ?? "")}`);
const mdHeadings = (m: string) => [...m.matchAll(/^(#{1,2}) (.*)$/gm)].map((x) => `${x[1]?.length}:${(x[2] ?? "").replace(/\\(.)/g, "$1")}`);

// The words of the terms, pinned with the date they last changed. Changing
// any fixed sentence changes this hash: update TERMS_CHANGED with it.
const PINNED = { changed: "2026-12-17", sha256: "ce9b0a2a581768e789c3c171a016412158ff19245a9b85fea79e3a6ea8d9167c" };

describe("given a visitor opens /terms", () => {
  it("then it states what this is, acceptable use, no warranty, the content licence and the date it last changed", () => {
    const h = html();
    expect(htmlHeadings(h)).toEqual(["1:Terms of use", "2:What this is", "2:Acceptable use", "2:No warranty", "2:Content licence", "2:Privacy", "2:About this site"]);
    const text = textOf(h);
    expect(text).toContain(`Last changed: ${TERMS_CHANGED}. These terms may change; this date shows when they last did.`);
    expect(text).toContain("Don't attack the service, flood it with requests, or test its security outside its published security policy.");
    expect(text).toContain("Answers are provided as they are, without any promise that they are complete or correct.");
    expect(text).toContain("Unless it says otherwise, the writing on this site and in its answers is licensed by Example Owner under Example licence.");
    expect(text).toContain("What you send stays yours, and the site's code has its own licence, stated with its source.");
    expect(h).toContain('<a href="/privacy">Privacy notice</a>');
    expect(h).toContain("<title>Terms of use - Example Site</title>");
  });

  it("then the opening sentence calls it this site, so a site named after its Owner still reads well (FU-745)", () => {
    const text = textOf(html({ siteName: "Example Owner" }));
    expect(text).toContain("These terms cover using this site and its MCP server. Example Owner runs this site.");
    expect(text).not.toContain("using Example Owner");
  });

  it("then the licence and its holder come from config", () => {
    expect(textOf(html({ licence: "Another licence 2.0", licenceHolder: "Someone Else" }))).toContain("licensed by Someone Else under Another licence 2.0.");
  });

  it("then the markup is valid", async () => {
    expect(await checkMarkup(html())).toEqual([]);
  });
});

describe("given /terms with Accept text/markdown", () => {
  it("then the twin has the same headings in the same order, and the same words", () => {
    const m = markdown();
    expect(mdHeadings(m)).toEqual(htmlHeadings(html()));
    expect(m).toContain(`Last changed: ${TERMS_CHANGED}.`);
    expect(m).toContain("licensed by Example Owner under Example licence.");
    expect(m).toContain("[Terms of use](/terms)");
  });
});

describe("given the terms' fixed words", () => {
  it("then their hash is pinned beside the date they last changed, so the words can't change without the date", () => {
    const fixed = markdown({ siteName: "S", ownerName: "O", licence: "L", licenceHolder: "H" });
    expect({ changed: TERMS_CHANGED, sha256: createHash("sha256").update(fixed).digest("hex") }).toEqual(PINNED);
  });

  it("then the date is a real calendar date", () => {
    expect(TERMS_CHANGED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Date(`${TERMS_CHANGED}T00:00:00Z`).toISOString().slice(0, 10)).toBe(TERMS_CHANGED);
  });
});

describe("security: given the terms page", () => {
  it("then the only numbers on it are the date it last changed: no limit number (D-06)", () => {
    const allowed = new Set(TERMS_CHANGED.split("-"));
    for (const body of [textOf(html()), markdown()]) {
      const numbers = [...body.matchAll(/\d+/g)].map((m) => m[0]);
      expect(numbers.filter((n) => !allowed.has(n))).toEqual([]);
    }
  });

  it("then no email address appears on it (D-143: contact is a link)", () => {
    for (const body of [html(), markdown()]) expect(body).not.toMatch(/[^\s"'<>()]+@[^\s"'<>()]+\.[a-z]/i);
  });
});

describe("security: given hostile config strings", () => {
  it("then every one renders as text: no new element, attribute, link or Markdown line", () => {
    const tags = (h: string) => (h.match(/<[a-zA-Z!/]/g) ?? []).length;
    const hrefs = (h: string) => (h.match(/href=/g) ?? []).length;
    const mdLinks = (m: string) => (m.match(/\]\(/g) ?? []).length;
    const lines = (m: string) => m.split("\n").length;
    const hostile = (v: string): Partial<SiteConfig> => ({ siteName: v, ownerName: v, licence: v, licenceHolder: v });
    const [bh, bm] = [html(hostile("plain")), markdown(hostile("plain"))];
    for (const v of [...HOSTILE, ...hostileStrings(300)]) {
      const [h, m] = [html(hostile(v)), markdown(hostile(v))];
      expect(tags(h), v).toBe(tags(bh));
      expect(hrefs(h), v).toBe(hrefs(bh));
      expect(mdLinks(m), v).toBe(mdLinks(bm));
      expect(lines(m), v).toBe(lines(bm));
    }
  });
});
