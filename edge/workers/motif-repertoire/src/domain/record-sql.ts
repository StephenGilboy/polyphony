// The one spelling of a stored Lesson's rows (REP-0003, REP-0007): the SQL
// statements that store a Record, as plain pairs of text and bound
// parameters. The Worker binds them to its D1 (shell/storage.ts); staging's
// seed (development/live/repertoire/staging-seed/) sends the same pairs to
// D1's HTTP API, so a seeded Lesson's rows are an approved Lesson's rows.
// Nothing here decides anything: every value is the core's index_row's.

/**
 * What this reads of the core's generated IndexRow, which both callers pass
 * whole (so tsc holds the two together). Not imported: the staging job runs
 * this file, and the secret-reach walk (merge_reach.py) follows only plain
 * exports, not @polyphony/repertoire's per-platform ones.
 */
export type Indexed = {
  readonly id: string;
  readonly audience: string;
  readonly state: string;
  readonly search_text?: string | null;
  readonly public: boolean;
  readonly themes: readonly string[];
  readonly supersedes: readonly string[];
};

/** One statement and what it binds, in order: values only ever travel as parameters. */
export type Sql = readonly [sql: string, params: readonly string[]];

/**
 * The statements that store one Record and replace every row it had
 * (REP-0003 round 2, finding 2): delete the id's rows from both full-text
 * tables, `lesson_themes` and `links` (by `from_id`); upsert `lessons`
 * keeping its rowid; then insert exactly what `indexed` names (the public
 * full-text row only when the core says `public`). Re-running them is
 * safe, a Lesson narrowed to `owner` leaves the public table, and a
 * tombstone leaves both. Run them as one transaction, in order.
 */
export function recordSql(record: string, indexed: Indexed): Sql[] {
  const id = indexed.id;
  const rowid = "(SELECT rowid FROM lessons WHERE id = ?)";
  const statements: Sql[] = [
    [`DELETE FROM lesson_search WHERE rowid = ${rowid}`, [id]],
    [`DELETE FROM lesson_search_public WHERE rowid = ${rowid}`, [id]],
    ["DELETE FROM lesson_themes WHERE id = ?", [id]],
    ["DELETE FROM links WHERE from_id = ?", [id]],
    [
      "INSERT INTO lessons (id, record, audience, state) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT (id) DO UPDATE SET record = excluded.record, audience = excluded.audience, state = excluded.state",
      [id, record, indexed.audience, indexed.state],
    ],
  ];
  const text = indexed.search_text;
  if (typeof text === "string") {
    statements.push([`INSERT INTO lesson_search (rowid, id, text) VALUES (${rowid}, ?, ?)`, [id, id, text]]);
    if (indexed.public) statements.push([`INSERT INTO lesson_search_public (rowid, id, text) VALUES (${rowid}, ?, ?)`, [id, id, text]]);
  }
  for (const theme of new Set(indexed.themes)) statements.push(["INSERT INTO lesson_themes (id, theme) VALUES (?, ?)", [id, theme]]);
  for (const to of new Set(indexed.supersedes)) statements.push(["INSERT INTO links (from_id, to_id, from_audience) VALUES (?, ?, ?)", [id, to, indexed.audience]]);
  return statements;
}
