// Generated from crates/repertoire-wasm/schema/declined.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A declined Proposal: its reference and the Owner's reason, to store
 * beside it. Nothing else changes.
 */
export interface Declined {
  /**
   * Why (D-345's closed set).
   */
  reason: "not_a_lesson" | "duplicate" | "not_shareable" | "wrong" | "not_now";
  /**
   * The Proposal's reference.
   */
  reference: string;
}
