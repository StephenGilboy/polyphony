// A Page of Fugue's as this site reads it (OVT-0011): `fugue.page`'s answer
// as its title, its Blocks for the page plan, and its own words. Pure. The
// answer is checked again here, as every Motif's is (text.ts): null means it
// isn't that shape, which is a failed read. Where its sections start is
// decided later, once it is known which Panels show (sections.ts).
import type { PageBlock } from "@polyphony/counterpoint";
import type { LinkPlace } from "../chat/places.ts";
import type { Block } from "../home.ts";
import { type TextItem, codeBlock, each, fields, line, quoted, textItems } from "./text.ts";

export interface PageText {
  readonly title: string;
  /** Whether it is the home page, whichever address it was read at. */
  readonly isHome: boolean;
  /** The Page's Blocks for `plan_page`, made from what it holds, not from the list beside it that says the same. */
  readonly blocks: readonly PageBlock[];
  /** Its own words: one run for each `own` Block, in their order. */
  readonly own: readonly (readonly TextItem[])[];
}

/** A heading inside a quote is the quoted text's, not the page's: bold words, so the outline stays the page's own. */
export const inQuote = (item: TextItem): Block => (item.kind === "raw-heading" ? { kind: "paragraph", inline: [{ kind: "styled", tag: "strong", content: item.inline }] } : item);

/** One Block that isn't a Panel. A Page holds no Prompt or Poll (D-393), so either is the wrong shape. */
function ownItems(v: unknown, places: readonly LinkPlace[]): readonly TextItem[] | null {
  const f = fields(v);
  switch (f?.kind) {
    case "text":
      return textItems(f.text, places);
    case "code": {
      const code = codeBlock(f);
      return code === null ? null : [code];
    }
    case "quote": {
      const items = textItems(f.text, places);
      return items === null ? null : quoted(items.map(inQuote), f.attribution);
    }
    default:
      return null;
  }
}

type Item = { readonly block: PageBlock; readonly own?: readonly TextItem[] };

function pageItem(v: unknown, places: readonly LinkPlace[]): Item | null {
  const f = fields(v);
  if (f?.type === "block") {
    const own = ownItems(f.block, places);
    return own === null ? null : { block: { type: "own" }, own };
  }
  const args = fields(f?.args);
  return f?.type === "panel" && typeof f.kind === "string" && args !== null ? { block: { type: "panel", kind: f.kind, args } } : null;
}

export function readPageText(value: unknown, places: readonly LinkPlace[]): PageText | null {
  const body = fields(fields(value)?.body);
  const title = line(body?.title);
  const items = each(body?.blocks, (i) => pageItem(i, places));
  if (title === null || items === null) return null;
  return { title, isHome: body?.slot === "home", blocks: items.map((i) => i.block), own: items.flatMap((i) => (i.own === undefined ? [] : [i.own])) };
}
