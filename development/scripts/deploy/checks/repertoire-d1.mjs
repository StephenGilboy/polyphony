// Repertoire's real-D1 check (REP-0007 PR 2, FU-360): run on staging while
// Repertoire is held and its storage prepared (held.json's prepare_storage),
// after its migrations and before its seed or any Worker deploy, and on every
// deploy of Repertoire after its migrations (D-356). It reads sqlite_master
// once and names every table, index and trigger its migrations make that is
// missing, and every trigger that isn't the migrations' own text (a trigger
// is what keeps Repertoire's Audit log append-only, D-345, and what an agent
// handed in from being approved, D-465). It writes
// nothing, so it is the same in full and schema only.
//
// exec(statements) runs the statements as one batch and answers { ok, rows }
// (rows: the last statement's). Problems name the object, never a value.

const refuses = (name, when, why = "curation_log is append-only") => `CREATE TRIGGER ${name} ${when} BEGIN SELECT RAISE(ABORT, '${why}'); END`;

/** Every table and index Repertoire's migrations make, and each trigger's text (a test checks these against the migrations). */
export const REPERTOIRE_D1_CHECK = Object.freeze({
  tables: Object.freeze(["lessons", "links", "lesson_themes", "lesson_search", "lesson_search_public", "proposals", "curation_log", "approval_requests", "write_guard", "propose_days"]),
  indexes: Object.freeze(["lessons_audience", "links_to", "lesson_themes_theme", "proposals_state", "proposals_from_agents", "approval_requests_expires"]),
  triggers: Object.freeze({
    curation_log_no_update: refuses("curation_log_no_update", "BEFORE UPDATE ON curation_log"),
    curation_log_no_delete: refuses("curation_log_no_delete", "BEFORE DELETE ON curation_log"),
    curation_log_no_replace: refuses("curation_log_no_replace", "BEFORE INSERT ON curation_log WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM curation_log WHERE id = NEW.id)"),
    proposals_agents_not_approved: refuses("proposals_agents_not_approved", "BEFORE UPDATE ON proposals WHEN NEW.state = 'approved' AND OLD.made_by <> 'import'", "an agent handed in this Proposal: it is not approved here"),
    proposals_made_by_fixed: refuses("proposals_made_by_fixed", "BEFORE UPDATE ON proposals WHEN NEW.made_by <> OLD.made_by", "who made a Proposal never changes"),
  }),
});

/** SQL with every run of white space as one space, as the lists above spell it. */
export const oneLine = (sql) => String(sql ?? "").replace(/\s+/g, " ").trim().replace(/;$/, "");

/** The problems with Repertoire's D1, none of them a value; [] when sound. */
export async function runRepertoireD1Check(exec) {
  const r = await exec(["SELECT type, name, sql FROM sqlite_master WHERE type IN ('table', 'index', 'trigger')"]);
  if (!r?.ok) return ["reading the schema failed"];
  const have = new Map((r.rows ?? []).map((row) => [`${row.type}:${row.name}`, row.sql]));
  const problems = [];
  for (const t of REPERTOIRE_D1_CHECK.tables) if (!have.has(`table:${t}`)) problems.push(`table ${t} is missing`);
  for (const i of REPERTOIRE_D1_CHECK.indexes) if (!have.has(`index:${i}`)) problems.push(`index ${i} is missing`);
  for (const [t, sql] of Object.entries(REPERTOIRE_D1_CHECK.triggers)) {
    if (!have.has(`trigger:${t}`)) problems.push(`trigger ${t} is missing`);
    else if (oneLine(have.get(`trigger:${t}`)) !== sql) problems.push(`trigger ${t} is not the one the migrations make`);
  }
  return problems;
}
