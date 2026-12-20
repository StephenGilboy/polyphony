// Generated from crates/repertoire-wasm/schema/search_words_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The MATCH string for a search's words.
 */
export interface SearchWordsAnswer {
  /**
   * The FTS5 MATCH string, to bind as one parameter.
   */
  match: string;
}
