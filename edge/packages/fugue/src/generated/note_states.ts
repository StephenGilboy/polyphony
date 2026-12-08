// Generated from crates/fugue-wasm/schema/note_states.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type NoteStates = NoteStateWire[];

/**
 * A `notes` row's state, as the sync reads it.
 */
export interface NoteStateWire {
  /**
   * The SHA-256 stored with it.
   */
  body_sha256: string;
  /**
   * Its id.
   */
  id: string;
  /**
   * Whether it is published.
   */
  published: boolean;
}
