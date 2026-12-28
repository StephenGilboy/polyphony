// FU-440's real-D1 check (FER-0004, D-245, D-255, D-256, D-356): run by every
// deploy against Fermata's D1, after its migrations and before any Worker is
// deployed (FU-498): in full on staging, whether Fermata is deployed or held
// (held.json's prepare_storage), and schema only on production, which never
// gets the synthetic rows. In full it proves on real D1 what
// FER-0002 and FER-0004 proved locally: the fifty triggers and
// twenty indexes exist (FER-0003 PR 2 added three, FER-0005 six and the second
// one-end index, FER-0007 five and the one-live index, FER-0008 six and two,
// FER-0009 eight and one, which it lists but never writes a row for, FER-0010
// five indexes, FER-0012 three triggers and two indexes and FER-0013 eight and
// four, all listed only, and FER-0019 three and three, listed only); an Audit entry can't be updated, replaced by id (recursive
// triggers on or off), back-dated or deleted, and a Grant can't end twice;
// a Sign-in link is consumed once and can't be set back or re-issued; a
// last-used row needs its granted entry; a token_hash is 64 hex, never a raw
// token or NULL.
//
// Idempotent: its synthetic rows (a fixture SubjectId, an example.test
// address, no real person) are made only when absent; a later run re-runs
// every refusal against them and adds nothing. They stay on staging: the
// entries for D-39's year, the link until FER-0010's retention. The granted
// entry's Grant id names the half-year (syntheticGrantId), so the DELETE
// check always runs against an entry younger than D-39's year (an older one
// may be deleted, and the check would then delete it): one new synthetic
// entry per half-year, and nothing else is ever added.
//
// The CLI runs each exec in turn (spawnSync), so the consume check proves a
// used link is never returned again, not a race; the race is FER-0002's
// guarded UPDATE ... RETURNING, tested concurrently in Fermata's Workers pool.
//
// exec(statements) runs the statements as one atomic batch and answers
// { ok, rows } (rows: the last statement's). Every value is a literal here;
// nothing comes from outside. Problems name the check, never a value.

const SUBJECT = "fermata-d1-check-synthetic-subject-AAAAAAAA";
/** The synthetic granted entry's Grant id for the half-year holding `now` (UTC). */
export function syntheticGrantId(now) {
  return `fermata-d1-check-grant-${now.getUTCFullYear()}h${now.getUTCMonth() < 6 ? 1 : 2}`;
}
const ENDED = "fermata-d1-check-ended";
const ORPHAN = "fermata-d1-check-orphan";
const LINK = "fd1c".repeat(16);
const EMAIL = "d1-check@example.test";
const CLIENT = "fermata-d1-check";

export const FERMATA_D1_CHECK = Object.freeze({
  triggers: Object.freeze([
    "last_used_from_granted",
    "audit_log_no_update",
    "audit_log_no_replace",
    "audit_log_time_is_now",
    "audit_log_retention_only",
    "sign_in_links_used_once",
    "sign_in_links_hash_fixed",
    "sign_in_links_issued_once",
    // FER-0003 PR 2 (migration 0004, D-266): a link's request is its own, fixed, and goes with its link.
    "sign_in_link_requests_for_a_link",
    "sign_in_link_requests_fixed",
    "sign_in_link_requests_follow_link",
    // FER-0005 (migration 0005, D-325): one purpose per link, fixed Grants link requests and sessions.
    "grants_link_requests_for_a_link",
    "grants_link_requests_one_purpose",
    "sign_in_link_requests_one_purpose",
    "grants_link_requests_fixed",
    "grants_link_requests_follow_link",
    "grants_sessions_fixed",
    // FER-0007 (migration 0006, D-34): a Pending owner grant is fixed and ends once, the used step only moves forward, attempts are fixed.
    "pending_owner_grants_fixed",
    "owner_totp_state_forward",
    "owner_code_failures_fixed",
    // FER-0007 PR 4b (migration 0007): the used step is never deleted or replaced at or below itself.
    "owner_totp_state_no_delete",
    "owner_totp_state_no_reset",
    // FER-0008 (migration 0008, D-36): a backup set is replaced once and a code is spent once, only from the live set; nothing is deleted.
    "owner_backup_sets_fixed",
    "owner_backup_sets_no_delete",
    "owner_backup_codes_fixed",
    "owner_backup_codes_no_delete",
    "owner_backup_codes_spend_live",
    "owner_backup_codes_join_live",
    // FER-0009 (migration 0011, D-360): Lockdown's rows alternate from on, keep D1's time, move forward and are fixed but for alerted_at; a hold's mark is written once. Listed only: a synthetic row would turn staging's Lockdown on.
    "lockdown_events_alternate",
    "lockdown_events_time_is_now",
    "lockdown_events_forward",
    "lockdown_events_no_replace",
    "lockdown_events_fixed",
    "lockdown_events_no_delete",
    "pending_owner_grant_marks_fixed",
    "pending_owner_grant_marks_once",
    // FER-0012 (migration 0013, D-374): an authenticator's enrolment is born pending, changes only as confirmed or replaced, and is never deleted. Listed only.
    "owner_totp_enrolments_born_pending",
    "owner_totp_enrolments_fixed",
    "owner_totp_enrolments_no_delete",
    // FER-0013 (migration 0015, D-426): an Owner session begins once and unused, its times are never ahead of D1's, and only last_seen moves, forward. Listed only.
    "owner_sessions_begin",
    "owner_sessions_not_ahead",
    "owner_sessions_seen_not_ahead",
    "owner_sessions_fixed",
    // FER-0013 (migration 0016, D-426): an Owner confirmation begins open in a session that is there, is confirmed once and then used once, and goes with its session. Listed only.
    "owner_confirmations_begin",
    "owner_confirmations_not_ahead",
    "owner_confirmations_steps",
    "owner_confirmations_follow_session",
    // FER-0019 (migration 0017, D-441): a held request begins open in a verified session, its times are never ahead of D1's, and only its counts rise until it ends once. Listed only.
    "owner_held_requests_begin",
    "owner_held_requests_not_ahead",
    "owner_held_requests_fixed",
  ]),
  // FER-0010 (migration 0012, D-364): the retention run's indexes.
  indexes: Object.freeze([
    "audit_log_one_end",
    "audit_log_one_end_v2",
    "pending_owner_grants_one_live",
    "owner_backup_sets_one_live",
    "owner_backup_codes_spent_by",
    "lockdown_events_on",
    "sign_in_links_created",
    "grants_sessions_created",
    "retired_refresh_tokens_grant",
    "subjects_created",
    "audit_log_at",
    // FER-0013 (migration 0015): the retention run, and ending a Subject's other sessions.
    "owner_sessions_created",
    "owner_sessions_subject",
    // FER-0012 (migration 0013): one live authenticator, and an Owner's enrolments by time.
    "owner_totp_enrolments_one_live",
    "owner_totp_enrolments_by_owner",
    // FER-0013 (migration 0016): one Owner confirmation per session and kind, and the retention run.
    "owner_confirmations_one",
    "owner_confirmations_opened",
    // FER-0019 (migration 0017): one open held request per session, one per enrolment, and the retention run.
    "owner_held_requests_one_open",
    "owner_held_requests_enrolment",
    "owner_held_requests_created",
  ]),
  subjectId: SUBJECT,
  linkHash: LINK,
});

const q = (s) => `'${s}'`;
const CONSUME = `UPDATE sign_in_links SET used_at = unixepoch() WHERE token_hash = ${q(LINK)} AND used_at IS NULL RETURNING email, created_at`;

/**
 * Runs the check; answers its problems (empty when everything holds). `now` picks the half-year's synthetic Grant.
 * `schemaOnly` (production, D-356) reads the schema and writes nothing: every trigger and index must exist.
 */
export async function runFermataD1Check(exec, { now = new Date(), schemaOnly = false } = {}) {
  const GRANT = syntheticGrantId(now);
  const ENTRY = `SELECT id, at, event, subject_id, grant_id, client_id, client_name, scopes FROM audit_log WHERE grant_id = ${q(GRANT)} AND event = 'granted' ORDER BY id LIMIT 1`;
  const problems = [];
  const must = async (what, statements) => {
    const r = await exec(statements);
    if (!r.ok) problems.push(`${what} failed`);
    return r;
  };
  const refused = async (what, statements) => {
    const r = await exec(statements);
    if (r.ok) problems.push(`${what} was not refused`);
  };

  // 1. The schema: every trigger and the one-end index.
  const schema = await must("reading the schema", ["SELECT type, name FROM sqlite_master WHERE type IN ('trigger', 'index')"]);
  const names = new Set((schema.rows ?? []).map((r) => r.name));
  for (const t of FERMATA_D1_CHECK.triggers) if (!names.has(t)) problems.push(`trigger ${t} is missing`);
  for (const i of FERMATA_D1_CHECK.indexes) if (!names.has(i)) problems.push(`index ${i} is missing`);
  if (schemaOnly) return problems;

  // 2. The Audit log: one synthetic entry, made once.
  await must("seeding the synthetic Audit entry", [
    `INSERT INTO audit_log (event, subject_id, grant_id, client_id, client_name, scopes) SELECT 'granted', ${q(SUBJECT)}, ${q(GRANT)}, ${q(CLIENT)}, 'Fermata D1 check', 'echo:read' WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE grant_id = ${q(GRANT)} AND event = 'granted')`,
  ]);
  const before = await must("reading the synthetic Audit entry", [ENTRY]);
  const entry = before.rows?.[0];
  if (entry === undefined) {
    problems.push("the synthetic Audit entry can't be read back");
    return problems;
  }
  const id = Number(entry.id);
  if (!Number.isSafeInteger(id)) {
    problems.push("the synthetic Audit entry has no integer id");
    return problems;
  }
  await refused("an UPDATE of an Audit entry (audit_log_no_update)", [`UPDATE audit_log SET scopes = 'fugue:read' WHERE id = ${id}`]);
  // A refused batch would pass refused() whatever refused it: D1 must take the PRAGMA on its own first.
  for (const mode of ["ON", "OFF"]) await must(`PRAGMA recursive_triggers = ${mode} on its own`, [`PRAGMA recursive_triggers = ${mode}`]);
  for (const mode of ["ON", "OFF"]) {
    await refused(`INSERT OR REPLACE of an Audit entry by id with recursive_triggers ${mode} (audit_log_no_replace)`, [
      `PRAGMA recursive_triggers = ${mode}`,
      `INSERT OR REPLACE INTO audit_log (id, event, subject_id, grant_id, client_id, client_name, scopes) VALUES (${id}, 'granted', ${q(SUBJECT)}, ${q(GRANT)}, ${q(CLIENT)}, 'Replaced', 'echo:read')`,
    ]);
  }
  await refused("an Audit entry dated a day back (audit_log_time_is_now)", [
    `INSERT INTO audit_log (at, event, subject_id, grant_id, client_id, client_name, scopes) VALUES (unixepoch() - 86400, 'refreshed', ${q(SUBJECT)}, ${q(GRANT)}, ${q(CLIENT)}, 'Fermata D1 check', 'echo:read')`,
  ]);
  await refused("a DELETE of a young Audit entry (audit_log_retention_only)", [`DELETE FROM audit_log WHERE id = ${id}`]);
  await must("seeding the synthetic ended Grant", [
    `INSERT INTO audit_log (event, subject_id, grant_id, client_id, client_name, scopes) SELECT 'expired', ${q(SUBJECT)}, ${q(ENDED)}, ${q(CLIENT)}, 'Fermata D1 check', 'echo:read' WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE grant_id = ${q(ENDED)} AND event IN ('revoked', 'expired'))`,
  ]);
  await refused("a second end entry for one Grant (audit_log_one_end)", [
    `INSERT INTO audit_log (event, subject_id, grant_id, client_id, client_name, scopes) VALUES ('revoked', ${q(SUBJECT)}, ${q(ENDED)}, ${q(CLIENT)}, 'Fermata D1 check', 'echo:read')`,
  ]);
  await refused("an Owner's revoke of an ended Grant (audit_log_one_end_v2)", [
    `INSERT INTO audit_log (event, subject_id, grant_id, client_id, client_name, scopes) VALUES ('revoked_by_owner', ${q(SUBJECT)}, ${q(ENDED)}, ${q(CLIENT)}, 'Fermata D1 check', 'echo:read')`,
  ]);
  const after = await must("reading the synthetic Audit entry again", [ENTRY]);
  if (JSON.stringify(after.rows?.[0]) !== JSON.stringify(entry)) problems.push("the synthetic Audit entry changed");

  // 3. A Sign-in link: consumed once, never set back or issued again.
  await must("seeding the synthetic Sign-in link", [
    `INSERT INTO sign_in_links (token_hash, email, created_at) SELECT ${q(LINK)}, ${q(EMAIL)}, unixepoch() WHERE NOT EXISTS (SELECT 1 FROM sign_in_links WHERE token_hash = ${q(LINK)})`,
  ]);
  const state = await must("reading the synthetic Sign-in link", [`SELECT used_at FROM sign_in_links WHERE token_hash = ${q(LINK)}`]);
  const unused = state.rows?.[0] !== undefined && state.rows[0].used_at === null;
  if (unused) {
    const first = await exec([CONSUME]);
    const second = await exec([CONSUME]);
    const got = [first, second].reduce((n, r) => n + (r.ok ? (r.rows ?? []).length : 0), 0);
    if (got !== 1) problems.push(`two consumes in turn returned ${got === 0 ? "no row" : "the row twice"}, not exactly one`);
  }
  await refused("setting a used link's used_at back (sign_in_links_used_once)", [`UPDATE sign_in_links SET used_at = NULL WHERE token_hash = ${q(LINK)}`]);
  await refused("changing a link's email (sign_in_links_hash_fixed)", [`UPDATE sign_in_links SET email = 'other@example.test' WHERE token_hash = ${q(LINK)}`]);
  for (const mode of ["ON", "OFF"]) {
    for (const verb of ["INSERT OR REPLACE INTO", "REPLACE INTO"]) {
      await refused(`${verb} sign_in_links with its hash, recursive_triggers ${mode} (sign_in_links_issued_once)`, [
        `PRAGMA recursive_triggers = ${mode}`,
        `${verb} sign_in_links (token_hash, email, created_at) VALUES (${q(LINK)}, ${q(EMAIL)}, unixepoch())`,
      ]);
    }
  }
  const third = await exec([CONSUME]);
  if (!third.ok || (third.rows ?? []).length !== 0) problems.push("a consume of a used link did not return nothing");
  await refused("a last-used row with no granted entry (last_used_from_granted)", [`INSERT INTO last_used (grant_id, subject_id) VALUES (${q(ORPHAN)}, ${q(SUBJECT)})`]);
  await refused("a 43-character base64url token_hash (a raw token)", [
    `INSERT INTO sign_in_links (token_hash, email, created_at) VALUES (${q("A".repeat(43))}, ${q(EMAIL)}, unixepoch())`,
  ]);
  await refused("a NULL token_hash", [`INSERT INTO sign_in_links (token_hash, email, created_at) VALUES (NULL, ${q(EMAIL)}, unixepoch())`]);
  return problems;
}
