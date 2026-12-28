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
  /** The words a home Page starts with as a heading, in place of the site's name as its h1; null when it starts with anything else. */
  readonly headline: string | null;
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

/** Exactly one paragraph of words, then one button: the shape of a door (OVT-0017). A frame, or a section that goes on without a heading, is none. */
function isDoor({ blocks: [words, button, ...rest], place, byMotif, continues }: Section): boolean {
  if (place !== "main" || byMotif !== true || continues === true || rest.length > 0) return false;
  if (words?.kind !== "paragraph" || words.role !== undefined || words.look !== undefined) return false;
  return button?.kind === "paragraph" && button.look === "buttons" && button.inline.filter((i) => i.kind === "link").length === 1;
}

/** Two or more next to each other are doors; one alone stays a section. */
function withDoors(sections: readonly Section[]): Section[] {
  const could = sections.map(isDoor);
  return sections.map((s, i) => (could[i] === true && (could[i - 1] === true || could[i + 1] === true) ? { ...s, door: true } : s));
}

export interface CutRules {
  /** Whether the page is `/`, where the Page's first heading can be the headline. */
  readonly home: boolean;
  /** Whether a Page's looks (look.ts), its lead and its doors apply. A Post's text has none of them: its list of links is a list (FUG-0010). */
  readonly dress: boolean;
}

export function cut(pieces: readonly Piece[], { home, dress }: CutRules): Cut {
  let headline: string | null = null;
  /** Nothing that shows has been cut yet. */
  let start = true;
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
      start = false;
      sections.push(piece.section);
      open = null;
      continue;
    }
    if ("facts" in piece) {
      start = false;
      // The section they stand in gets the frame, as "Built here" has (FU-753).
      const last = sections.at(-1);
      if (open !== null && open !== intro && last?.byMotif === true) sections[sections.length - 1] = { ...last, place: "showcase" };
      into().push({ kind: "facts", items: piece.facts });
      continue;
    }
    for (const item of piece.text) {
      const first = start;
      start = false;
      if (first && home && item.kind === "raw-heading" && item.level === 2) {
        headline = said(item.inline);
        continue;
      }
      // Any heading opens the Page's first section: deeper ones need one to stand under.
      if (item.kind === "raw-heading" && (item.level <= 2 || open === intro)) {
        add({ id: `page-${++numbered}`, heading: said(item.inline), byMotif: true });
        continue;
      }
      if (item.kind === "raw-heading") {
        into().push(below(at, item.level - 1, item.inline));
        continue;
      }
      const block = dress ? dressed(item, cards) : item;
      if (block.kind === "list" && block.cardsFrom !== undefined) cards += block.items.length;
      into().push(block);
    }
  }
  return dress ? { headline, intro: withLead(intro), sections: withDoors(sections) } : { headline, intro, sections };
}
