// OVT-0010: moving the home page onto the composer changes nothing a
// visitor or an agent gets. The files in test/fixtures/home-before were
// written by the renderers on main at 303deb61, before the composer; the
// favicon link in each .html was added by hand since (FU-927), and so were
// the tags for search engines and link previews (OVT-0016).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SiteConfig } from "../../src/domain/config.ts";
import { homePage } from "../../src/domain/home.ts";
import { renderHtml } from "../../src/domain/render-html.ts";
import { renderMarkdown } from "../../src/domain/render-markdown.ts";
import { FAKE_ASSETS, HOSTILE, SAMPLE_SHOWCASE, sampleConfig } from "../fixtures/site.ts";

const before = (file: string) => readFileSync(new URL(`../fixtures/home-before/${file}`, import.meta.url), "utf8");
const markup = HOSTILE.join(" ").replace(/[\r\n]+/g, " ");

const CASES: Record<string, SiteConfig> = {
  plain: sampleConfig(),
  "showcase-no-links": sampleConfig({ showcase: SAMPLE_SHOWCASE, links: [] }),
  markup: sampleConfig({
    siteName: markup,
    description: markup,
    examples: [markup],
    links: [
      { label: markup, href: "javascript:alert(1)" },
      { label: markup, href: "https://example.com/(ok)" },
    ],
    showcase: { ...SAMPLE_SHOWCASE, heading: markup, text: markup },
  }),
};

describe("given the home page before the composer", () => {
  it.each(Object.keys(CASES))("then %s is the same, byte for byte, as HTML and as Markdown", (name) => {
    const model = homePage(CASES[name] as SiteConfig, FAKE_ASSETS);
    expect(renderHtml(model)).toBe(before(`${name}.html`));
    expect(renderMarkdown(model)).toBe(before(`${name}.md`));
  });
});
