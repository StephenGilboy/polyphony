// Generated from crates/fugue-wasm/schema/checked_draft.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A draft the core checked: its slug, its version (the SHA-256 of `text`)
 * and its canonical text, which is what the shell stores.
 */
export interface CheckedDraft {
  /**
   * The Post's slug.
   */
  slug: string;
  /**
   * The canonical Post document.
   */
  text: string;
  /**
   * The SHA-256 of `text`, lowercase hex.
   */
  version: string;
}
