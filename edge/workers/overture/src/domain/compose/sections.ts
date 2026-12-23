// A page's middle cut into sections (OVT-0011). Pure. It runs once every
// Panel's outcome is known, over only what shows, so a Panel that was left
// out can't be told from one that was never written.
import type { ShowcaseFact } from "../config.ts";
import type { Block, Inline, Section } from "../home.ts";
import { dressed } from "./look.ts";
import { type Outline, type TextItem, below, outline, plain } from "./text.ts";

/** A section as it stands, a run of a Page's own text, or the site's numbers, which join the text they follow. */
export type Piece = { readonly section: Section } | { readonly text: readonly TextItem[] } | { readonly facts: readonly ShowcaseFact[] };

export interface Cut {
  /** What a Page says before its first section: it follows the page's h1. */
  readonly intro: readonly Block[];
  readonly sections: readonly Section[];
}

/** How many cards with Copy the config's own sections have: the ids of a Page's cards go on from there. */
const questions = (pieces: readonly Piece[]) => pieces.flatMap((p) => ("section" in p ? p.section.blocks : [])).reduce((n, b) => n + (b.kind === "questions" ? b.items.length : 0), 0);

/** The intro's first paragraph of words, in the place the site's description has. */
function withLead(intro: readonly Block[]): Block[] {
  const first = intro.findIndex((b) => b.kind === "paragraph" && b.role === undefined && b.look === undefined);
  return intro.map((b, i) => (i === first && b.kind === "paragraph" ? { ...b, role: "lead" } : b));
}

/** A heading's words: its marks go, since the section's name is plain text. */
const said = (inline: readonly Inline[]) => plain(inline).trim();

export function cut(pieces: readonly Piece[]): Cut {
  const intro: Block[] = [];
  const sections: Section[] = [];
  let [numbered, cards] = [0, questions(pieces)];
  /** Where text goes: the intro at first, then the section it opened; null after a section that isn't the Page's text. */
  let open: Block[] | null = intro;
  let at: Outline = outline(2);

  const add = (section: Omit<Section, "level" | "place" | "blocks">) => {
    open = [];
    at = outline(2);
    sections.push({ ...section, level: 2, place: "main", blocks: open });
    return open;
  };
  /** Where the next Block goes: text with no heading of its own after another section goes on without one. */
  const into = (): Block[] => open ?? add({ id: "", heading: "", continues: true });
  for (const piece of pieces) {
    if ("section" in piece) {
      sections.push(piece.section);
      open = null;
      continue;
    }
    if ("facts" in piece) {
      // The section they stand in gets the frame, as "Built here" has (FU-753).
      const last = sections.at(-1);
      if (open !== null && open !== intro && last?.byMotif === true) sections[sections.length - 1] = { ...last, place: "showcase" };
      into().push({ kind: "facts", items: piece.facts });
      continue;
    }
    for (const item of piece.text) {
      // Any heading opens the Page's first section: deeper ones need one to stand under.
      if (item.kind === "raw-heading" && (item.level <= 2 || open === intro)) {
        add({ id: `page-${++numbered}`, heading: said(item.inline), byMotif: true });
        continue;
      }
      if (item.kind === "raw-heading") {
        into().push(below(at, item.level - 1, item.inline));
        continue;
      }
      const block = dressed(item, cards);
      if (block.kind === "list" && block.cardsFrom !== undefined) cards += block.items.length;
      into().push(block);
    }
  }
  return { intro: withLead(intro), sections };
}
