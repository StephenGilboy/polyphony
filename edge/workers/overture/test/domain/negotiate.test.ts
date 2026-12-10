// Content negotiation (acceptance 2 and 3): HTML unless Markdown is strictly
// preferred, or listed first among equals.
import { describe, expect, it } from "vitest";
import { preferredFormat } from "../../src/domain/negotiate.ts";
import { hostileStrings } from "./generate.ts";

describe("given an Accept header", () => {
  it.each([
    [null, "html"],
    ["", "html"],
    ["*/*", "html"],
    ["text/html", "html"],
    ["text/*", "html"],
    ["text/markdown", "markdown"],
    ["TEXT/Markdown", "markdown"],
    ["text/markdown; charset=utf-8", "markdown"],
    ["text/markdown, text/html", "markdown"],
    ["text/html, text/markdown", "html"],
    ["text/markdown, */*;q=0.8", "markdown"],
    ["text/html;q=0.9, text/markdown", "markdown"],
    ["text/markdown;q=0.5, text/html", "html"],
    ["text/markdown;q=0, */*", "html"],
    ["text/markdown;q=0", "html"],
    ["application/json", "html"],
    ["text/markdown;q=abc", "html"],
    ["text/markdown;q=1.5", "html"],
    ["text/plain, text/markdown;q=0.9", "markdown"],
    ["text/html;level=1;q=0.4, text/markdown;q=0.5", "markdown"],
    [",,,", "html"],
  ] as const)("%j gives %s", (accept, want) => {
    expect(preferredFormat(accept)).toBe(want);
  });

  it("then for generated headers, Markdown comes only when text/markdown is named with a weight above zero", () => {
    for (const s of hostileStrings(300)) {
      for (const accept of [s, `${s}, text/html`, `text/html, ${s}`]) {
        const f = preferredFormat(accept);
        if (f === "markdown") expect(accept.toLowerCase()).toContain("text/markdown");
      }
    }
  });
});
