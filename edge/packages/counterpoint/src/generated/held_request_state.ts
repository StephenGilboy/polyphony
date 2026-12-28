// Generated from crates/counterpoint/schema/held_request_state.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Where a Held owner request stands. JSON: its name. The Owner is told only
 * whether it is `Open`; the reasons are for tests and logs.
 */
export type HeldRequestState = "Open" | "Used" | "Expired" | "NoTriesLeft" | "LockedSince" | "Outranked";
