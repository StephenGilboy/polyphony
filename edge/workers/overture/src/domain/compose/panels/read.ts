// The `fugue.read` Panel (OVT-0010): one Post. Pure. Its reactions, tallies,
// featured Responses and how to answer it are left to FUG-0016. Until then a
// Prompt or a Poll shows its question as text. A Post's own page is post.ts.
import type { LinkPlace } from "../../chat/places.ts";
import type { Block, Inline } from "../../home.ts";
import type { PanelKind } from "../page.ts";
import { type LinkRule, type Outline, codeBlock, day, each, fields, line, link, outline, quoted, textBlocks, words } from "../text.ts";

const t = (text: string): Inline[] => [words(text)];
const labelled = (label: string, text: string): Inline[] => [{ kind: "strong", text: label }, words(` ${text}`)];

/** One of a Post's Blocks, its headings placed `at`. A draft's page shows them by the same function (draft-page.ts). */
export function block(v: unknown, places: LinkRule, at: Outline): Block[] | null {
  const f = fields(v);
  switch (f?.kind) {
    case "text":
      return textBlocks(f.text, places, at);
    case "code": {
      const code = codeBlock(f);
      return code === null ? null : [code];
    }
    case "quote": {
      const blocks = textBlocks(f.text, places, at);
      return blocks === null ? null : quoted(blocks, f.attribution);
    }
    case "prompt": {
      const question = line(f.question);
      return question === null ? null : [{ kind: "paragraph", inline: labelled("A question for readers:", question) }];
    }
    case "poll": {
      const question = line(f.question);
      const choices = each(f.choices, (c) => line(fields(c)?.label));
      return question === null || choices === null ? null : [{ kind: "paragraph", inline: labelled("A poll:", question) }, { kind: "list", items: choices.map(t) }];
    }
    default:
      return null;
  }
}

/** When a Post was published and, if on another day, updated. */
export function dates(from: unknown, to: unknown): string | null {
  const [published, updated] = [day(from), day(to)];
  if (published === null || updated === null) return null;
  return updated === published ? published : `${published}, updated ${updated}`;
}

/** The Content licence's words and its address, which is only claimed to be one. */
export function licenceOf(v: unknown): { readonly name: string; readonly notice: string; readonly url: string } | null {
  const f = fields(v);
  const [name, notice] = [line(f?.name), line(f?.notice)];
  return name === null || notice === null || typeof f?.url !== "string" ? null : { name, notice, url: f.url };
}

/** The Content licence's line, its link under the page's rule. */
export function licence(v: unknown, places: LinkRule): Block | null {
  const l = licenceOf(v);
  return l === null ? null : { kind: "paragraph", role: "date", inline: [words("Licence: "), ...link(l.name, l.url, places), words(`. ${l.notice}`)] };
}

function post(value: unknown, places: readonly LinkPlace[]): Block[] | null {
  const answer = fields(value);
  const body = fields(answer?.body);
  if (body === null) return null;
  const [title, summary, when] = [line(body.title), line(body.summary), dates(body.published, body.updated)];
  const at = outline(3);
  const blocks = each(body.blocks, (b) => block(b, places, at));
  const terms = licence(answer?.licence, places);
  if (title === null || summary === null || when === null || blocks === null || terms === null) return null;
  return [
    { kind: "heading", level: 3, inline: t(title) },
    { kind: "paragraph", role: "date", inline: t(when) },
    { kind: "paragraph", role: "lead", inline: t(summary) },
    ...blocks.flat(),
    terms,
  ];
}

export const readKind = (places: readonly LinkPlace[]): PanelKind => ({
  heading: "Post",
  motif: "Fugue",
  missing: "This post can't be loaded right now.",
  empty: () => "There is nothing in this post.",
  blocks: (value) => post(value, places),
});
