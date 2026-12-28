// Generated from crates/counterpoint/schema/inbox_try.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What a typed inbox code does.
 */
export type InboxTry =
  | {
      kind: "Make";
    }
  | {
      kind: "Wrong";
      /**
       * Tries left, at least one.
       */
      left: number;
    }
  | {
      kind: "End";
    };
