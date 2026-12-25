// Generated from crates/repertoire-wasm/schema/labels_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The Source labels on published Lessons and the sites they link to, for the
 * rules on a label's and a site's own box (D-450, D-451).
 */
export interface LabelsWire {
  /**
   * The labels on public Lessons.
   */
  public: string[];
  /**
   * The links' hosts of public Lessons.
   */
  public_sites: string[];
  /**
   * The labels on any Lesson the caller may see.
   */
  used: string[];
  /**
   * The links' hosts of any Lesson the caller may see.
   */
  used_sites: string[];
}
