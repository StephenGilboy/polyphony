// How a Block of a Page's own text looks (OVT-0011, D-402). Pure. The rules
// belong to Overture and read only the Block's shape, never a hint in its
// words, and each looks at one Block alone. The Block stays the paragraph or
// the list it is, in the twin and for a screen reader.
import { safeHref } from "../escape.ts";
import type { Block, Inline } from "../home.ts";

/** The longest item of a numbered grid. */
const SHORT = 80;

/** A label that could be read as an address, though not the one it goes to: a button has no host beside it. */
const LIKE_ADDRESS = /:\/\/|[^\s.]\.[^\s.]/;

const isSpace = (i: Inline) => i.kind === "words" && i.text.trim() === "";

/** Only live links, with nothing but spaces between them and the host that `link` in text.ts puts after a label. */
function onlyLinks(content: readonly Inline[]): boolean {
  let links = 0;
  let before: { readonly label: string; readonly host: string } | null = null;
  for (const i of content) {
    if (i.kind === "link") {
      const href = safeHref(i.href);
      if (href === null) return false;
      links++;
      before = { label: i.label, host: ` (${new URL(href).host})` };
      continue;
    }
    if (before !== null && i.kind === "words" && i.text === before.host) {
      if (LIKE_ADDRESS.test(before.label)) return false;
    } else if (!isSpace(i)) return false;
    before = null;
  }
  return links > 0;
}

const isCode = (item: readonly Inline[]) => {
  const said = item.filter((i) => !isSpace(i));
  return said.length === 1 && said[0]?.kind === "code";
};

const isShort = (item: readonly Inline[]) => item.every((i) => i.kind === "words") && item.reduce((n, i) => n + (i.kind === "words" ? i.text.length : 0), 0) <= SHORT;

/** `block` as it shows; `cards` is how many cards with Copy the page has before it. */
export function dressed(block: Block, cards: number): Block {
  switch (block.kind) {
    case "paragraph":
      return block.role === undefined && onlyLinks(block.inline) ? { ...block, look: "buttons" } : block;
    case "list":
      return block.items.every(isCode) ? { ...block, cardsFrom: cards + 1 } : block;
    case "steps":
      return block.items.length > 1 && block.items.every(isShort) ? { ...block, look: "grid" } : block;
    default:
      return block;
  }
}
