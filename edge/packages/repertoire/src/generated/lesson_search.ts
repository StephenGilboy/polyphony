// Generated from crates/repertoire-wasm/schema/lesson_search.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * An FTS5 MATCH string. Only [`search_words`] and [`duplicate_words`] make
 * one, with every word a quoted FTS5 string, so no FTS5 or SQL syntax in
 * the words is ever read as such.
 */
export type SearchMatch = string;

/**
 * What one search looks for: Lessons with every word and, only when there
 * are none, the closest ones (FU-894). Both run against the same table with
 * the same Audiences and Themes ([`search_scope`]).
 */
export interface LessonSearch {
  /**
   * Finds the closest Lessons; `null` when no word tells Lessons apart.
   */
  close?: SearchMatch | null;
  /**
   * An FTS5 MATCH string. Only [`search_words`] and [`duplicate_words`] make
   * one, with every word a quoted FTS5 string, so no FTS5 or SQL syntax in
   * the words is ever read as such.
   */
  match: string;
}
