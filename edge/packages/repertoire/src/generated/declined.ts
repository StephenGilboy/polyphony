// Generated from crates/repertoire-wasm/schema/declined.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A declined Proposal: its reference and the Owner's reason, to store
 * beside it. Nothing else changes.
 */
export interface Declined {
  /**
   * For `not_shareable` alone, the bytes to keep in the Proposal's place:
   * its reference and day, and no text (D-465). [`crate::my_proposal`]
   * takes them.
   */
  emptied?: string | null;
  /**
   * Why (D-345's closed set).
   */
  reason: "not_a_lesson" | "duplicate" | "not_shareable" | "wrong" | "not_now";
  /**
   * The Proposal's reference.
   */
  reference: string;
}
