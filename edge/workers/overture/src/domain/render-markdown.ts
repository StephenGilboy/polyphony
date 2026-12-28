// Each page's Markdown twin (D-80): pure, from the same sections as the
// HTML, so the headings and facts are the same, in the same order. Config
// text is escaped (escape.ts); only an https link is live. No HTML.
import { markdownInline, markdownLine, markdownText, markdownWords, safeHref } from "./escape.ts";
import { homeView, type Block, type HomePage, type Inline, type PageView, type Section } from "./home.ts";

/**
 * A URL as a Markdown link destination, so that the address read is the one
 * written: `URL` leaves parentheses, and a backslash or backtick in a query
 * or fragment, as they are, and each could end the link early or hide its
 * end. An `&name;` would be read as an entity, such as a slash in a path.
 */
const destination = (url: string) => url.replace(/[()\\`]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/&(?=#?[a-z0-9]+;)/gi, "&amp;");

/** A run of backticks longer than any inside `text`, so nothing in it can close the code it fences. Not Math.max(...runs): a Motif's answer can hold more runs than a call takes arguments. */
const fenceFor = (text: string, least: number): string => "`".repeat(Math.max(least, (text.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0) + 1));

/** Code as a Markdown code span. */
function codeSpan(text: string): string {
  const fence = fenceFor(text, 1);
  const pad = /^[ `]|[ `]$/.test(text) ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Emphasis with any space at its ends moved outside the marks: Markdown reads marks beside a space as plain characters. */
function styled(tag: "em" | "strong", content: string): string {
  const mark = tag === "em" ? "*" : "**";
  const inner = content.trim();
  if (inner === "") return content;
  const start = content.indexOf(inner);
  return `${content.slice(0, start)}${mark}${inner}${mark}${content.slice(start + inner.length)}`;
}

function part(p: Exclude<Inline, { kind: "code" | "words" }>): string {
  switch (p.kind) {
    case "text":
      return markdownInline(p.text);
    case "strong":
      return `**${markdownText(p.text)}**`;
    case "styled":
      return styled(p.tag, parts(p.content));
    case "page":
      return `[${markdownText(p.label)}](${destination(p.path)})`;
    case "link": {
      const href = safeHref(p.href);
      return href === null ? markdownInline(p.label) : `[${markdownText(p.label)}](${destination(href)})`;
    }
  }
}

type Joined = { readonly kind: "code" | "words"; readonly text: string };

const joined = (p: Joined): string => (p.kind === "code" ? codeSpan(p.text) : markdownWords(p.text));

/**
 * Neighbours of one kind, with nothing written between them, are written as
 * one. Two code spans side by side would have the end of one fence and the
 * start of the next read as a longer fence, so what follows would not be code.
 * An address cut over two texts would be whole again once they are joined.
 */
function parts(list: readonly Inline[]): string {
  let out = "";
  let held: Joined = { kind: "words", text: "" };
  for (const p of list) {
    if (p.kind === "code" || p.kind === "words") {
      if (p.text === "") continue;
      if (p.kind === held.kind) {
        held = { kind: p.kind, text: held.text + p.text };
      } else {
        out += joined(held);
        held = p;
      }
      continue;
    }
    const next = part(p);
    if (next === "") continue;
    out += joined(held) + next;
    held = { kind: "words", text: "" };
  }
  return out + joined(held);
}

const inline = (list: readonly Inline[]): string => markdownLine(parts(list));

type Marker = "first" | "second";

/** The lists that can follow one a Motif wrote, or be one: right after another of its sort each takes the other marker, or Markdown would read the two as one. */
const isList = (b: Block): boolean => b.kind === "list" || b.kind === "steps" || b.kind === "links" || b.kind === "facts";

const sortOf = (b: Block | undefined): "bullets" | "numbers" | null => {
  switch (b?.kind) {
    case "list":
    case "links":
    case "questions":
    case "facts":
    case "actions":
      return "bullets";
    case "steps":
      return "numbers";
    default:
      return null;
  }
};

function blocks(list: readonly Block[]): string {
  let marker: Marker = "first";
  return list
    .map((b, i) => {
      marker = isList(b) && sortOf(list[i - 1]) === sortOf(b) && marker === "first" ? "second" : "first";
      return block(b, marker);
    })
    .join("\n\n");
}

function block(b: Block, marker: Marker): string {
  const bullet = marker === "first" ? "-" : "*";
  switch (b.kind) {
    case "paragraph":
      return inline(b.inline);
    case "heading":
      return `${"#".repeat(b.level)} ${inline(b.inline)}`;
    case "code": {
      const fence = fenceFor(b.text, 3);
      return `${fence}${b.language ?? ""}\n${b.text}\n${fence}`;
    }
    case "quote":
      return blocks(b.blocks)
        .split("\n")
        .map((l) => (l === "" ? ">" : `> ${l}`))
        .join("\n");
    case "list":
      return b.items.map((i) => `${bullet} ${inline(i)}`).join("\n");
    case "steps":
      return b.items.map((i, n) => `${n + 1}${marker === "first" ? "." : ")"} ${inline(i)}`).join("\n");
    case "posts":
      // The title first: in the twin the heading is what sets one Post apart from the next.
      return b.items.map((p) => [`## ${inline([{ kind: "page", label: p.title, path: p.path }])}`, p.day, inline([{ kind: "words", text: p.summary }])].join("\n\n")).join("\n\n");
    case "mcp-url":
      return `\`\`\`\n${b.url}\n\`\`\``;
    case "questions":
      return b.items.map((q) => `- ${markdownText(q)}`).join("\n");
    case "facts":
      return b.items.map((f) => `${bullet} **${markdownText(f.value)}** ${markdownText(f.label)}`).join("\n");
    case "actions":
      return b.items.map((l) => `- ${inline([{ kind: "link", label: l.label, href: l.href }])}`).join("\n");
    case "links":
      return b.items.map((i) => `${bullet} ${inline(i)}`).join("\n");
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
  const name = s.name === undefined ? "" : `${markdownText(s.name)}\n\n`;
  const heading = `${name}${"#".repeat(s.level)} ${s.byMotif === true ? inline([{ kind: "words", text: s.heading }]) : markdownText(s.heading)}`;
  return s.blocks.length === 0 ? heading : `${heading}\n\n${blocks(s.blocks)}`;
}

/** The sections as the twin writes them: text that goes on after a Panel joins what is before it, so that two lists don't run together. */
const joinedSections = (sections: readonly Section[]): Section[] =>
  sections.reduce<Section[]>((out, s) => {
    const last = out.at(-1);
    return s.continues === true && last !== undefined ? [...out.slice(0, -1), { ...last, blocks: [...last.blocks, ...s.blocks] }] : [...out, s];
  }, []);

/** The Home page's twin. */
export function renderMarkdown(model: HomePage): string {
  return renderMarkdownPage(homeView(model));
}

/** Any page's twin, from the same sections as its HTML. */
export function renderMarkdownPage(model: PageView): string {
  return `${joinedSections(model.sections).map(section).join("\n\n")}\n`;
}
