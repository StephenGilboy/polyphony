// Generated from crates/fugue-core/schema/reaction_counts.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A public answer: its `body` and the frame's `licence`, `about` and
 * `source`, as fixed fields (D-103, D-104, D-119). Only
 * [`PublicAnswer::new`] makes one, and it needs a [`PublicFrame`], which only
 * [`check_config`](crate::check_config) makes.
 */
export interface ReactionCountsAnswer {
  /**
   * The `about` sentence.
   */
  about: string;
  body: ReactionCounts;
  licence: Licence;
  /**
   * Where the code that serves this is.
   */
  source: string;
}
/**
 * The answer's body.
 */
export interface ReactionCounts {
  /**
   * The Post.
   */
  post: string;
  reactions: Tallies;
}
/**
 * Its Reaction tallies, verified and web apart.
 */
export interface Tallies {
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
