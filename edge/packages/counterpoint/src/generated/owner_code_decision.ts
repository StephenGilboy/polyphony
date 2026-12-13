// Generated from crates/counterpoint/schema/owner_code_decision.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What a submitted Owner code does.
 */
export type CodeDecision =
  | {
      kind: "Release";
      /**
       * The step to record as used.
       */
      step: number;
    }
  | {
      kind: "Refuse";
    }
  | {
      kind: "Deny";
    }
  | {
      kind: "Locked";
    };
