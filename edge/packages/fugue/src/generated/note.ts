// Generated from crates/fugue-core/schema/note.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One block-level node of a Text.
 */
export type Node =
  | {
      /**
       * Its inline content.
       */
      content: Inline[];
      kind: "paragraph";
    }
  | {
      /**
       * Its inline content, on one line.
       */
      content: Inline[];
      kind: "heading";
      /**
       * 2, 3 or 4.
       */
      level: number;
    }
  | {
      /**
       * Each item's inline content.
       */
      items: Inline[][];
      kind: "list";
      /**
       * Numbered (`1.`) rather than bulleted (`-`).
       */
      ordered: boolean;
    };
/**
 * One inline node of a Text. In a canonical tree no two `Text` nodes are
 * adjacent and no `Text` is empty.
 */
export type Inline =
  | {
      kind: "text";
      /**
       * The text, unescaped.
       */
      text: string;
    }
  | {
      /**
       * What is emphasised.
       */
      content: Inline[];
      kind: "emphasis";
    }
  | {
      /**
       * What is emphasised.
       */
      content: Inline[];
      kind: "strong";
    }
  | {
      kind: "code";
      /**
       * The code, exactly as written between the backticks.
       */
      text: string;
    }
  | {
      /**
       * The link text; never holds a link.
       */
      content: Inline[];
      kind: "link";
      /**
       * Where it points.
       */
      url: string;
    }
  | {
      kind: "soft_break";
    };

/**
 * A checked Note: a published time and one Text Block. Only
 * [`check_note`] makes one.
 */
export interface Note {
  /**
   * When it was first published.
   */
  published: string;
  text: TextBlock;
}
/**
 * Its one Text Block.
 */
export interface TextBlock {
  nodes: Node[];
}
