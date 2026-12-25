// Generated from crates/repertoire-wasm/schema/confirmed_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What the Owner confirmed in the form: the hash of the text they saw, and
 * their own answers to its extra boxes, `false` for one it didn't have.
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
   * The sites whose own boxes were ticked, by the names the form gave
   * them, at most `MAX_EVIDENCE`.
   */
  sites: string[];
  /**
   * Whether the Source label's box was ticked.
   */
  source: boolean;
}
