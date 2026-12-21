// Generated from crates/fugue-core/schema/latest.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One item of the latest page: what a reader needs to tell items apart,
 * never the Post index generation or the feed revision (FU-225).
 */
export type LatestItem =
  | {
      /**
       * When it entered the Feed.
       */
      feed_at: string;
      kind: "post";
      /**
       * The slug.
       */
      slug: string;
      /**
       * Its current summary.
       */
      summary: string;
      /**
       * Its current title.
       */
      title: string;
    }
  | {
      /**
       * When it entered the Feed.
       */
      feed_at: string;
      /**
       * Its id.
       */
      id: string;
      kind: "note";
      /**
       * When it was published.
       */
      published: string;
      text: TextBlock;
    }
  | {
      /**
       * When it entered the Feed.
       */
      feed_at: string;
      /**
       * Its id.
       */
      id: string;
      kind: "featured";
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

/**
 * A public answer: its `body` and the frame's `licence`, `about` and
 * `source`, as fixed fields (D-103, D-104, D-119). Only
 * [`PublicAnswer::new`] makes one, and it needs a [`PublicFrame`], which only
 * [`check_config`](crate::check_config) makes.
 */
export interface LatestAnswer {
  /**
   * The `about` sentence.
   */
  about: string;
  body: LatestPage;
  licence: Licence;
  /**
   * Where the code that serves this is.
   */
  source: string;
}
/**
 * The answer's body.
 */
export interface LatestPage {
  /**
   * The cursor to send next time; absent before anything was published.
   */
  cursor?: string | null;
  /**
   * The items, newest first.
   */
  items: LatestItem[];
}
/**
 * Its one Text Block.
 */
export interface TextBlock {
  nodes: Node[];
}
/**
 * The content licence.
 */
export interface Licence {
  /**
   * The licence's name.
   */
  name: string;
  /**
   * The notice a reader sees, for example what needs permission.
   */
  notice: string;
  /**
   * The licence-request pointer: how to ask for other terms, through
   * Antiphon; never an email address (D-103).
   */
  requests: string;
  /**
   * Where its text is.
   */
  url: string;
}
