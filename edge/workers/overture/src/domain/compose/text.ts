// A Motif's words as Blocks for both renderers (OVT-0010). Pure. Fugue sends
// its Text Blocks as a checked tree; it is checked again here, because what
// crosses a binding is only claimed to have its type. Null always means "not
// that shape", which the composer takes for a failed read. Nothing here
// escapes: each renderer does that for its own output.
import { type LinkPlace, linkAllowed } from "../chat/places.ts";
import { unsafeChar } from "../config.ts";
import { safeHref } from "../escape.ts";
import type { Block, Inline } from "../home.ts";
import { dayOf, monthOf } from "./as-of.ts";

/** Deeper than Fugue ever nests (4); past it the tree is refused, not walked. */
const MAX_DEPTH = 8;
/** The highest heading a Text may hold (`##`; Fugue keeps level 1 for the title). */
const TOP_LEVEL = 2;

export type Fields = Readonly<Record<string, unknown>>;

export const fields = (v: unknown): Fields | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Fields) : null);

/** Each item through `read`; null if `v` isn't a list or any item isn't the shape. */
export function each<T>(v: unknown, read: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(v)) return null;
  const out: T[] = [];
  for (const item of v) {
    const one = read(item);
    if (one === null) return null;
    out.push(one);
  }
  return out;
}

/**
 * A Motif's text as one line: line breaks and tabs become spaces, and the
 * characters a reader can't see go: controls and bidi controls (config.ts's
 * list), and the invisible ones chat.js removes too. Half a surrogate pair
 * becomes U+FFFD first, or two halves could join into one of those later.
 */
export function cleanText(s: string): string {
  let out = "";
  for (const c of s.toWellFormed().replace(/[\t\n\r\u2028\u2029]+/g, " ")) if (!unsafeChar(c.codePointAt(0) ?? 0)) out += c;
  return out.replace(/\p{Default_Ignorable_Code_Point}/gu, "");
}

/** Text a Motif wrote, already cleaned. */
export const words = (text: string): Inline => ({ kind: "words", text });

/** One line of text with something in it to read. */
export function line(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = cleanText(v).trim();
  return t === "" ? null : t;
}

/** A Motif's UTC time, `2026-12-12T09:30:00Z`, as its day in words. */
export function day(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v)) return null;
  const d = new Date(v);
  // The round trip refuses a day the month doesn't have, which Date would move to the next month.
  return Number.isNaN(d.getTime()) || d.toISOString() !== v.replace("Z", ".000Z") ? null : dayOf(d);
}

/** A Motif's month, `2026-10`, in words. */
export function month(v: unknown): string | null {
  return typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? monthOf(new Date(`${v}-01T00:00:00Z`)) : null;
}

/** Code as it was written, line breaks and tabs kept; the characters a reader can't see go, as in cleanText. */
export function code(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v
    .replace(/\r\n?/g, "\n")
    .split(/([\n\t])/)
    .map((part) => (part === "\n" || part === "\t" ? part : cleanText(part)))
    .join("");
  return t.trim() === "" ? null : t;
}

/** What the content says, without its marks. */
export const plain = (content: readonly Inline[]): string => content.map((i) => (i.kind === "styled" ? plain(i.content) : "text" in i ? i.text : i.label)).join("");

/** Whether words already show the host an address goes to: they are that host, or an address on it. */
const showsHost = (words: string, host: string) => words === host || /^https?:\/\/([^/?#\s]*)/i.exec(words)?.[1]?.toLowerCase() === host;

/**
 * Where a link may be live: at a D-375 place; anywhere over https, for a Post
 * on its own page (`any-https`, D-439); or nowhere, for a draft, with its whole
 * address beside its words (`written-out`, FUG-0019).
 */
export type LinkRule = readonly LinkPlace[] | "any-https" | "written-out";

/** An address as text. Fugue's hold only plain characters; one with any other shows percent-encoded, never without it. */
const writtenOut = (raw: string): string => raw.replace(/[^\x21-\x7e]+/gu, (s) => encodeURIComponent(s.toWellFormed()));

/** An address that may be live over https, as a link goes to it, or null. One with a hidden character in it never is: what shows must be where it goes. */
export const liveHref = (raw: string): string | null => (cleanText(raw) === raw ? safeHref(raw) : null);

/** A link: live only where the rule says; anywhere else, only its words. Either way with the real host beside them, unless they show it. */
export function link(label: string, raw: string, places: LinkRule): Inline[] {
  if (places === "written-out") return [words(label.trim() === raw ? raw : `${label} (${writtenOut(raw)})`)];
  const u = URL.canParse(raw) ? new URL(raw) : null;
  if (u === null || u.host === "") return [words(label)];
  const shown = label.trim() === "" ? u.host : label;
  const host = showsHost(shown, u.host) ? "" : ` (${u.host})`;
  const href = liveHref(raw);
  if (href === null || (places !== "any-https" && !linkAllowed(u, places))) return [words(`${shown}${host}`)];
  return [{ kind: "link", label: shown, href }, words(host)];
}

function inlines(v: unknown, places: LinkRule, depth: number): Inline[] | null {
  if (depth > MAX_DEPTH) return null;
  return each(v, (item): Inline[] | null => {
    const f = fields(item);
    switch (f?.kind) {
      case "text":
        return typeof f.text === "string" ? [words(cleanText(f.text))] : null;
      case "code":
        return typeof f.text === "string" ? [{ kind: "code", text: cleanText(f.text) }] : null;
      case "soft_break":
        return [words(" ")];
      case "emphasis":
      case "strong": {
        const content = inlines(f.content, places, depth + 1);
        return content === null ? null : [{ kind: "styled", tag: f.kind === "strong" ? "strong" : "em", content }];
      }
      case "link": {
        const content = inlines(f.content, places, depth + 1);
        return content === null || typeof f.url !== "string" ? null : link(plain(content), f.url, places);
      }
      default:
        return null;
    }
  })
    ?.flat()
    .filter((i) => plain([i]) !== "") ?? null;
}

const says = (content: readonly Inline[]) => plain(content).trim() !== "";

/** Where a run of Text Blocks stands in the page's outline: the heading it is under, and the last level it used. */
export interface Outline {
  readonly under: 2 | 3;
  last: number;
}

export const outline = (under: 2 | 3): Outline => ({ under, last: under });

/** A heading at the level its author gave it, before it has a place in the page's outline. */
export interface RawHeading {
  readonly kind: "raw-heading";
  readonly level: number;
  readonly inline: readonly Inline[];
}

/** What a Text Block holds, in order: Blocks, and headings still to be placed. */
export type TextItem = Block | RawHeading;

/** A Text Block's nodes; one with nothing to read is left out. */
export function textItems(v: unknown, places: LinkRule): TextItem[] | null {
  const items = each(fields(v)?.nodes, (node): TextItem[] | null => {
    const f = fields(node);
    switch (f?.kind) {
      case "paragraph": {
        const inline = inlines(f.content, places, 0);
        return inline === null ? null : says(inline) ? [{ kind: "paragraph", inline }] : [];
      }
      case "heading": {
        const inline = inlines(f.content, places, 0);
        if (inline === null || typeof f.level !== "number" || !Number.isInteger(f.level) || f.level < 1) return null;
        return says(inline) ? [{ kind: "raw-heading", level: f.level, inline }] : [];
      }
      case "list": {
        const items = each(f.items, (i) => inlines(i, places, 0))?.filter(says);
        if (items === undefined || typeof f.ordered !== "boolean") return null;
        return items.length === 0 ? [] : [{ kind: f.ordered ? "steps" : "list", items }];
      }
      default:
        return null;
    }
  });
  return items === null ? null : items.flat();
}

/** A heading below the one its text is under, never skipping a level, so the page's outline stays whole whatever level the author started at. */
export function below(at: Outline, level: number, inline: readonly Inline[]): Block {
  at.last = Math.min(6, at.last + 1, at.under + 1 + Math.max(0, level - TOP_LEVEL));
  return { kind: "heading", level: at.last as 3 | 4 | 5 | 6, inline };
}

/** A Text Block's nodes as Blocks, its headings placed `at`; a Post's Blocks share one. */
export function textBlocks(v: unknown, places: LinkRule, at: Outline): Block[] | null {
  return textItems(v, places)?.map((i) => (i.kind === "raw-heading" ? below(at, i.level, i.inline) : i)) ?? null;
}

/** Fugue's CodeLanguage: safe after a fence and in an attribute. */
const LANGUAGE = /^[a-z0-9][a-z0-9+#.-]{0,31}$/;

/** A code Block's fields. */
export function codeBlock(f: Fields): Block | null {
  const text = code(f.text);
  const language = f.language ?? null;
  return text === null || (language !== null && !(typeof language === "string" && LANGUAGE.test(language))) ? null : { kind: "code", text, language };
}

/** A quote and, in words, who is quoted; nothing if the quote is empty. */
export function quoted(blocks: readonly Block[], attribution: unknown): Block[] | null {
  const by = attribution === undefined || attribution === null ? undefined : line(attribution);
  if (by === null) return null;
  return blocks.length === 0 ? [] : [{ kind: "quote", blocks }, ...(by === undefined ? [] : [{ kind: "paragraph", role: "date", inline: [words(`Quoted from: ${by}`)] } as const])];
}
