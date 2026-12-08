// Generated from crates/fugue-wasm/schema/split_index.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What the shell verifies: the key id, how many leading bytes of the text
 * the signature covers, and the 64 signature bytes.
 */
export interface SplitIndex {
  /**
   * The signature covers the text's first `input_len` bytes (ASCII).
   */
  input_len: number;
  /**
   * The key id the index names.
   */
  kid: string;
  /**
   * The Ed25519 signature.
   */
  signature: number[];
}
