// Generated from crates/counterpoint/schema/lockdown_request.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What a request is, for Lockdown. JSON: its name.
 */
export type LockdownRequest =
  | "McpCall"
  | "Authorize"
  | "Token"
  | "Register"
  | "OAuthSignInLink"
  | "OwnerHoldRelease"
  | "GrantsLink"
  | "GrantsPage"
  | "GrantsRevoke"
  | "OwnerStep"
  | "BackupSet"
  | "Clear"
  | "Panic";
