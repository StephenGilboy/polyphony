// Generated from crates/repertoire-wasm/schema/caller_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Who is asking, as the Worker passes it to the reading exports (REP-0003,
 * FU-789): `subject` from verified claims (a SubjectId, or `chat`),
 * `owner` from the Worker's own `OWNER_SUBJECT_ID` deploy variable, never
 * a caller's value, and `groups`, the Group and person Audience ids from
 * membership rows (always `[]` until REP-0011). The Viewer is worked out
 * only in Rust ([`repertoire_core::viewer_for`]). Every key once; any
 * other shape is `InvalidViewer`, a malformed or unfilled Owner value
 * `InvalidOwner`, a Subject that is neither `InvalidSubject`.
 */
export interface CallerWire {
  /**
   * The caller's Group and person Audience ids, each once, at most
   * [`MAX_VIEWER_GROUPS`].
   */
  groups: string[];
  /**
   * The Worker's configured Owner SubjectId.
   */
  owner: string;
  /**
   * The verified Subject.
   */
  subject: string;
}
