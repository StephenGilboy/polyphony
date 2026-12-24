// Generated from crates/repertoire-wasm/schema/labels_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The Source labels on published Lessons, for the rule on a label's own
 * box (D-450).
 */
export interface LabelsWire {
  /**
   * Those on public Lessons.
   */
  public: string[];
  /**
   * Those on any Lesson the caller may see.
   */
  used: string[];
}
