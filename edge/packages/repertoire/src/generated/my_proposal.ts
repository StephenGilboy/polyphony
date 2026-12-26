// Generated from crates/repertoire-wasm/schema/my_proposal.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One of the agents' Proposals, as `my_proposals` lists it (D-420): never a
 * title or other proposed text, since the list crosses projects.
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
   * Its Source label.
   */
  source:
    | {
        /**
         * The label.
         */
        label: string;
        source: "known";
      }
    | {
        source: "new";
      }
    | {
        source: "deleted";
      };
}
