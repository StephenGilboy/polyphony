// Generated from crates/fugue-core/schema/site_page.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One part of a Page, in order: one of the Post's Blocks, or a Panel.
 */
export type PageItem =
  | {
      /**
       * The Block.
       */
      block:
        | {
            kind: "text";
            text: TextBlock;
          }
        | {
            kind: "code";
            /**
             * The language, for highlighting.
             */
            language?: CodeLanguage | null;
            /**
             * The code.
             */
            text: string;
          }
        | {
            /**
             * Who said it.
             */
            attribution?: string | null;
            kind: "quote";
            text: TextBlock1;
          }
        | {
            /**
             * The author's id, stable across revisions.
             */
            id: string;
            kind: "prompt";
            /**
             * The question.
             */
            question: string;
          }
        | {
            /**
             * The choices, in order.
             */
            choices: Choice[];
            /**
             * The author's id, stable across revisions.
             */
            id: string;
            kind: "poll";
            /**
             * The question.
             */
            question: string;
          };
      type: "block";
    }
  | {
      args: PanelArgs;
      /**
       * The Panel kind's name, exactly as listed.
       */
      kind: string;
      type: "panel";
    };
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
export type CodeLanguage = string;
/**
 * A checked argument's value.
 */
export type ArgValue = number | string;

/**
 * A checked Page. Only [`check_page`] (or [`check_page_draft`]) makes one.
 */
export interface SitePage {
  /**
   * Its Blocks and Panels, in order.
   */
  blocks: PageItem[];
  /**
   * When it was first published.
   */
  published: string;
  /**
   * The revision.
   */
  revision: number;
  /**
   * The slug: lower-case letters, digits and single hyphens.
   */
  slug: string;
  /**
   * The title.
   */
  title: string;
  /**
   * When it was last updated; never before `published`.
   */
  updated: string;
}
/**
 * The tree.
 */
export interface TextBlock {
  nodes: Node[];
}
/**
 * What is quoted, as a checked tree.
 */
export interface TextBlock1 {
  nodes: Node[];
}
/**
 * One of a Poll's choices.
 */
export interface Choice {
  /**
   * Its id, unique within the Poll.
   */
  id: string;
  /**
   * Its label, unique within the Poll after the fold.
   */
  label: string;
}
/**
 * Its arguments, checked against the kind's bounds.
 */
export interface PanelArgs {
  [k: string]: ArgValue;
}
