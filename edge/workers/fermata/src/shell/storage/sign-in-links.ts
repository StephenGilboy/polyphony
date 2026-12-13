// Sign-in link records (FER-0002, FU-441, D-240, D-245). FER-0003 mints,
// hashes and mails the links; this stores a record and consumes it. The
// consume is one guarded UPDATE ... RETURNING: of any number of concurrent
// consumes exactly one gets the row. A used link and an unknown one get
// the same answer. Whether a consumed link was still usable is
// Counterpoint's signInLinkState on the creation time, the caller's call.
import { type D1Database, type Stored, failed, isTime, once, stored } from "./d1.ts";

export type SignInLinkRecord = { readonly tokenHash: string; readonly email: string; readonly createdAt: number };

/** What a consume hands back, once. */
export type ConsumedLink = { readonly email: string; readonly createdAt: number };

/** Stores a new record. The table refuses a hash that isn't 64 lower-case hex characters. */
export function insertSignInLink(db: D1Database, link: SignInLinkRecord): Promise<Stored<null>> {
  if (!isTime(link.createdAt)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    await db.prepare("INSERT INTO sign_in_links (token_hash, email, created_at) VALUES (?1, ?2, ?3)").bind(link.tokenHash, link.email, link.createdAt).run();
    return stored(null);
  });
}

/** Marks the link used at now if it was unused; answers its email and creation time, or null if it was used or never existed. */
export function consumeSignInLink(db: D1Database, tokenHash: string, now: number): Promise<Stored<ConsumedLink | null>> {
  if (!isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db
      .prepare("UPDATE sign_in_links SET used_at = ?2 WHERE token_hash = ?1 AND used_at IS NULL RETURNING email, created_at")
      .bind(tokenHash, now)
      .first<{ email: string; created_at: number }>();
    return stored(row === null ? null : Object.freeze({ email: row.email, createdAt: row.created_at }));
  });
}

// FER-0003 PR 2 (D-266): a link's request, in sign_in_link_requests
// (migration 0004): the authorize query it resumes and the asking browser's
// cookie hash. Read without consuming; consumed only from that browser.

export type SignInLinkRequest = { readonly authQuery: string; readonly browserHash: string };

/**
 * A link as its page reads it: never consumes. Its purpose is the request
 * table holding its row (D-325): authorize with its request, grants with
 * the asking browser's hash, or null for a link stored without one.
 */
export type ReadLink = {
  readonly email: string;
  readonly createdAt: number;
  readonly used: boolean;
  readonly purpose: "authorize" | "grants" | null;
  readonly request: SignInLinkRequest | null;
  readonly grantsBrowserHash: string | null;
};

/** Stores a link and its request in one batch: both or neither. */
export function insertSignInLinkRequest(db: D1Database, link: SignInLinkRecord, request: SignInLinkRequest): Promise<Stored<null>> {
  if (!isTime(link.createdAt)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    await db.batch([
      db.prepare("INSERT INTO sign_in_links (token_hash, email, created_at) VALUES (?1, ?2, ?3)").bind(link.tokenHash, link.email, link.createdAt),
      db.prepare("INSERT INTO sign_in_link_requests (token_hash, auth_query, browser_hash) VALUES (?1, ?2, ?3)").bind(link.tokenHash, request.authQuery, request.browserHash),
    ]);
    return stored(null);
  });
}

/** The link with this hash and its request, or null when none matches. */
export function readSignInLink(db: D1Database, tokenHash: string): Promise<Stored<ReadLink | null>> {
  return once(async () => {
    const row = await db
      .prepare(
        "SELECT l.email, l.created_at, l.used_at, r.auth_query, r.browser_hash, g.browser_hash AS grants_browser_hash FROM sign_in_links l LEFT JOIN sign_in_link_requests r ON r.token_hash = l.token_hash LEFT JOIN grants_link_requests g ON g.token_hash = l.token_hash WHERE l.token_hash = ?1",
      )
      .bind(tokenHash)
      .first<{ email: string; created_at: number; used_at: number | null; auth_query: string | null; browser_hash: string | null; grants_browser_hash: string | null }>();
    if (row === null) return stored(null);
    const request = row.auth_query === null || row.browser_hash === null ? null : Object.freeze({ authQuery: row.auth_query, browserHash: row.browser_hash });
    const grantsBrowserHash = row.grants_browser_hash;
    // Storage keeps the two apart (migration 0005); a row with both would be no purpose at all.
    const purpose = request !== null && grantsBrowserHash === null ? "authorize" : request === null && grantsBrowserHash !== null ? "grants" : null;
    return stored(Object.freeze({ email: row.email, createdAt: row.created_at, used: row.used_at !== null, purpose, request, grantsBrowserHash }));
  });
}

/** Consumes the link only from the browser that asked: the guarded update names its cookie hash too. */
export function consumeSignInLinkFrom(db: D1Database, tokenHash: string, browserHash: string, now: number): Promise<Stored<ConsumedLink | null>> {
  if (!isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db
      .prepare(
        "UPDATE sign_in_links SET used_at = ?2 WHERE token_hash = ?1 AND used_at IS NULL AND EXISTS (SELECT 1 FROM sign_in_link_requests r WHERE r.token_hash = ?1 AND r.browser_hash = ?3) RETURNING email, created_at",
      )
      .bind(tokenHash, now, browserHash)
      .first<{ email: string; created_at: number }>();
    return stored(row === null ? null : Object.freeze({ email: row.email, createdAt: row.created_at }));
  });
}

// FER-0003 PR 3 (D-268): the per-email limit is part of the insert. One
// statement counts the address's links since the window began and inserts
// only under the limit, so concurrent requests can't all slip past a count
// read first. The request row follows only if the link went in.
// FER-0007 PR 4c (D-331): the Owner's cap per asking browser is in the same
// statement, and a read in the same batch says whether it held a link back.

/**
 * The per-email limit as the insert applies it: fewer than count links for
 * the address created after since. With ownerCap (the address is the
 * Owner's, D-331), also no unused link for it made within linkLifetime of
 * this one that the same browser asked for, on either form.
 */
export type LinkLimit = { readonly count: number; readonly since: number; readonly ownerCap?: { readonly linkLifetime: number } };

/** Whether a link went in, or why not: false for the per-email limit, "capped" for the Owner's cap. */
export type LinkStored = boolean | "capped";

/** An Owner cap, when given, has a whole positive lifetime. */
export const capFits = (limit: LinkLimit): boolean => limit.ownerCap === undefined || (Number.isSafeInteger(limit.ownerCap.linkLifetime) && limit.ownerCap.linkLifetime > 0);

/** Stores a link and its request if the address is under its limit; answers whether it did. */
export function insertSignInLinkUnderLimit(db: D1Database, link: SignInLinkRecord, request: SignInLinkRequest, limit: LinkLimit): Promise<Stored<LinkStored>> {
  if (!isTime(link.createdAt) || !isTime(limit.since) || !Number.isSafeInteger(limit.count) || limit.count < 1 || !capFits(limit)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const [made, , capped] = (await db.batch([
      db
        .prepare(
          "INSERT INTO sign_in_links (token_hash, email, created_at) SELECT ?1, ?2, ?3 WHERE (SELECT count(*) FROM sign_in_links WHERE email = ?2 AND created_at > ?4) < ?5 AND NOT (?6 IS NOT NULL AND EXISTS (SELECT 1 FROM sign_in_links l WHERE l.email = ?2 AND l.token_hash <> ?1 AND l.used_at IS NULL AND l.created_at > ?3 - ?6 AND (EXISTS (SELECT 1 FROM sign_in_link_requests r WHERE r.token_hash = l.token_hash AND r.browser_hash = ?7) OR EXISTS (SELECT 1 FROM grants_link_requests g WHERE g.token_hash = l.token_hash AND g.browser_hash = ?7))))",
        )
        .bind(link.tokenHash, link.email, link.createdAt, limit.since, limit.count, limit.ownerCap?.linkLifetime ?? null, request.browserHash),
      db
        .prepare("INSERT INTO sign_in_link_requests (token_hash, auth_query, browser_hash) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM sign_in_links WHERE token_hash = ?1)")
        .bind(link.tokenHash, request.authQuery, request.browserHash),
      db
        .prepare(
          "SELECT (?6 IS NOT NULL AND EXISTS (SELECT 1 FROM sign_in_links l WHERE l.email = ?2 AND l.token_hash <> ?1 AND l.used_at IS NULL AND l.created_at > ?3 - ?6 AND (EXISTS (SELECT 1 FROM sign_in_link_requests r WHERE r.token_hash = l.token_hash AND r.browser_hash = ?7) OR EXISTS (SELECT 1 FROM grants_link_requests g WHERE g.token_hash = l.token_hash AND g.browser_hash = ?7)))) AS capped",
        )
        .bind(link.tokenHash, link.email, link.createdAt, limit.since, limit.count, limit.ownerCap?.linkLifetime ?? null, request.browserHash),
    ])) as { meta?: { changes?: number }; results?: { capped?: unknown }[] }[];
    return stored(made?.meta?.changes === 1 ? true : capped?.results?.[0]?.capped === 1 ? "capped" : false);
  });
}
