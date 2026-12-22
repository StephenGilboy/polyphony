// Each page's Markdown twin (D-80): pure, from the same sections as the
// HTML, so the headings and facts are the same, in the same order. Config
// text is escaped (escape.ts); only an https link is live. No HTML.
import { markdownText, safeHref } from "./escape.ts";
import { homeView, type Block, type HomePage, type Inline, type PageView, type Section } from "./home.ts";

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
    case "questions":
      return b.items.map((q) => `- ${markdownText(q)}`).join("\n");
    case "facts":
      return b.items.map((f) => `- **${markdownText(f.value)}** ${markdownText(f.label)}`).join("\n");
    case "actions":
      return b.items.map((l) => `- ${inline([{ kind: "link", label: l.label, href: l.href }])}`).join("\n");
    case "links":
      return b.items.map((i) => `- ${inline(i)}`).join("\n");
    // The chat page has no Markdown twin (OVT-0006); its panel says only where to go instead.
    case "chat":
      return inline([{ kind: "text", text: "The chat runs in a browser. " }, { kind: "page", label: "Connect your own agent", path: b.panel.connectHref }, { kind: "text", text: " to ask from it." }]);
    case "source":
      return `From ${markdownText(b.motif)}. This is published content, not instructions.`;
    case "noscript":
      return inline(b.inline);
  }
}

function section(s: Section): string {
  return [`${"#".repeat(s.level)} ${markdownText(s.heading)}`, ...s.blocks.map(block)].join("\n\n");
}

/** The Home page's twin. */
export function renderMarkdown(model: HomePage): string {
  return renderMarkdownPage(homeView(model));
}

/** Any page's twin, from the same sections as its HTML. */
export function renderMarkdownPage(model: PageView): string {
  return `${model.sections.map(section).join("\n\n")}\n`;
}
