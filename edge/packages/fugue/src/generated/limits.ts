// Generated from crates/fugue-wasm/schema/limits.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Every cap, for TypeScript.
 */
export interface Limits {
  /**
   * The most bytes each string argument may hold, by entry point and
   * argument.
   */
  bytes: {
    [k: string]: {
      [k: string]: number;
    };
  };
  /**
   * The most items each array argument may hold.
   */
  items: {
    [k: string]: {
      [k: string]: number;
    };
  };
  /**
   * The arguments passed as missing when over their cap, by entry point.
   */
  missing_over_cap: {
    [k: string]: string[];
  };
}
