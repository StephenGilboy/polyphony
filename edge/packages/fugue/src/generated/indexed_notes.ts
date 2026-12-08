// Generated from crates/fugue-wasm/schema/indexed_notes.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type IndexedNotes = IndexedNoteWire[];

/**
 * A row of the full-text index's Note table.
 */
export interface IndexedNoteWire {
  /**
   * The hash it was indexed at.
   */
  body_sha256: string;
  /**
   * Its id.
   */
  id: string;
}
