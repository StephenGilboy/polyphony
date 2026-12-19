// Generated from crates/repertoire-wasm/schema/proposed.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A new Proposal: the exact bytes to store, its reference and whether it
 * touches a security control today.
 */
export interface Proposed {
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
}
