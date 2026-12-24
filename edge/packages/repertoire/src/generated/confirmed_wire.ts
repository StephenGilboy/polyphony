// Generated from crates/repertoire-wasm/schema/confirmed_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What the Owner confirmed in the form: the hash of the text they saw, and
 * their own answers to its two extra boxes, `false` for one it didn't have.
 */
export interface ConfirmedWire {
  /**
   * The hash `approval` answered.
   */
  hash: string;
  /**
   * Whether the security box was ticked.
   */
  security: boolean;
  /**
   * Whether the Source label's box was ticked.
   */
  source: boolean;
}
