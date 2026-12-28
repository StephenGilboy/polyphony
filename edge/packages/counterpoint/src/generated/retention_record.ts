// Generated from crates/counterpoint/schema/retention_record.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The kinds of record Fermata keeps about a Visitor: a closed list, so the
 * retention run (FER-0010) matches every one.
 */
export type RetentionRecord =
  | "sign_in_link"
  | "email"
  | "subject_id"
  | "last_used"
  | "audit_log"
  | "pending_owner_grant"
  | "grants_session"
  | "owner_session"
  | "owner_confirmation"
  | "owner_held_request"
  | "retired_refresh_token";
