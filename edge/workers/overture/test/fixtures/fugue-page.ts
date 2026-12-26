// Made-up `fugue.page` answers (OVT-0011), typed by Fugue's own generated
// schema types, so a change to its shape fails the typecheck here.
import type { Inline, Node, PageItem, PublicPage, PublicPageAnswer } from "../../../../packages/fugue/src/generated/public_page.ts";

export type { Inline, Node, PageItem };

export const text = (t: string): Inline => ({ kind: "text", text: t });
export const codeSpan = (t: string): Inline => ({ kind: "code", text: t });
export const linkTo = (label: string, url: string): Inline => ({ kind: "link", content: [text(label)], url });
const content = (parts: readonly (Inline | string)[]): Inline[] => parts.map((p) => (typeof p === "string" ? text(p) : p));

export const p = (...parts: readonly (Inline | string)[]): Node => ({ kind: "paragraph", content: content(parts) });
export const h = (level: number, ...parts: readonly (Inline | string)[]): Node => ({ kind: "heading", level, content: content(parts) });
export const ul = (...items: readonly (Inline | string)[]): Node => ({ kind: "list", ordered: false, items: items.map((i) => content([i])) });
export const ol = (...items: readonly (Inline | string)[]): Node => ({ kind: "list", ordered: true, items: items.map((i) => content([i])) });

export const textItem = (...nodes: readonly Node[]): PageItem => ({ type: "block", block: { kind: "text", text: { nodes: [...nodes] } } });
export const quoteItem = (attribution: string | null, ...nodes: readonly Node[]): PageItem => ({ type: "block", block: { kind: "quote", attribution, text: { nodes: [...nodes] } } });
export const codeItem = (code: string, language: string | null = null): PageItem => ({ type: "block", block: { kind: "code", text: code, language } });
export const panelItem = (kind: string, args: Record<string, string | number> = {}): PageItem => ({ type: "panel", kind, args });

export const pageAnswer = (blocks: readonly PageItem[], over: Partial<PublicPage> = {}): PublicPageAnswer => ({
  about: "Posts and notes by the owner.",
  licence: { name: "An Example Licence", notice: "Shared under an example licence.", requests: "Ask the owner.", url: "https://example.com/licence" },
  source: "Fugue",
  body: {
    slug: "home",
    slot: "home",
    title: "Home",
    published: "2026-12-12T09:30:00Z",
    updated: "2026-12-14T10:00:00Z",
    revision: 2,
    blocks: [...blocks],
    panels: { place: "home", blocks: blocks.map((b) => (b.type === "panel" ? { type: "panel", kind: b.kind, args: b.args } : { type: "own" })) },
    ...over,
  },
});

/** A home Page that uses every presentation rule: words, a numbered grid, buttons and cards. Its links go to the sample site's places. */
export const SAMPLE_HOME = pageAnswer([
  textItem(
    p("A personal MCP server: ask your AI agent about Example Owner's work."),
    h(2, "Four principles"),
    ol("Build things that last.", "Be kind to the people who use them.", "Ask before you break something.", "Say what went wrong."),
    h(2, "Built here"),
    p("I built the server behind this page."),
  ),
  panelItem("site.numbers"),
  textItem(
    p(linkTo("Read the source", "https://example.com/source"), " ", linkTo("How it was built", "https://example.com/how")),
    h(2, "Then ask"),
    ul(codeSpan("What is Example Owner working on?"), codeSpan("Which talks has Example Owner given?"), codeSpan("How can I get in touch with Example Owner?")),
  ),
]);

/** A section in the shape of a door (OVT-0017): words, then one button. */
export const door = (heading: string, words: string, url: string, label = `Go to ${heading}`): Node[] => [h(2, heading), p(words), p(linkTo(label, url))];

/** A home Page for newcomers (OVT-0017): a headline, three doors, and the rest under them. */
export const SAMPLE_NEWCOMERS = pageAnswer([
  textItem(
    h(2, "Look around, or ask me something."),
    p("I'm Example Owner. There are plain pages about my work here, and the site can answer your questions too."),
    ...door("Ask about my work", "What have I built? Ask in plain words. Nothing to install, no account.", "https://example.com/chat", "Ask a question"),
    ...door("Bring your own AI", "Already use an AI app? Connect it, and ask from there.", "https://example.com/#connect", "Connect your app"),
    ...door("Just read", "My work on one plain page. No AI needed.", "https://example.com/pages/about", "Read about my work"),
    h(2, "The work itself"),
    p("I built the server behind this page."),
  ),
  panelItem("site.numbers"),
  textItem(p(linkTo("Read the source", "https://example.com/source")), h(2, "Four principles"), ol("Build things that last.", "Be kind to the people who use them.", "Ask before you break something.", "Say what went wrong.")),
  panelItem("site.mcp_url"),
]);

/** The plain page its third door leads to, with a way back in its own words. */
export const SAMPLE_ABOUT = pageAnswer([textItem(p("I build software."), p(linkTo("Back to the home page", "https://example.com/")))], { slug: "about", slot: null, title: "About my work" });
