// Generated from crates/repertoire-wasm/schema/framed_proposal.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A Proposal framed for a model: `PROPOSAL_FRAMING` first, then the
 * security-change flag, the proposer's review note labelled as theirs,
 * then the proposed text as labelled data.
 */
export interface FramedProposal {
  /**
   * The framed text.
   */
  text: string;
}
