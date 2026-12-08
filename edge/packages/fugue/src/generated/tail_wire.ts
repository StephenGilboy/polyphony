// Generated from crates/fugue-wasm/schema/tail_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The feed log's last entry.
 */
export interface TailWire {
  /**
   * Its feed time, in Unix seconds.
   */
  feed_time: number;
  /**
   * Its seq.
   */
  seq: number;
}
