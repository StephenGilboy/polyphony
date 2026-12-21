// Generated from crates/fugue-wasm/schema/page_diff.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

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
export type PostSlug = string;

/**
 * A Page draft against the served Page.
 */
export interface PageDiff {
  /**
   * The Blocks and Panels added, removed or changed, each printed.
   */
  blocks: BlockChange[];
  /**
   * The fields that differ (`title`, `published`, `updated`,
   * `revision`), in document order.
   */
  fields: FieldChange[];
  /**
   * The Slots publishing it would move (FUG-0014 PR 2a): empty from
   * [`page_diff`], filled by
   * [`page_publish_diff`](crate::page_publish_diff).
   */
  slots: SlotChange[];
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
/**
 * One Slot changing hands: which Page held it before and which holds it
 * after (none for no Page).
 */
export interface SlotChange {
  /**
   * The Page that held it, if any.
   */
  from?: PostSlug | null;
  /**
   * The Slot.
   */
  slot: "home";
  /**
   * The Page that holds it now, if any.
   */
  to?: PostSlug | null;
}
