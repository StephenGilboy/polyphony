// Generated from crates/fugue-core/schema/post.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One part of a Post. A closed set: a new kind is a code change here, with
 * its own tests (D-111).
 */
export type Block =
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
export type TagId = string;

/**
 * A checked Post: slug, title, summary, Tags, dates, revision and Blocks.
 * Only [`check_post`] (or [`accept_post_version`](crate::accept_post_version))
 * makes one.
 */
export interface Post {
  /**
   * The Blocks, in order.
   */
  blocks: Block[];
  /**
   * When it was first published.
   */
  published: string;
  /**
   * The revision.
   */
  revision: number;
  /**
   * The slug.
   */
  slug: string;
  /**
   * The summary.
   */
  summary: string;
  /**
   * The Tags, in order.
   */
  tags: TagId[];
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
