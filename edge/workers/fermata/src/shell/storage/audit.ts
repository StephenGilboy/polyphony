// The Audit log (FER-0002, D-26, D-245): append and read. Entries are
// appended with D1's own time; the migration's triggers refuse any update,
// replacement, back-dating or early delete, whatever calls. A Grant's
// granted entry and its last-used row are one batch: both or neither.
import { type AuditEntry, type AuditEvent, type AuditPage, type AuditQuery, END_EVENTS, type StoredAuditEntry, auditPage, grantRowOf } from "../../domain/audit/audit.ts";
import { type D1Database, type D1PreparedStatement, type Stored, failed, once, stored } from "./d1.ts";

function insert(db: D1Database, e: AuditEntry): D1PreparedStatement {
  return db
    .prepare("INSERT INTO audit_log (event, subject_id, grant_id, client_id, client_name, scopes) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(e.event, e.subjectId, e.grantId, e.client?.id ?? null, e.client?.name ?? null, e.scopes);
}

/** One entry as a statement, for a caller's batch that must hold together with it (FER-0008: a new backup set). Null when the entry's event isn't one storage writes this way. */
export function auditStatement(db: D1Database, entry: AuditEntry): D1PreparedStatement | null {
  return (END_EVENTS as readonly string[]).includes(entry.event) ? null : insert(db, entry);
}

/** Appends one entry. A second end entry for a Grant is refused by storage and answered "already recorded" (FER-0004, audit_log_one_end_v2). */
export async function appendAudit(db: D1Database, entry: AuditEntry): Promise<Stored<null>> {
  try {
    await insert(db, entry).run();
    return stored(null);
  } catch (e) {
    const end = (END_EVENTS as readonly string[]).includes(entry.event);
    return failed(end && /UNIQUE constraint failed/.test(String((e as Error)?.message)) ? "already_recorded" : "storage_failed");
  }
}

/** Whether a Grant has an end entry (revoked, revoked_by_owner or expired): one indexed read (audit_log_one_end_v2). FER-0004's TokenAuthority and refresh rule. */
export function grantEnded(db: D1Database, grantId: string): Promise<Stored<boolean>> {
  return once(async () => {
    const row = await db
      .prepare("SELECT 1 AS one FROM audit_log WHERE grant_id = ?1 AND event IN ('revoked', 'revoked_by_owner', 'expired') LIMIT 1")
      .bind(grantId)
      .first<{ one: number }>();
    return stored(row !== null);
  });
}

/** What a Grant's granted entry recorded, for the end entries that copy it (FER-0004): null when the Grant was never granted. */
export function grantedEntry(db: D1Database, grantId: string): Promise<Stored<StoredAuditEntry | null>> {
  return once(async () => {
    const row = await db
      .prepare("SELECT id, at, event, subject_id, grant_id, client_id, client_name, scopes FROM audit_log WHERE grant_id = ?1 AND event = 'granted' ORDER BY id LIMIT 1")
      .bind(grantId)
      .first<Row>();
    return stored(row === null ? null : entryOf(row));
  });
}

/**
 * Records a Grant made: its granted entry and its last-used row (no time yet), in one batch. FER-0004 calls it.
 * Only while Lockdown is off and lockdownMark is still the latest Lockdown's (D-360): checked in the insert itself, so
 * no press can land between the check and the record. Otherwise nothing is written and the answer is "locked".
 */
export function recordGranted(db: D1Database, entry: AuditEntry, lockdownMark: number): Promise<Stored<"recorded" | "locked">> {
  const grant = grantRowOf(entry);
  if (grant === null || entry.event !== "granted") return Promise.resolve(failed("not_granted"));
  if (!Number.isSafeInteger(lockdownMark) || lockdownMark < 0) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const [made] = (await db.batch([
      db
        .prepare(
          "INSERT INTO audit_log (event, subject_id, grant_id, client_id, client_name, scopes) SELECT 'granted', ?1, ?2, ?3, ?4, ?5 WHERE coalesce((SELECT state FROM lockdown_events ORDER BY id DESC LIMIT 1), 'off') = 'off' AND coalesce((SELECT id FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1), 0) = ?6",
        )
        .bind(entry.subjectId, entry.grantId, entry.client?.id ?? null, entry.client?.name ?? null, entry.scopes, lockdownMark),
      db
        .prepare("INSERT INTO last_used (grant_id, subject_id) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM audit_log WHERE grant_id = ?1 AND event = 'granted')")
        .bind(grant.grantId, grant.subjectId),
    ])) as [{ meta?: { changes?: number } }];
    return stored(made.meta?.changes === 1 ? "recorded" : "locked");
  });
}

type Row = {
  id: number;
  at: number;
  event: string;
  subject_id: string;
  grant_id: string | null;
  client_id: string | null;
  client_name: string | null;
  scopes: string | null;
};

function entryOf(r: Row): StoredAuditEntry {
  const client = r.client_id === null || r.client_name === null ? null : Object.freeze({ id: r.client_id, name: r.client_name });
  return Object.freeze({ id: r.id, at: r.at, event: r.event as AuditEvent, subjectId: r.subject_id, grantId: r.grant_id, client, scopes: r.scopes });
}

/** Reads a page of entries, newest first, filtered as the query says. */
export function readAudit(db: D1Database, q: AuditQuery): Promise<Stored<AuditPage>> {
  return once(async () => {
    const { results } = await db
      .prepare(
        "SELECT id, at, event, subject_id, grant_id, client_id, client_name, scopes FROM audit_log WHERE (?1 IS NULL OR subject_id = ?1) AND (?2 IS NULL OR grant_id = ?2) AND (?3 IS NULL OR id < ?3) ORDER BY id DESC LIMIT ?4",
      )
      .bind(q.subjectId, q.grantId, q.before, q.limit + 1)
      .all<Row>();
    return stored(auditPage(results.map(entryOf), q.limit));
  });
}

/** The most entries the Grants page reads for one Subject: their granted and end entries, newest first (FER-0005). */
export const GRANTS_HISTORY_MAX = 500;

/** A Subject's granted and end entries, newest first, at most GRANTS_HISTORY_MAX: what the Grants page shows (D-255: no end is inferred). */
export function grantsHistory(db: D1Database, subjectId: string): Promise<Stored<readonly StoredAuditEntry[]>> {
  return once(async () => {
    const { results } = await db
      .prepare(
        "SELECT id, at, event, subject_id, grant_id, client_id, client_name, scopes FROM audit_log WHERE subject_id = ?1 AND event IN ('granted', 'revoked', 'revoked_by_owner', 'expired') ORDER BY id DESC LIMIT ?2",
      )
      .bind(subjectId, GRANTS_HISTORY_MAX)
      .all<Row>();
    return stored(Object.freeze(results.map(entryOf)));
  });
}

/** How many lockout entries (owner_grant_denied, or owner_view_denied on the Grants page) the Owner has after since (FER-0007 PR 4a, FER-0005 PR 4a): whether a lockout was already mailed this hour. */
export function ownerDenialsSince(db: D1Database, subjectId: string, since: number): Promise<Stored<number>> {
  if (!Number.isSafeInteger(since) || since < 0) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db.prepare("SELECT count(*) AS n FROM audit_log WHERE subject_id = ?1 AND event IN ('owner_grant_denied', 'owner_view_denied') AND at > ?2").bind(subjectId, since).first<{ n: number }>();
    return typeof row?.n === "number" ? stored(row.n) : failed("storage_failed");
  });
}
