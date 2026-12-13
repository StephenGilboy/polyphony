// The Grants page's storage (FER-0005, D-325). A Grants link is stored
// through the same guarded under-limit insert as an authorize link, so both
// kinds count toward one budget per address (D-268), and is consumed only
// from the asking browser. A Grants session is a fixed row holding only its
// id's keyed hash; whether it is still live is the domain's rule, read here
// so an expired session is the same as none.
import { grantsSessionLive } from "../../domain/grants_view/grants_view.ts";
import { type D1Database, type Stored, failed, isTime, once, stored } from "./d1.ts";
import { type ConsumedLink, type LinkLimit, type LinkStored, type SignInLinkRecord, capFits } from "./sign-in-links.ts";

/** Stores a Grants link and its request if the address is under its limit; answers whether it did. */
export function insertGrantsLinkUnderLimit(db: D1Database, link: SignInLinkRecord, browserHash: string, limit: LinkLimit): Promise<Stored<LinkStored>> {
  if (!isTime(link.createdAt) || !isTime(limit.since) || !Number.isSafeInteger(limit.count) || limit.count < 1 || !capFits(limit)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const [made, , capped] = (await db.batch([
      db
        .prepare(
          "INSERT INTO sign_in_links (token_hash, email, created_at) SELECT ?1, ?2, ?3 WHERE (SELECT count(*) FROM sign_in_links WHERE email = ?2 AND created_at > ?4) < ?5 AND NOT (?6 IS NOT NULL AND EXISTS (SELECT 1 FROM sign_in_links l WHERE l.email = ?2 AND l.token_hash <> ?1 AND l.used_at IS NULL AND l.created_at > ?3 - ?6 AND (EXISTS (SELECT 1 FROM sign_in_link_requests r WHERE r.token_hash = l.token_hash AND r.browser_hash = ?7) OR EXISTS (SELECT 1 FROM grants_link_requests g WHERE g.token_hash = l.token_hash AND g.browser_hash = ?7))))",
        )
        .bind(link.tokenHash, link.email, link.createdAt, limit.since, limit.count, limit.ownerCap?.linkLifetime ?? null, browserHash),
      db
        .prepare("INSERT INTO grants_link_requests (token_hash, browser_hash) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM sign_in_links WHERE token_hash = ?1)")
        .bind(link.tokenHash, browserHash),
      db
        .prepare(
          "SELECT (?6 IS NOT NULL AND EXISTS (SELECT 1 FROM sign_in_links l WHERE l.email = ?2 AND l.token_hash <> ?1 AND l.used_at IS NULL AND l.created_at > ?3 - ?6 AND (EXISTS (SELECT 1 FROM sign_in_link_requests r WHERE r.token_hash = l.token_hash AND r.browser_hash = ?7) OR EXISTS (SELECT 1 FROM grants_link_requests g WHERE g.token_hash = l.token_hash AND g.browser_hash = ?7)))) AS capped",
        )
        .bind(link.tokenHash, link.email, link.createdAt, limit.since, limit.count, limit.ownerCap?.linkLifetime ?? null, browserHash),
    ])) as { meta?: { changes?: number }; results?: { capped?: unknown }[] }[];
    return stored(made?.meta?.changes === 1 ? true : capped?.results?.[0]?.capped === 1 ? "capped" : false);
  });
}

/** Consumes a Grants link only from the browser that asked; an authorize link never matches. */
export function consumeGrantsLinkFrom(db: D1Database, tokenHash: string, browserHash: string, now: number): Promise<Stored<ConsumedLink | null>> {
  if (!isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db
      .prepare(
        "UPDATE sign_in_links SET used_at = ?2 WHERE token_hash = ?1 AND used_at IS NULL AND EXISTS (SELECT 1 FROM grants_link_requests g WHERE g.token_hash = ?1 AND g.browser_hash = ?3) RETURNING email, created_at",
      )
      .bind(tokenHash, now, browserHash)
      .first<{ email: string; created_at: number }>();
    return stored(row === null ? null : Object.freeze({ email: row.email, createdAt: row.created_at }));
  });
}

export type GrantsSessionRecord = { readonly sessionHash: string; readonly subjectId: string; readonly createdAt: number };

/** A live session as the page reads it. */
export type GrantsSession = { readonly subjectId: string; readonly createdAt: number; readonly ownerVerified: boolean };

/** Stores a new session without an Owner step. The table refuses a malformed hash or Subject. */
export function insertGrantsSession(db: D1Database, s: GrantsSessionRecord): Promise<Stored<null>> {
  if (!isTime(s.createdAt)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    await db.prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at) VALUES (?1, ?2, ?3)").bind(s.sessionHash, s.subjectId, s.createdAt).run();
    return stored(null);
  });
}

/** The session with this hash if it is live at now (D-325's absolute life), or null: unknown and ended read the same. */
export function readGrantsSession(db: D1Database, sessionHash: string, now: number, linkLifetime: number): Promise<Stored<GrantsSession | null>> {
  if (!isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db
      .prepare("SELECT subject_id, created_at, owner_verified FROM grants_sessions WHERE session_hash = ?1")
      .bind(sessionHash)
      .first<{ subject_id: string; created_at: number; owner_verified: number }>();
    if (row === null || !grantsSessionLive(row.created_at, now, linkLifetime)) return stored(null);
    return stored(Object.freeze({ subjectId: row.subject_id, createdAt: row.created_at, ownerVerified: row.owner_verified === 1 }));
  });
}

/** Ends a session (sign-out). Deleting one that isn't there is not an error. */
export function deleteGrantsSession(db: D1Database, sessionHash: string): Promise<Stored<null>> {
  return once(async () => {
    await db.prepare("DELETE FROM grants_sessions WHERE session_hash = ?1").bind(sessionHash).run();
    return stored(null);
  });
}
