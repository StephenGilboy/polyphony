// Generated from crates/repertoire-wasm/schema/index_row.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type LessonId = string;

/**
 * What one stored Record puts in the Library's tables. The Worker stores
 * exactly this and compares no Audience strings itself.
 */
export interface IndexRow {
  /**
   * Its Audience word (`lessons.audience`, and `links.from_audience`
   * for its Supersede links).
   */
  audience: string;
  /**
   * The Lesson id.
   */
  id: string;
  /**
   * Whether its text also goes in the public full-text table: a
   * published Lesson whose Audience is `public`.
   */
  public: boolean;
  /**
   * The plain text for the full-text tables: title, Applies when, what
   * happened, what was learned and Themes, never Evidence. `None` for a
   * tombstone, which is in neither table.
   */
  search_text?: string | null;
  /**
   * Published or withdrawn.
   */
  state: "published" | "withdrawn";
  /**
   * The earlier Lessons it supersedes (`links.to_id`), in stored order.
   */
  supersedes: LessonId[];
  /**
   * Its Theme words (`lesson_themes`); none for a tombstone.
   */
  themes: string[];
}
