// Generated from crates/antiphon-wasm/schema/limits.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Every cap, for TypeScript.
 */
export interface Limits {
  /**
   * The most UTF-8 bytes each string argument may hold, by entry point
   * and argument.
   */
  bytes: {
    [k: string]: {
      [k: string]: number;
    };
  };
  /**
   * The most UTF-8 bytes of model output the Worker copies into
   * `triage`'s model wire; for a longer output it sends
   * `{"too_large": true}` instead.
   */
  model_output: number;
}
