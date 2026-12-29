// A Post's own page from `fugue.read`'s answer (FUG-0010, D-438). Pure. The
// answer is checked again here, as every Motif's is (text.ts): null means it
// isn't that shape. Its https links are live (D-439). Its reactions, tallies
// and featured Responses wait for FUG-0016, so a Prompt or a Poll is text.
import type { HeadLink } from "../home.ts";
import { POSTS_PREFIX } from "../posts.ts";
import { inQuote } from "./own.ts";
import type { PanelKind } from "./page.ts";
import { block, dates, licence } from "./panels/read.ts";
import type { Subject, SubjectText } from "./subject.ts";
import { type TextItem, each, fields, line, liveHref, outline, quoted, textItems, words } from "./text.ts";

const LINKS = "any-https";

/** One of the Post's Blocks, its headings still to be placed. */
function items(v: unknown): readonly TextItem[] | null {
  const f = fields(v);
  if (f?.kind === "text") return textItems(f.text, LINKS);
  if (f?.kind !== "quote") return block(v, LINKS, outline(2));
  const text = textItems(f.text, LINKS);
  return text === null ? null : quoted(text.map(inQuote), f.attribution);
}

/** The Post at `slug`: an answer about any other is the wrong shape, so no Post can stand under another's address. `twin` is the address of the page's Markdown twin, `author` the Owner's display name. */
export function postText(value: unknown, slug: string, twin: string, author: string): SubjectText | null {
  const answer = fields(value);
  const body = fields(answer?.body);
  if (body?.slug !== slug) return null;
  const [title, summary, when, tags] = [line(body?.title), line(body?.summary), dates(body?.published, body?.updated), each(body?.tags, line)];
  const [blocks, terms] = [each(body?.blocks, items), licence(answer?.licence, LINKS)];
  if (title === null || summary === null || when === null || tags === null || blocks === null || terms === null) return null;
  const href = liveHref(String(fields(answer?.licence)?.url));
  const links: HeadLink[] = [...(href === null ? [] : [{ rel: "license", href }]), { rel: "alternate", href: twin, type: "text/markdown" }];
  return {
    title,
    intro: [
      { kind: "paragraph", role: "date", inline: [words(when)] },
      ...(tags.length === 0 ? [] : [{ kind: "paragraph", role: "date", inline: [words(`Tags: ${tags.join(", ")}`)] } as const]),
      { kind: "paragraph", role: "lead", inline: [words(summary)] },
    ],
    items: [...blocks.flat(), terms],
    links,
    description: summary,
    // Strings by now: `dates` read both.
    article: { headline: title, published: String(body?.published), updated: String(body?.updated), author },
  };
}

/** The page about the Post at `slug`, which has Fugue's form (slug.ts). The sentence to copy is made here from fixed words, the site's origin and the slug: people paste it into an app that acts on it. */
export function postSubject(origin: string, slug: string, ownerName: string): Subject {
  const address = `${origin}${POSTS_PREFIX}${slug}`;
  return {
    read: (value) => postText(value, slug, `${address}.md`, ownerName),
    missing: "This post can't be loaded right now.",
    ask: `Read the post at ${address} and tell me what I could use.`,
  };
}

/** The subject, or a feed, as the Copies' rules see it: only whether an answer has its shape matters to them. */
export const subjectKind = (read: (value: unknown) => unknown): PanelKind => ({ heading: "", motif: "Fugue", missing: "", empty: () => "", blocks: (value) => (read(value) === null ? null : []) });
