// Generated from crates/fugue-wasm/schema/vote_change.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What setting a Reaction or Vote changed.
 */
export type VoteChange =
  | {
      change: "unchanged";
    }
  | {
      change: "added";
      to: Vote;
    }
  | {
      change: "moved";
      from: Vote1;
      to: Vote2;
    };

/**
 * What was set.
 */
export interface Vote {
  /**
   * The choice.
   */
  choice: string;
  /**
   * The Poll.
   */
  poll: string;
}
/**
 * What it was.
 */
export interface Vote1 {
  /**
   * The choice.
   */
  choice: string;
  /**
   * The Poll.
   */
  poll: string;
}
/**
 * What it is now.
 */
export interface Vote2 {
  /**
   * The choice.
   */
  choice: string;
  /**
   * The Poll.
   */
  poll: string;
}
