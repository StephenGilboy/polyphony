// The Home page's Markdown twin (D-80): pure, from the same sections as the
// HTML, so the headings and facts are the same, in the same order. Config
// text is escaped (escape.ts); only an https link is live. No HTML.
import { markdownText, safeHref } from "./escape.ts";
import { sections, type Block, type HomePage, type Inline, type Section } from "./home.ts";

/** A URL as a Markdown link destination: parentheses encoded, so it can't close the link early. */
const destination = (url: string) => url.replace(/\(/g, "%28").replace(/\)/g, "%29");

function inline(parts: readonly Inline[]): string {
  return parts
    .map((p) => {
      switch (p.kind) {
        case "text":
          return markdownText(p.text);
        case "strong":
          return `**${markdownText(p.text)}**`;
        case "page":
          return `[${markdownText(p.label)}](${destination(p.path)})`;
        case "link": {
          const href = safeHref(p.href);
          return href === null ? markdownText(p.label) : `[${markdownText(p.label)}](${destination(href)})`;
        }
      }
    })
    .join("");
}

function block(b: Block): string {
  switch (b.kind) {
    case "paragraph":
      return inline(b.inline);
    case "list":
      return b.items.map((i) => `- ${inline(i)}`).join("\n");
    case "steps":
      return b.items.map((i, n) => `${n + 1}. ${inline(i)}`).join("\n");
    case "mcp-url":
      return `\`\`\`\n${b.url}\n\`\`\``;
  }
}

function section(s: Section): string {
  return [`${"#".repeat(s.level)} ${markdownText(s.heading)}`, ...s.blocks.map(block)].join("\n\n");
}

export function renderMarkdown(model: HomePage): string {
  return `${sections(model).map(section).join("\n\n")}\n`;
}
