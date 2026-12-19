// Generated from crates/repertoire-wasm/schema/my_proposal.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One of the proposer's own Proposals, as `my_proposals` lists it: the
 * reference, the proposer's own title and the day.
 */
export interface MyProposal {
  /**
   * The day it was proposed.
   */
  proposed: string;
  /**
   * The reference.
   */
  reference: string;
  /**
   * The title the proposer wrote.
   */
  title: string;
}
