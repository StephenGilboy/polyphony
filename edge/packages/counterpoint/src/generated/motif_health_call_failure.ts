// Generated from crates/counterpoint/schema/motif_health_call_failure.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The only call outcomes an isolate breaker counts. An answered call,
 * including a Tool error or refused input, is `None` and closes it, so a
 * caller can't open a Motif's circuit by making its own calls fail.
 */
export type CallFailure = "Transport" | "Timeout";
