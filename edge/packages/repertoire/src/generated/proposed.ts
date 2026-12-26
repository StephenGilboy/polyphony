// Generated from crates/repertoire-wasm/schema/proposed.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A new Proposal: the exact bytes to store, its reference and whether it
 * touches a security control today.
 */
export interface Proposed {
  /**
   * The same of its What we learned.
   */
  learned_key: string;
  /**
   * Whether an agent's Proposal holds one of the Owner's private terms.
   * Then it is never stored, and the agent is told only when nothing else
   * is wrong with it. Always `false` for an import, whose private terms are
   * refused by name.
   */
  private_term: boolean;
  /**
   * The Proposal's reference, `P-` and ten base32 characters.
   */
  reference: string;
  /**
   * The core's `security_change` over this call's config and Records.
   */
  security_change: boolean;
  /**
   * The bytes `StoredProposal::to_bytes` wrote, as text; store exactly
   * these.
   */
  stored: string;
  /**
   * The core's `compare_key` of its title, to keep beside it: an import
   * with an agent's key is refused (D-465). Empty matches nothing.
   */
  title_key: string;
}
