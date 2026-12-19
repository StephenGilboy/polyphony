// Generated from crates/fugue-wasm/schema/post_diff.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One Block that differs. `at` counts in the draft, `was` in the served
 * Post, both from 0.
 */
export type BlockChange =
  | {
      /**
       * It, printed.
       */
      after: string;
      /**
       * Its place in the draft.
       */
      at: number;
      change: "added";
    }
  | {
      /**
       * It, printed.
       */
      before: string;
      change: "removed";
      /**
       * Its place in the served Post.
       */
      was: number;
    }
  | {
      /**
       * The draft's Block, printed.
       */
      after: string;
      /**
       * Its place in the draft.
       */
      at: number;
      /**
       * The served Block, printed.
       */
      before: string;
      change: "changed";
      /**
       * Its place in the served Post.
       */
      was: number;
    };

/**
 * A draft against the served Post.
 */
export interface PostDiff {
  /**
   * The Blocks that differ, in order.
   */
  blocks: BlockChange[];
  /**
   * The fields that differ, in document order.
   */
  fields: FieldChange[];
  /**
   * New, a revision, or the same.
   */
  status: "new" | "revision" | "same";
}
/**
 * One field that differs: its name, the served value and the draft's.
 */
export interface FieldChange {
  /**
   * The draft's value.
   */
  after: string;
  /**
   * The served value; absent for a new Post.
   */
  before?: string | null;
  /**
   * `title`, `summary`, `tags`, `published`, `updated` or `revision`.
   */
  field: string;
}
