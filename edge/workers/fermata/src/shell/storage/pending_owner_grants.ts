// Pending owner grants (FER-0007, D-34): one live per Owner. A hold ends a
// live pending whose time is up (the same transition as the read-time and
// the cron's expiry: guarded on ended_at IS NULL, so exactly one caller
// gets its row back for owner_grant_expired) and inserts the new one only
// if none is live, in one batch.
import { type D1Database, type Stored, failed, isTime, once, stored } from "./d1.ts";

const HASH = /^[0-9a-f]{64}$/;
const SUBJECT = /^[A-Za-z0-9_-]{43}$/;

export interface PendingOwnerGrantRecord {
  readonly cookieHash: string;
  readonly ownerSubject: string;
  readonly authQuery: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectHost: string;
  /** The Scopes shown, space-separated. */
  readonly scopes: string;
  readonly createdAt: number;
}

/** What an expiry ended: the pending's client and Scopes, for its owner_grant_expired entry. */
export interface EndedPending {
  readonly clientId: string;
  readonly clientName: string;
  readonly scopes: string;
}

export interface Hold {
  /** Whether this pending was inserted (false: another is live). */
  readonly held: boolean;
  /** A live pending this hold expired, if any. */
  readonly expired: EndedPending | null;
}

/** Ends a timed-out live pending, then inserts this one if none is live, in one batch. */
export function holdPendingOwnerGrant(db: D1Database, p: PendingOwnerGrantRecord, lifetime: number): Promise<Stored<Hold>> {
  if (!HASH.test(p.cookieHash) || !SUBJECT.test(p.ownerSubject) || !isTime(p.createdAt) || !Number.isSafeInteger(lifetime) || lifetime < 1) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const [ended, made] = (await db.batch([
      db
        .prepare(
          "UPDATE pending_owner_grants SET ended_at = ?2, end_reason = 'expired' WHERE owner_subject = ?1 AND ended_at IS NULL AND created_at <= ?3 RETURNING client_id, client_name, scopes",
        )
        .bind(p.ownerSubject, p.createdAt, p.createdAt - lifetime),
      db
        .prepare(
          "INSERT INTO pending_owner_grants (cookie_hash, owner_subject, auth_query, client_id, client_name, redirect_host, scopes, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE NOT EXISTS (SELECT 1 FROM pending_owner_grants WHERE owner_subject = ?2 AND ended_at IS NULL)",
        )
        .bind(p.cookieHash, p.ownerSubject, p.authQuery, p.clientId, p.clientName, p.redirectHost, p.scopes, p.createdAt),
    ])) as [{ results?: { client_id?: unknown; client_name?: unknown; scopes?: unknown }[] }, { meta?: { changes?: number } }];
    const row = ended.results?.[0];
    const expired =
      row === undefined ? null : typeof row.client_id === "string" && typeof row.client_name === "string" && typeof row.scopes === "string" ? Object.freeze({ clientId: row.client_id, clientName: row.client_name, scopes: row.scopes }) : undefined;
    if (expired === undefined) return failed("storage_failed");
    return stored(Object.freeze({ held: made.meta?.changes === 1, expired }));
  });
}
