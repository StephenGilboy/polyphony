// Generated from crates/repertoire-wasm/schema/origin_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Where a Proposal came from, for its Approval form (D-465).
 */
export interface OriginWire {
  /**
   * The agents' Proposals that still have their text ([`agent_texts`]).
   */
  agents: [unknown, unknown, unknown, unknown][];
  /**
   * Which Tool made it, as its row says: `import` or `propose`.
   */
  made_by: string;
}
