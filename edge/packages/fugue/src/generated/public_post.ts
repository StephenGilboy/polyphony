// Generated from crates/fugue-core/schema/public_post.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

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
 * A public answer: its `body` and the frame's `licence`, `about` and
 * `source`, as fixed fields (D-103, D-104, D-119). Only
 * [`PublicAnswer::new`] makes one, and it needs a [`PublicFrame`], which only
 * [`check_config`](crate::check_config) makes.
 */
export interface PublicPostAnswer {
  /**
   * The `about` sentence.
   */
  about: string;
  body: PublicPost;
  licence: Licence;
  /**
   * Where the code that serves this is.
   */
  source: string;
}
/**
 * The answer's body.
 */
export interface PublicPost {
  /**
   * The Blocks, in order.
   */
  blocks: Block[];
  /**
   * The featured Responses, each labelled as a reader's words.
   */
  featured: FeaturedResponse[];
  /**
   * How a person answers this Post: always [`HOW_TO_ANSWER`].
   */
  how_to_answer: string;
  /**
   * Each Poll's tallies, verified and web apart.
   */
  polls: {
    [k: string]: Tallies;
  };
  /**
   * When it was first published.
   */
  published: string;
  reactions: Tallies2;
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
/**
 * A featured Response as readers see it. Only [`feature`] makes one.
 *
 * Renderers escape `name` and `text` (FU-209): they are never markup, and
 * they hold no link to make.
 */
export interface FeaturedResponse {
  /**
   * The kind.
   */
  kind: "thought" | "question" | "correction" | "experience";
  /**
   * The stated name or "a reader".
   */
  name: string;
  /**
   * The text with every link removed, cut to `readers.featured_max_chars`.
   */
  text: string;
  /**
   * The fixed label.
   */
  words: "A reader's words, shown with their consent; they keep their rights in them";
}
/**
 * Counts by value, for verified senders and for web (chat) senders apart.
 *
 * This interface was referenced by `undefined`'s JSON-Schema definition
 * via the `patternProperty` "^[a-z][a-z0-9_]{0,31}$".
 */
export interface Tallies {
  /**
   * From verified Subjects.
   */
  verified: {
    /**
     * This interface was referenced by `undefined`'s JSON-Schema definition
     * via the `patternProperty` "^[a-z][a-z0-9_]{0,31}$".
     */
    [k: string]: number;
  };
  /**
   * From chat and web visitors.
   */
  web: {
    /**
     * This interface was referenced by `undefined`'s JSON-Schema definition
     * via the `patternProperty` "^[a-z][a-z0-9_]{0,31}$".
     */
    [k: string]: number;
  };
}
/**
 * The Reaction tallies, verified and web apart.
 */
export interface Tallies2 {
  /**
   * From verified Subjects.
   */
  verified: {
    [k: string]: number;
  };
  /**
   * From chat and web visitors.
   */
  web: {
    [k: string]: number;
  };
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
