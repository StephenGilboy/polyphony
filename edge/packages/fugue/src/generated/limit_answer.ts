// Generated from crates/fugue-wasm/schema/limit_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What a limit check says.
 */
export type LimitAnswer = "allowed" | "slow_down" | "full";
