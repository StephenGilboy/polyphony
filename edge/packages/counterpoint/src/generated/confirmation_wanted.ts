// Generated from crates/counterpoint/schema/confirmation_wanted.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What a Motif answered when it was asked to fix a list for a Confirmation.
 */
export type ConfirmationWanted =
  | {
      /**
       * The kind's counts.
       */
      counts: {
        [k: string]: number;
      };
      /**
       * The digest of the list.
       */
      digest: string;
      outcome: "fixed";
    }
  | {
      outcome: "not_fixed";
    };
