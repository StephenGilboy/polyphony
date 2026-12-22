// The `fugue.latest` Panel (OVT-0010): Fugue's newest Posts and Notes. Pure.
// A Post's title is plain text until Posts have pages (FUG-0010). A featured
// Response comes with only its id, so it isn't shown.
import type { LinkPlace } from "../../chat/places.ts";
import type { Block } from "../../home.ts";
import type { PanelKind } from "../page.ts";
import { day, each, fields, line, outline, textBlocks, words } from "../text.ts";

function item(v: unknown, places: readonly LinkPlace[]): Block[] | null {
  const f = fields(v);
  switch (f?.kind) {
    case "post": {
      const [title, summary, on] = [line(f.title), line(f.summary), day(f.feed_at)];
      if (title === null || summary === null || on === null) return null;
      return [
        { kind: "heading", level: 3, inline: [words(title)] },
        { kind: "paragraph", role: "date", inline: [words(on)] },
        { kind: "paragraph", inline: [words(summary)] },
      ];
    }
    case "note": {
      const [text, on] = [textBlocks(f.text, places, outline(3)), day(f.published)];
      if (text === null || on === null) return null;
      // A Note has no title: its day is its heading, so a reader can move from item to item.
      return text.length === 0 ? [] : [{ kind: "heading", level: 3, inline: [words(`Note, ${on}`)] }, ...text];
    }
    case "featured":
      return [];
    default:
      return null;
  }
}

export const latestKind = (places: readonly LinkPlace[]): PanelKind => ({
  heading: "Latest posts and notes",
  motif: "Fugue",
  missing: "The latest posts and notes can't be loaded right now.",
  empty: "Nothing has been published yet.",
  blocks: (value) => each(fields(fields(value)?.body)?.items, (i) => item(i, places))?.flat() ?? null,
});
