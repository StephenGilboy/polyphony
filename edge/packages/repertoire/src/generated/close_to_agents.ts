// Generated from crates/repertoire-wasm/schema/close_to_agents.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type ProposalRef = string;

/**
 * Which agents' Proposals each given one is close to.
 */
export interface CloseToAgents {
  /**
   * For each Proposal, in the order given, up to three references.
   */
  close: ProposalRef[][];
}
