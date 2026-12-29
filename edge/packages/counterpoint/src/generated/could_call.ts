// Generated from crates/counterpoint/schema/could_call.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Whether an Owner page call could be made now, or why not. It tells the
 * Motif's state, so it is for a page whose Owner session is known good.
 */
export type CouldCall = "yes" | "locked_down" | "unavailable" | "disabled" | "offline";
