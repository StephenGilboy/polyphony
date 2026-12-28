// What a link preview's picture says, and where (OVT-0016): the Prompt look,
// for the site's own picture and, later, a Post's or Page's. Pure. A page
// and the picture's own address both ask `pictureOf`, so no page names a
// picture that isn't there. No name or host is written here: every word
// comes from the caller (D-104).
import { PICTURE } from "../head.ts";

/** One size and weight of JetBrains Mono, as the glyph sheet holds it: a cell for each letter, wider than the letter's own step by `PAD` on each side. */
export interface Style {
  readonly weight: "bold" | "regular";
  readonly size: number;
  /** Shades between the ground and the full colour, the full one counted. */
  readonly shades: number;
}

const title = (size: number): Style => ({ weight: "bold", size, shades: 6 });
/** Every style, in the sheet's order; the titles from large to small. */
export const STYLES = [title(104), title(72), title(52), title(44), title(36), { weight: "regular", size: 38, shades: 3 }, { weight: "regular", size: 30, shades: 3 }] as const satisfies readonly Style[];
const TITLES = [0, 1, 2, 3, 4] as const;
const HOST = 5;
const SMALL = 6;
export type StyleIndex = (typeof TITLES)[number] | typeof HOST | typeof SMALL;

/** Every letter of JetBrains Mono is this wide, as a part of its size. */
export const ADVANCE = 0.6;
export const PAD = 6;
export const cellOf = ({ size }: Style) => ({ width: Math.ceil(ADVANCE * size) + 2 * PAD, height: Math.ceil(1.32 * size), baseline: Math.round(1.02 * size) });

const range = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => String.fromCodePoint(first + i));
/** The letters the sheet holds, in its order: Latin, digits and punctuation. The font has no Ĳ, and a space is drawn as nothing. */
export const LETTERS: readonly string[] = [...range(0x21, 0x7e), ...range(0xa1, 0xac), ...range(0xae, 0x131), ...range(0x134, 0x17f), ...range(0x218, 0x21b), "ẞ", ..."–—‘’‚“”„†‡•…‹›€™−"];
const KNOWN = new Map(LETTERS.map((letter, i) => [letter, i]));

/** The place of a letter's cell in its style's part of the sheet. */
export const cellIndex = (letter: string): number | undefined => KNOWN.get(letter);

const EDGE = 72;
const TITLE = { top: 228, height: 300, lineHeight: 1.24 } as const;

export interface Line {
  readonly text: string;
  readonly style: StyleIndex;
  /** Where the first letter's step begins, and where the letters stand. */
  readonly x: number;
  readonly baseline: number;
}

export interface PictureLayout {
  readonly lines: readonly Line[];
  /** The words on the picture, for people who can't see it. */
  readonly alt: string;
}

export interface PictureWords {
  readonly title: string;
  readonly host: string;
  readonly small: string;
}

/** A line's letters, or null for words the sheet lacks a letter for, or none at all. An accent written apart is joined to its letter. */
function lettersOf(text: string): readonly string[] | null {
  const letters = [...text.normalize("NFC").replace(/\s+/g, " ").trim()];
  return letters.length > 0 && letters.every((l) => l === " " || KNOWN.has(l)) ? letters : null;
}

const roomFor = (style: StyleIndex, from: number) => Math.floor((PICTURE.width - EDGE - from) / (ADVANCE * STYLES[style].size));

function lineOf(text: string, style: StyleIndex, x: number, baseline: number): Line | null {
  const letters = lettersOf(text);
  return letters === null || letters.length > roomFor(style, x) ? null : { text: letters.join(""), style, x, baseline };
}

/** The words in lines of at most `room` letters. A word longer than a line fills this one and goes on in the next if `cut`; else there are none. */
function wrapped(words: readonly string[], room: number, cut: boolean): readonly string[] | null {
  const lines: string[][] = [];
  for (const word of words) {
    let rest = [...word];
    if (rest.length > room && !cut) return null;
    const last = lines.at(-1);
    const left = last === undefined ? 0 : room - last.length - 1;
    if (last !== undefined && left > 0 && (rest.length <= left || rest.length > room)) {
      last.push(" ", ...rest.slice(0, left));
      rest = rest.slice(left);
    }
    for (; rest.length > 0; rest = rest.slice(room)) lines.push(rest.slice(0, room));
  }
  return lines.map((l) => l.join(""));
}

/** The title at the largest size at which it fits with no word cut, or else at the smallest with long words cut. */
function titleLines(text: string): readonly Line[] | null {
  const words = lettersOf(text)?.join("").split(" ");
  if (words === undefined) return null;
  const smallest = TITLES[TITLES.length - 1] ?? 0;
  for (const [style, cut] of [...TITLES.map((s) => [s, false] as const), [smallest, true] as const]) {
    const { size } = STYLES[style];
    const step = TITLE.lineHeight * size;
    const lines = wrapped(words, roomFor(style, EDGE), cut);
    // A line's box is lower than its letters' own, so they stand 0.98 of the size under its top.
    if (lines !== null && lines.length * step <= TITLE.height) return lines.map((line, i) => ({ text: line, style, x: EDGE, baseline: Math.round(TITLE.top + i * step + 0.98 * size) }));
  }
  return null;
}

/** The picture of these words, or null when its title can't be drawn. A host or small line that can't be drawn, or is too long, is left out. */
export function pictureOf(words: PictureWords): PictureLayout | null {
  const heading = titleLines(words.title);
  if (heading === null) return null;
  const host = lineOf(words.host, HOST, 204, 131);
  const small = lineOf(words.small, SMALL, EDGE, 561);
  const lines = [...heading, host, small].filter((l) => l !== null);
  const said = [words.title.normalize("NFC").replace(/\s+/g, " ").trim(), host?.text, small?.text].filter((t) => t !== undefined);
  return { lines, alt: said.join(". ") };
}
