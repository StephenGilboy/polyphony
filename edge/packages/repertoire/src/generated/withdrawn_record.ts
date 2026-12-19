// Generated from crates/repertoire-wasm/schema/withdrawn_record.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A withdrawn Lesson: the tombstone's exact bytes to store in the
 * Lesson's place.
 */
export interface WithdrawnRecord {
  /**
   * The bytes `Record::to_bytes` wrote, as text; store exactly these.
   */
  stored_record: string;
}
