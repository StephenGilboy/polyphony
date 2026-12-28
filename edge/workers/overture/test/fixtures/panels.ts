// One Panel on a page, as a visitor or an agent gets it (OVT-0010).
import { linkPlaces } from "../../src/domain/chat/places.ts";
import { composePage } from "../../src/domain/compose/page.ts";
import { panelKinds } from "../../src/domain/compose/panels/index.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { renderMarkdownPage } from "../../src/domain/render-markdown.ts";
import { pageInput, planned } from "./compose.ts";
import { sampleConfig } from "./site.ts";

const kinds = (posts: boolean) => panelKinds(linkPlaces(sampleConfig()), posts);

/** The page holding only the Panel `kind`, whose read answered `value`; `posts` is whether the reading pages are offered. */
export function panelPage(kind: string, value: unknown, posts = false) {
  const p = composePage(pageInput({ kinds: kinds(posts), answer: planned([{ kind, read: { type: "answered", items: 1 }, value }]), outcomeOf: (i) => ({ type: i.read.type === "answered" ? "fresh" : "note" }) }));
  if (p.page === "not_found") throw new Error("not found");
  const [page, twin] = [renderPage(p.view), renderMarkdownPage(p.view)];
  return {
    degraded: p.degraded,
    shown: p.view.sections.some((s) => s.id === "panel-1"),
    page,
    twin,
    /** The Panel alone, from its source line on. */
    html: /<p class="source">[^]*?(?=\n<\/section>)/.exec(page)?.[0] ?? "",
    md: /\nFrom (?:Fugue|Tonic)\.[^]*(?=\n\n## About this site)/.exec(twin)?.[0].slice(1) ?? "",
  };
}

/** An HTML page's elements and their attributes, without its words or where an allowed address goes. */
export const tags = (html: string) => html.replace(/href="https:\/\/example\.com\/[^"<>]*"/g, "href").match(/<[^>]*>/g)?.join("") ?? "";

/** A twin with its code, allowed addresses and escapes taken out: what is left can only be the renderer's own marks. */
export const marks = (md: string) =>
  md
    .replace(/^(`{3,})[^\n]*\n[^]*?\n\1$/gm, "")
    .replace(/(?<![\\`])(`+)(?!`)[^]*?(?<!`)\1(?!`)/g, "")
    .replace(/\]\(https:\/\/example\.com\/[^\s()<>`\\]*\)/g, "]()")
    .replace(/\\[^]/g, "")
    .replace(/[^`*_[\]()<>#|~!\n]/g, "");
