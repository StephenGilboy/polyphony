// OVT-0016's security lines over any words (B16), read back by a real HTML
// parser (the runtime's HTMLRewriter): no title, name or paragraph can add a
// tag to the head, and the description is always words the page shows.
import { describe, expect, it } from "vitest";
import { MAX_DESCRIPTION } from "../../src/domain/head.ts";
import type { PageView } from "../../src/domain/home.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { hostileStrings } from "../domain/generate.ts";
import { readPost } from "../fixtures/fugue.ts";
import { postPage } from "../fixtures/posts.ts";
import { FAKE_ASSETS, HOSTILE } from "../fixtures/site.ts";

const view = (text: string): PageView => ({
  title: text,
  origin: "https://example.com",
  path: "/",
  siteName: text,
  accents: ["indigo"],
  assets: FAKE_ASSETS,
  layout: "home",
  sections: [{ id: "intro", level: 1, heading: "H", place: "main", blocks: [{ kind: "paragraph", role: "lead", inline: [{ kind: "words", text }] }] }],
});

/** An attribute as a browser reads it; the parser gives it as written. */
const read = (raw: string) => raw.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

async function parsed(html: string) {
  const tags: string[] = [];
  const metas = new Map<string, string>();
  let data = "";
  await new HTMLRewriter()
    .on("head *", {
      element(e) {
        const name = e.getAttribute("property") ?? e.getAttribute("name");
        tags.push([e.tagName, ...[...e.attributes].map(([n]) => n)].join(" "));
        if (e.tagName === "meta" && name !== null) metas.set(name, read(e.getAttribute("content") ?? ""));
      },
    })
    .on('script[type="application/ld+json"]', { text: (t) => void (data += t.text) })
    .transform(new Response(html))
    .text();
  return { tags, metas, data };
}

const NASTY = [...HOSTILE, "</script><script>alert(1)</script>", "</script x", "</title><base href=//evil.example>", '" http-equiv="refresh', "a\u2028b\u2029c", "x".repeat(500), "One. ".repeat(90)];

describe("security: given any words as a page's title, site name and first paragraph", () => {
  it("then the head has the same tags as with plain words, each holds the words as text, and the description is a prefix of the paragraph", async () => {
    const plain = (await parsed(renderPage(view("Words")))).tags;
    expect(plain.filter((t) => t.startsWith("script"))).toHaveLength(3);
    for (const text of [...NASTY, ...hostileStrings(300)]) {
      const said = text.replace(/\s+/g, " ").trim();
      if (said === "") continue;
      const { tags, metas, data } = await parsed(renderPage(view(text)));
      expect(tags, text).toEqual(plain);
      expect(metas.get("og:title"), text).toBe(text);
      expect(JSON.parse(data), text).toEqual({ "@context": "https://schema.org", "@type": "WebSite", name: text, url: "https://example.com/" });
      const description = metas.get("description") ?? "";
      expect(metas.get("og:description")).toBe(description);
      expect([...description].length).toBeLessThanOrEqual(MAX_DESCRIPTION);
      expect(said.startsWith(description) || said.startsWith(description.replace(/…$/, "")), text).toBe(true);
    }
  });
});

describe("security: given any words as a Post's title and summary", () => {
  it("then the head has the same tags as with plain words, and the structured data holds the title the page shows, as text", async () => {
    const plain = (await parsed(postPage(readPost([], { title: "Words", summary: "Words" })).page)).tags;
    expect(plain.filter((t) => t === "script type")).toHaveLength(1);
    for (const text of [...NASTY, ...hostileStrings(300)]) {
      // "t" and "s" keep a title of only white space from being no title.
      const { page, view } = postPage(readPost([], { title: `t${text}`, summary: `s${text}` }));
      const { tags, metas, data } = await parsed(page);
      expect(tags, text).toEqual(plain);
      const shown = view.sections[0]?.heading;
      expect(JSON.parse(data), text).toMatchObject({ "@type": "BlogPosting", headline: shown, url: view.origin + (view.path ?? "") });
      expect(metas.get("og:title"), text).toBe(`${shown} - Example Site`);
      const summary = (view.description ?? "").replace(/\s+/g, " ").trim();
      expect(summary.startsWith((metas.get("description") ?? "?").replace(/…$/, "")), text).toBe(true);
    }
  });
});
