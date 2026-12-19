// Generated from crates/antiphon-wasm/schema/accepted.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What a send answers: the Stored Message to keep, exactly as written, and
 * the keys the Worker stores beside it.
 */
export interface Accepted {
  /**
   * The Category the visitor chose.
   */
  category: string;
  /**
   * The Duplicate key (the sender and the normalised request, hashed).
   */
  duplicate_key: string;
  /**
   * The revision of the form the Answers were checked against.
   */
  form_revision: string;
  /**
   * The Message's hash (SHA-256 of its canonical bytes, lower-case hex).
   */
  hash: string;
  /**
   * The Stored Message's canonical bytes (UTF-8 JSON text). Stored as
   * given and handed back as given; never parsed or built in TypeScript.
   */
  stored: string;
}
