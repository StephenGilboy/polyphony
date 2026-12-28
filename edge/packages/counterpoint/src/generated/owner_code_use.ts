// Generated from crates/counterpoint/schema/owner_code_use.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Everything an Owner code does: a closed list. JSON: its `snake_case`
 * name, or `{"confirm": kind}`.
 */
export type OwnerCodeUse =
  | "owner_step"
  | "release_grant"
  | "switch_lockdown"
  | "new_authenticator"
  | "confirm_authenticator"
  | "new_backup_codes"
  | {
      confirm: ConfirmationKind;
    };
/**
 * What a Confirmation can be for: a closed list. A story that needs another
 * kind adds it here, with its words, its counts and where it returns to.
 */
export type ConfirmationKind = "lessons_review";
