// Generated from crates/antiphon-wasm/schema/corrected.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What `correct` answers.
 */
export interface Corrected {
  /**
   * The Stored correction's canonical bytes (UTF-8 JSON text), to keep as
   * given. The same text as before means nothing changed.
   */
  stored_correction: string;
}
