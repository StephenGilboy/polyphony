// Owner alert windows (FER-0007, D-331): one row per window. The alert
// sent at once opens a window, guarded so only one request opens it while
// another is still open; later events in the window add a JSON line to its
// digest, which PR 4b's hourly cron sends once the window has passed.
import { type D1Database, type Stored, failed, isTime, once, stored } from "./d1.ts";

/** Opens a window at now unless one opened after since is still open. True when this call opened it. */
export function openOwnerAlertWindow(db: D1Database, now: number, since: number): Promise<Stored<boolean>> {
  if (!isTime(now) || !isTime(since) || since > now) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("INSERT INTO owner_alerts (window_start, digest) SELECT ?1, '[]' WHERE NOT EXISTS (SELECT 1 FROM owner_alerts WHERE window_start > ?2) ON CONFLICT (window_start) DO NOTHING")
      .bind(now, since)
      .run();
    return stored(r.meta?.changes === 1);
  });
}

/**
 * Adds one line (a JSON object) to the open window's digest. Past max lines
 * the digest keeps one more entry, { kind: "more", count }, and counts the
 * rest there, so a flood of posts can't grow a digest without bound. False
 * when no window is open.
 */
export function addOwnerAlertLine(db: D1Database, line: string, since: number, max: number): Promise<Stored<boolean>> {
  if (!isTime(since) || line.length === 0 || line.length > 4096 || !Number.isSafeInteger(max) || max < 1) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare(
        "UPDATE owner_alerts SET digest = CASE WHEN json_array_length(digest) < ?3 THEN json_insert(digest, '$[#]', json(?1)) WHEN json_array_length(digest) = ?3 THEN json_insert(digest, '$[#]', json_object('kind', 'more', 'count', 1)) ELSE json_set(digest, '$[#-1].count', json_extract(digest, '$[#-1].count') + 1) END WHERE window_start = (SELECT max(window_start) FROM owner_alerts WHERE window_start > ?2) AND json_type(?1) = 'object'",
      )
      .bind(line, since, max)
      .run();
    return stored(r.meta?.changes === 1);
  });
}

/** A window whose digest this run claimed. */
export interface DueDigest {
  readonly windowStart: number;
  readonly lines: readonly unknown[];
}

/**
 * Claims every window that opened at or before since and isn't sent, in one
 * statement, so of two runs at once only one gets each window.
 */
export function claimDueOwnerDigests(db: D1Database, since: number): Promise<Stored<readonly DueDigest[]>> {
  if (!isTime(since)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db.prepare("UPDATE owner_alerts SET sent = 1 WHERE window_start <= ?1 AND sent = 0 RETURNING window_start, digest").bind(since).all<{ window_start?: unknown; digest?: unknown }>();
    const due: DueDigest[] = [];
    for (const row of r.results) {
      if (typeof row.window_start !== "number" || typeof row.digest !== "string") return failed("storage_failed");
      const lines: unknown = JSON.parse(row.digest);
      if (!Array.isArray(lines)) return failed("storage_failed");
      due.push(Object.freeze({ windowStart: row.window_start, lines: Object.freeze(lines) }));
    }
    return stored(Object.freeze(due));
  });
}

/** Gives a claimed window back, so the next run sends it again. */
export function unclaimOwnerDigest(db: D1Database, windowStart: number): Promise<Stored<boolean>> {
  if (!isTime(windowStart)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db.prepare("UPDATE owner_alerts SET sent = 0 WHERE window_start = ?1 AND sent = 1").bind(windowStart).run();
    return stored(r.meta?.changes === 1);
  });
}
