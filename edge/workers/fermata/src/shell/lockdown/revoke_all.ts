// After a press, every Grant is revoked as a record (FER-0009 PR 5b, D-37):
// for each Subject, each Grant the library holds gets its end entry
// (revoked_by_owner, D-255: the entry first) and then leaves the library.
// Best effort, in waitUntil: the cutoff already refuses every Grant, so a
// partial run is safe, and the next press or the Grants page can finish it.
// It follows the library's cursor, up to REVOKE_ALL_PAGES_MAX pages a Subject.
// Logs outcomes only, never a Grant or a Subject.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { GRANTS_LIST_MAX, type LibraryGrant } from "../../domain/grants_view/grants_view.ts";
import { writeEnd } from "../oauth/ends.ts";
import { type FermataLog, logFermata } from "../oauth/log.ts";
import { type D1Database, grantEnded, subjectsWithEmail } from "../storage/index.ts";

/** The most Subjects one press walks; past it the cutoff alone stands. */
export const REVOKE_ALL_SUBJECTS_MAX = 500;

async function endOne(db: D1Database, api: OAuthHelpers, log: FermataLog, subjectId: string, grantId: string): Promise<boolean> {
  const ended = await grantEnded(db, grantId);
  if (!ended.ok) return false;
  if (!ended.value && !(await writeEnd(log, db, grantId, "owner_revoked"))) return false;
  try {
    await api.revokeGrant(grantId, subjectId);
    return true;
  } catch {
    return false;
  }
}

/** The most library pages read for one Subject; past it the cutoff alone stands. */
export const REVOKE_ALL_PAGES_MAX = 20;

async function endSubject(db: D1Database, api: OAuthHelpers, log: FermataLog, subjectId: string): Promise<boolean> {
  let ok = true;
  let cursor: string | undefined;
  for (let page = 0; page < REVOKE_ALL_PAGES_MAX; page++) {
    const records: { items: LibraryGrant[]; cursor?: string } = await api.listUserGrants(subjectId, cursor === undefined ? { limit: GRANTS_LIST_MAX } : { limit: GRANTS_LIST_MAX, cursor });
    for (const g of records.items) {
      if (g.userId === subjectId && !(await endOne(db, api, log, subjectId, g.id))) ok = false;
    }
    if (records.cursor === undefined || records.cursor === "") return ok;
    cursor = records.cursor;
  }
  return false;
}

export async function revokeAll(db: D1Database, api: OAuthHelpers, log: FermataLog): Promise<void> {
  const subjects = await subjectsWithEmail(db, REVOKE_ALL_SUBJECTS_MAX);
  if (!subjects.ok) {
    logFermata(log, "lockdown_revoke_failed");
    return;
  }
  let failed = false;
  for (const s of subjects.value) {
    try {
      if (!(await endSubject(db, api, log, s.subjectId))) failed = true;
    } catch {
      failed = true;
    }
  }
  logFermata(log, failed ? "lockdown_revoke_failed" : "lockdown_revoked_all");
}
