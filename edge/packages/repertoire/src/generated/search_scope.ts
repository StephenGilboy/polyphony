// Generated from crates/repertoire-wasm/schema/search_scope.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type Audience = string;

/**
 * Where a search looks: a table and the Audiences it may return.
 */
export interface SearchScope {
  /**
   * The Audiences.
   */
  audiences: "all" | Audience[];
  /**
   * The full-text table.
   */
  table: "public" | "all";
}
