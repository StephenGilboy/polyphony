// Generated from crates/fugue-wasm/schema/reaction_change.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What setting a Reaction or Vote changed.
 */
export type ReactionChange =
  | {
      change: "unchanged";
    }
  | {
      change: "added";
      /**
       * What was set.
       */
      to: "useful" | "more_please" | "disagree";
    }
  | {
      change: "moved";
      /**
       * What it was.
       */
      from: "useful" | "more_please" | "disagree";
      /**
       * What it is now.
       */
      to: "useful" | "more_please" | "disagree";
    };
