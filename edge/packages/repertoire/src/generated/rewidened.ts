// Generated from crates/repertoire-wasm/schema/rewidened.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A widened Lesson: the bytes to store in its place.
 */
export interface Rewidened {
  /**
   * The bytes `Record::to_bytes` wrote, as text; store exactly these.
   */
  stored_record: string;
}
