// Generated from crates/counterpoint/schema/owner_backup_decision.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What a submitted backup code does.
 */
export type BackupDecision =
  | {
      kind: "Release";
    }
  | {
      kind: "Refuse";
      /**
       * The code was spent before.
       */
      spent_reuse: boolean;
    }
  | {
      kind: "Deny";
      /**
       * The code was spent before.
       */
      spent_reuse: boolean;
    }
  | {
      kind: "Locked";
    };
