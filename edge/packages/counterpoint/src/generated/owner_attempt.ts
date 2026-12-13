// Generated from crates/counterpoint/schema/owner_attempt.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Whether the shell may evaluate a code at all, given the failed codes
 * already counted for the Owner in the last hour.
 */
export type OwnerAttempt = "Evaluate" | "Locked";
