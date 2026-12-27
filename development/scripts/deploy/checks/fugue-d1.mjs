// Fugue's real-D1 check (FUG-0011 PR 3, FU-360): run on staging while Fugue
// is held and its storage prepared (held.json's prepare_storage), after its
// migrations and before any Worker deploys, and on every deploy of Fugue
// after its migrations (D-356). Fugue's schema has no triggers, so in full
// and schema-only alike it reads sqlite_master once and names every table
// and index its migrations make that is missing. It writes nothing, so it
// needs no synthetic rows on either environment.
//
// exec(statements) runs the statements as one batch and answers { ok, rows }
// (rows: the last statement's). Problems name the table or index, never a value.

/** Every table and index Fugue's migrations make (a test checks these lists against the migrations). */
export const FUGUE_D1_CHECK = Object.freeze({
  tables: Object.freeze([
    "notes",
    "feed_log",
    "index_state",
    "search_posts",
    "search_notes",
    "search_state",
    "responses",
    "reactions",
    "votes",
    "muted_senders",
    "drop_counts",
    "duplicate_keys",
    "post_drafts",
    "post_history",
    "sends",
    "page_drafts",
    "page_history",
    "page_index_state",
    "confirmations",
    "draft_codes",
    "draft_links",
  ]),
  indexes: Object.freeze([
    "feed_log_post",
    "feed_log_note",
    "responses_featured",
    "drop_counts_sender",
    "sends_sender",
    "sends_sender_post",
    "sends_kind",
    "responses_sender",
    "confirmations_expires",
    "draft_links_code",
    "draft_links_ends",
  ]),
});

/** The problems with Fugue's D1, none of them a value; [] when sound. The CLI's { schemaOnly } changes nothing: the check only reads. */
export async function runFugueD1Check(exec) {
  const r = await exec(["SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index')"]);
  if (!r?.ok) return ["reading the schema failed"];
  const have = new Set((r.rows ?? []).map((row) => `${row.type}:${row.name}`));
  const problems = [];
  for (const t of FUGUE_D1_CHECK.tables) if (!have.has(`table:${t}`)) problems.push(`table ${t} is missing`);
  for (const i of FUGUE_D1_CHECK.indexes) if (!have.has(`index:${i}`)) problems.push(`index ${i} is missing`);
  return problems;
}
