// Generated from crates/repertoire-wasm/schema/published.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A published Lesson: the exact bytes to store and its id.
 */
export interface Published {
  /**
   * The Lesson's id, `L-` and ten base32 characters.
   */
  id: string;
  /**
   * The bytes `Record::to_bytes` wrote, as text; store exactly these.
   */
  stored_record: string;
}
