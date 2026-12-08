// Generated from crates/fugue-wasm/schema/append_items.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type AppendItems = AppendWire[];

/**
 * A Note or featured Response to append, with the time it asks for.
 */
export interface AppendWire {
  /**
   * When it was published or featured, in Unix seconds.
   */
  at: number;
  /**
   * Its id.
   */
  id: string;
}
