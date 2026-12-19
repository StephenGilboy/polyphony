// Generated from crates/repertoire-wasm/schema/added_sketch.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A new Sketch: the exact bytes to store, and its reference.
 */
export interface AddedSketch {
  /**
   * The Sketch's reference, `S-` and ten base32 characters.
   */
  id: string;
  /**
   * The bytes `Sketch::to_bytes` wrote, as text; store exactly these.
   */
  stored: string;
}
