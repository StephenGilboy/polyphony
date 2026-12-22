// The `fugue.read` Panel (OVT-0010): one Post. Pure. Its reactions, tallies,
// featured Responses and how to answer it are left to FUG-0010, which builds
// a Post's own page. Until then a Prompt or a Poll shows its question as text.
import type { LinkPlace } from "../../chat/places.ts";
import type { Block, Inline } from "../../home.ts";
import type { PanelKind } from "../page.ts";
import { type Outline, code, day, each, fields, line, link, outline, textBlocks, words } from "../text.ts";

const t = (text: string): Inline[] => [words(text)];
const labelled = (label: string, text: string): Inline[] => [{ kind: "strong", text: label }, words(` ${text}`)];

/** Fugue's CodeLanguage: safe after a fence and in an attribute. */
const LANGUAGE = /^[a-z0-9][a-z0-9+#.-]{0,31}$/;

function block(v: unknown, places: readonly LinkPlace[], at: Outline): Block[] | null {
  const f = fields(v);
  switch (f?.kind) {
    case "text":
      return textBlocks(f.text, places, at);
    case "code": {
      const text = code(f.text);
      const language = f.language ?? null;
      if (text === null || (language !== null && !(typeof language === "string" && LANGUAGE.test(language)))) return null;
      return [{ kind: "code", text, language }];
    }
    case "quote": {
      const blocks = textBlocks(f.text, places, at);
      const by = f.attribution === undefined || f.attribution === null ? undefined : line(f.attribution);
      if (blocks === null || by === null) return null;
      return blocks.length === 0 ? [] : [{ kind: "quote", blocks }, ...(by === undefined ? [] : [{ kind: "paragraph", role: "date", inline: t(`Quoted from: ${by}`) } as const])];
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

function licence(v: unknown, places: readonly LinkPlace[]): Block | null {
  const f = fields(v);
  const [name, notice] = [line(f?.name), line(f?.notice)];
  if (name === null || notice === null || typeof f?.url !== "string") return null;
  return { kind: "paragraph", role: "date", inline: [words("Licence: "), ...link(name, f.url, places), words(`. ${notice}`)] };
}

function post(value: unknown, places: readonly LinkPlace[]): Block[] | null {
  const answer = fields(value);
  const body = fields(answer?.body);
  if (body === null) return null;
  const [title, summary, published, updated] = [line(body.title), line(body.summary), day(body.published), day(body.updated)];
  const at = outline(3);
  const blocks = each(body.blocks, (b) => block(b, places, at));
  const terms = licence(answer?.licence, places);
  if (title === null || summary === null || published === null || updated === null || blocks === null || terms === null) return null;
  return [
    { kind: "heading", level: 3, inline: t(title) },
    { kind: "paragraph", role: "date", inline: t(updated === published ? published : `${published}, updated ${updated}`) },
    { kind: "paragraph", role: "lead", inline: t(summary) },
    ...blocks.flat(),
    terms,
  ];
}

export const readKind = (places: readonly LinkPlace[]): PanelKind => ({
  heading: "Post",
  motif: "Fugue",
  missing: "This post can't be loaded right now.",
  empty: "There is nothing in this post.",
  blocks: (value) => post(value, places),
});
