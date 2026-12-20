// Repertoire's storage (REP-0003): D1 `DB` (migrations/). Every query is
// parameterised and every read has a LIMIT. Nothing here decides anything:
// what a row's Audience, state, text, Themes and links are comes from
// repertoire-core's index_row, and every Record read goes back to the core,
// which checks it again. Audience filters are the core's search_scope,
// bound as one JSON parameter (json_each), never compared here.

// The parts of workerd's D1 binding Repertoire uses, declared here rather
// than pulling in @cloudflare/workers-types.
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

/** What index_row gave for one stored Record (the core's IndexRow). */
export type Indexed = {
  readonly id: string;
  readonly audience: string;
  readonly state: "published" | "withdrawn";
  readonly public: boolean;
  readonly search_text?: string | null | undefined;
  readonly supersedes: readonly string[];
  readonly themes: readonly string[];
};

/**
 * The Audiences a load may return, from the core's search_scope: `"all"`
 * (the Owner: no filter) or the Audience words, bound as one JSON array.
 */
export type Audiences = "all" | readonly string[];

/** The most incoming-link Records repertoire.read loads: 1 + 5 + 58 = MAX_RECORDS_PER_CALL (64). */
export const READ_INCOMING_CAP = 58;

/** The "all Audiences" branch is taken only on the core's `"all"`; otherwise the words are one bound JSON parameter. */
function audienceParams(audiences: Audiences): [number, string] {
  return audiences === "all" ? [1, "[]"] : [0, JSON.stringify(audiences)];
}

const AUDIENCE_FILTER = "(?1 = 1 OR l.audience IN (SELECT value FROM json_each(?2)))";

/** One RepertoireStore per env object, never a module-level variable. */
export class RepertoireStore {
  constructor(private readonly db: D1Database) {}

  /**
   * The stored Record of Lesson `id`, exactly as stored, when its Audience
   * is one `audiences` names; otherwise none, so a hidden Lesson is never
   * read (the core checks the Record's own Audience again).
   */
  async record(id: string, audiences: Audiences): Promise<string | undefined> {
    const [all, words] = audienceParams(audiences);
    const row = await this.db
      .prepare(`SELECT l.record AS record FROM lessons l WHERE l.id = ?3 AND ${AUDIENCE_FILTER} LIMIT 1`)
      .bind(all, words, id)
      .first<{ record: unknown }>();
    return row !== null && typeof row.record === "string" ? row.record : undefined;
  }

  /** The stored Records of `ids` whose Audience `audiences` names, each once, in no promised order. */
  async records(ids: readonly string[], audiences: Audiences): Promise<string[]> {
    if (ids.length === 0) return [];
    const [all, words] = audienceParams(audiences);
    const unique = [...new Set(ids)];
    const { results } = await this.db
      .prepare(`SELECT l.record AS record FROM lessons l WHERE l.id IN (SELECT value FROM json_each(?3)) AND ${AUDIENCE_FILTER} ORDER BY l.id LIMIT ?4`)
      .bind(all, words, JSON.stringify(unique), unique.length)
      .all<{ record: unknown }>();
    return results.flatMap((r) => (typeof r.record === "string" ? [r.record] : []));
  }

  /**
   * The stored Records of the Lessons that supersede `id` and whose Audience
   * `audiences` names: the lowest `from_id`s first, at most `cap`. A hidden
   * linker is filtered out in SQL, before the cap, so it never takes a slot.
   */
  async linkers(id: string, audiences: Audiences, cap: number): Promise<string[]> {
    const [all, words] = audienceParams(audiences);
    const { results } = await this.db
      .prepare(
        "SELECT l.record AS record FROM links k JOIN lessons l ON l.id = k.from_id " +
          "WHERE k.to_id = ?3 AND (?1 = 1 OR k.from_audience IN (SELECT value FROM json_each(?2))) AND " +
          AUDIENCE_FILTER +
          " ORDER BY k.from_id LIMIT ?4",
      )
      .bind(all, words, id, cap)
      .all<{ record: unknown }>();
    return results.flatMap((r) => (typeof r.record === "string" ? [r.record] : []));
  }

  /**
   * Stores one Record and replaces every row it had (REP-0003 round 2,
   * finding 2), in one D1 batch: deletes the id's rows from both full-text
   * tables, `lesson_themes` and `links` (by `from_id`); upserts `lessons`
   * keeping its rowid; then inserts exactly what `indexed` names (the
   * public full-text row only when the core says `public`). Re-running it
   * is safe, a Lesson narrowed to `owner` leaves the public table, and a
   * tombstone leaves both. For tests and REP-0007's seed only: no Tool
   * calls it.
   */
  async storeRecord(record: string, indexed: Indexed): Promise<void> {
    const db = this.db;
    const id = indexed.id;
    const rowid = "(SELECT rowid FROM lessons WHERE id = ?)";
    const statements: D1PreparedStatement[] = [
      db.prepare(`DELETE FROM lesson_search WHERE rowid = ${rowid}`).bind(id),
      db.prepare(`DELETE FROM lesson_search_public WHERE rowid = ${rowid}`).bind(id),
      db.prepare("DELETE FROM lesson_themes WHERE id = ?").bind(id),
      db.prepare("DELETE FROM links WHERE from_id = ?").bind(id),
      db
        .prepare(
          "INSERT INTO lessons (id, record, audience, state) VALUES (?, ?, ?, ?) " +
            "ON CONFLICT (id) DO UPDATE SET record = excluded.record, audience = excluded.audience, state = excluded.state",
        )
        .bind(id, record, indexed.audience, indexed.state),
    ];
    const text = indexed.search_text;
    if (typeof text === "string") {
      statements.push(db.prepare(`INSERT INTO lesson_search (rowid, id, text) VALUES (${rowid}, ?, ?)`).bind(id, id, text));
      if (indexed.public) statements.push(db.prepare(`INSERT INTO lesson_search_public (rowid, id, text) VALUES (${rowid}, ?, ?)`).bind(id, id, text));
    }
    for (const theme of new Set(indexed.themes)) statements.push(db.prepare("INSERT INTO lesson_themes (id, theme) VALUES (?, ?)").bind(id, theme));
    for (const to of new Set(indexed.supersedes)) statements.push(db.prepare("INSERT INTO links (from_id, to_id, from_audience) VALUES (?, ?, ?)").bind(id, to, indexed.audience));
    await db.batch(statements);
  }
}
