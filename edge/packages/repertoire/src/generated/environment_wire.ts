// Generated from crates/repertoire-wasm/schema/environment_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Where the call runs, as the Worker passes it: the word itself (not JSON
 * text), from its own deploy variable (D-349). `local` is `wrangler dev`
 * and the tests. Anything else is `InvalidEnvironment`.
 */
export type EnvironmentWire = "local" | "staging" | "production";
