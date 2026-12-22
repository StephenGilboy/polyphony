// Escaping (security 2): config text becomes text in both renderers, and
// only https links are live.
import { describe, expect, it } from "vitest";
import { attr, html, markdownText, safeHref } from "../../src/domain/escape.ts";
import { HOSTILE } from "../fixtures/site.ts";
import { hostileStrings } from "./generate.ts";

describe("security: given text with markup", () => {
  it("then HTML escaping leaves no tag, quote or entity live", () => {
    expect(html(`<a href="x">&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
    expect(attr(`" onclick='x'`)).toBe("&quot; onclick=&#39;x&#39;");
  });

  it("then for every generated string, the HTML has no < > \" ' or bare &", () => {
    for (const s of [...HOSTILE, ...hostileStrings(500)]) {
      const out = html(s);
      expect(out).not.toMatch(/[<>"']/);
      expect(out).not.toMatch(/&(?!(amp|lt|gt|quot|#39);)/);
    }
  });

  it("then a bare address is left as it is, unless a `<` follows it, whose escape a reader would take into the address", () => {
    expect(markdownText("https://example.com/a and www.example.com")).toBe("https://example.com/a and www.example.com");
    expect(markdownText("https://example.com/a<b>, www.example.com<b>")).toBe("https\\://example.com/a\\<b\\>, www\\.example.com\\<b\\>");
    expect(markdownText("https://example.com/\u00a0<b>")).toBe("https\\://example.com/\u00a0\\<b\\>");
  });

  it("then a long text without spaces is escaped in one pass", () => {
    const long = "https://".repeat(60_000);
    const from = performance.now();
    expect(markdownText(long)).toBe(long);
    expect(performance.now() - from).toBeLessThan(2_000);
  });

  it("then for every generated string, the Markdown text is one line with no live link, code, HTML or emphasis", () => {
    for (const s of [...HOSTILE, ...hostileStrings(500)]) {
      const out = markdownText(s);
      expect(out).not.toMatch(/[\r\n]/);
      // Every Markdown-significant character is backslash-escaped.
      expect(out).not.toMatch(/(^|[^\\])(\\\\)*[[\]<>`*_|~#&]/);
      expect(out).not.toMatch(/^[-+=]|^\d+[.)]/);
    }
  });
});

describe("security: given a link", () => {
  it("then only an absolute https URL without credentials is live", () => {
    expect(safeHref("https://example.com/a?b#c")).toBe("https://example.com/a?b#c");
    for (const bad of ["http://example.com", "javascript:alert(1)", "data:text/html,x", "//example.com", "/relative", "https://user:pw@example.com/", "", "https://", "https:example.com", "https:/example.com"]) {
      expect(safeHref(bad), bad).toBeNull();
    }
  });
});
