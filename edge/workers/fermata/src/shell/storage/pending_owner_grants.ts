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

/** A Pending owner grant as stored, live or ended. */
export interface StoredPendingOwnerGrant extends PendingOwnerGrantRecord {
  readonly endReason: "released" | "denied" | "expired" | null;
}

/** The pending its cookie's keyed hash names, or null. */
export function readPendingOwnerGrant(db: D1Database, cookieHash: string): Promise<Stored<StoredPendingOwnerGrant | null>> {
  if (!HASH.test(cookieHash)) return Promise.resolve(stored(null));
  return once(async () => {
    const row = await db
      .prepare("SELECT owner_subject, auth_query, client_id, client_name, redirect_host, scopes, created_at, end_reason FROM pending_owner_grants WHERE cookie_hash = ?1")
      .bind(cookieHash)
      .first<Record<string, unknown>>();
    if (row === null) return stored(null);
    const { owner_subject, auth_query, client_id, client_name, redirect_host, scopes, created_at, end_reason } = row;
    const texts = [owner_subject, auth_query, client_id, client_name, redirect_host, scopes];
    const reason = end_reason === null || end_reason === "released" || end_reason === "denied" || end_reason === "expired" ? end_reason : undefined;
    if (!texts.every((t): t is string => typeof t === "string") || typeof created_at !== "number" || !isTime(created_at) || reason === undefined) return failed("storage_failed");
    return stored(
      Object.freeze({
        cookieHash,
        ownerSubject: owner_subject as string,
        authQuery: auth_query as string,
        clientId: client_id as string,
        clientName: client_name as string,
        redirectHost: redirect_host as string,
        scopes: scopes as string,
        createdAt: created_at,
        endReason: reason,
      }),
    );
  });
}

/** Ends a live pending as denied or expired; answers whether this call ended it (exactly one caller does). */
export function endPendingOwnerGrant(db: D1Database, cookieHash: string, reason: "denied" | "expired", now: number): Promise<Stored<boolean>> {
  if (!HASH.test(cookieHash) || !isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db.prepare("UPDATE pending_owner_grants SET ended_at = ?2, end_reason = ?3 WHERE cookie_hash = ?1 AND ended_at IS NULL").bind(cookieHash, now, reason).run();
    return stored(r.meta?.changes === 1);
  });
}

export interface Release {
  readonly cookieHash: string;
  readonly owner: string;
  readonly step: number;
  readonly guessId: string;
  readonly now: number;
  /** Counterpoint's PENDING_LIFETIME_SECS: a pending this old releases nothing. */
  readonly lifetime: number;
}

/**
 * Releases a live, unexpired pending at step, in one batch: ends it, then
 * consumes the step and drops the guess's reservation, each only if this
 * pending is now released at this very step. Two racing codes for
 * different steps: the loser's end changes nothing, so its step guard finds
 * no pending released at its step and consumes none. Two racing codes for
 * the same step: both guards can match, and it is owner_totp_state's
 * forward-only trigger that aborts the second batch whole (PR 3b review
 * note 1). Either way the loser's guess stays counted. Answers whether this
 * call released it; false too when D1 refused the batch, and then nothing
 * in it happened.
 */
export function releasePendingOwnerGrant(db: D1Database, r: Release): Promise<Stored<boolean>> {
  if (!HASH.test(r.cookieHash) || !SUBJECT.test(r.owner) || !/^[0-9a-f]{32}$/.test(r.guessId) || !isTime(r.step) || !isTime(r.now) || !Number.isSafeInteger(r.lifetime) || r.lifetime < 1)
    return Promise.resolve(failed("invalid"));
  return once(async () => {
    let ended: { meta?: { changes?: number } } | undefined;
    try {
      [ended] = (await db.batch([
        db
          .prepare(
            "UPDATE pending_owner_grants SET ended_at = ?3, end_reason = 'released', released_step = ?4 WHERE cookie_hash = ?1 AND owner_subject = ?2 AND ended_at IS NULL AND created_at > ?5",
          )
          .bind(r.cookieHash, r.owner, r.now, r.step, r.now - r.lifetime),
        db
          .prepare(
            "INSERT INTO owner_totp_state (owner_subject, last_used_step) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM pending_owner_grants WHERE cookie_hash = ?3 AND end_reason = 'released' AND released_step = ?2 AND ended_at = ?4) ON CONFLICT (owner_subject) DO UPDATE SET last_used_step = excluded.last_used_step",
          )
          .bind(r.owner, r.step, r.cookieHash, r.now),
        db
          .prepare(
            "DELETE FROM owner_code_failures WHERE guess_id = ?1 AND owner_subject = ?2 AND EXISTS (SELECT 1 FROM pending_owner_grants WHERE cookie_hash = ?3 AND end_reason = 'released' AND released_step = ?4 AND ended_at = ?5)",
          )
          .bind(r.guessId, r.owner, r.cookieHash, r.step, r.now),
      ])) as [{ meta?: { changes?: number } }];
    } catch {
      return stored(false);
    }
    return stored(ended?.meta?.changes === 1);
  });
}

/** A pending this run ended for its time, with what its owner_grant_expired entry names. */
export interface StalePending extends EndedPending {
  readonly ownerSubject: string;
}

/** Ends every live pending made at or before now - lifetime, in one statement: each row is returned to one caller only. */
export function endStalePendingOwnerGrants(db: D1Database, now: number, lifetime: number): Promise<Stored<readonly StalePending[]>> {
  if (!isTime(now) || !Number.isSafeInteger(lifetime) || lifetime < 1) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("UPDATE pending_owner_grants SET ended_at = ?1, end_reason = 'expired' WHERE ended_at IS NULL AND created_at <= ?2 RETURNING owner_subject, client_id, client_name, scopes")
      .bind(now, now - lifetime)
      .all<{ owner_subject?: unknown; client_id?: unknown; client_name?: unknown; scopes?: unknown }>();
    const ended: StalePending[] = [];
    for (const row of r.results) {
      if (typeof row.owner_subject !== "string" || typeof row.client_id !== "string" || typeof row.client_name !== "string" || typeof row.scopes !== "string") return failed("storage_failed");
      ended.push(Object.freeze({ ownerSubject: row.owner_subject, clientId: row.client_id, clientName: row.client_name, scopes: row.scopes }));
    }
    return stored(Object.freeze(ended));
  });
}
