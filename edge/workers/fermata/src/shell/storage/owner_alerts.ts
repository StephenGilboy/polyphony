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

/** Adds one line (a JSON object) to the open window's digest. False when no window is open. */
export function addOwnerAlertLine(db: D1Database, line: string, since: number): Promise<Stored<boolean>> {
  if (!isTime(since) || line.length === 0 || line.length > 4096) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare(
        "UPDATE owner_alerts SET digest = json_insert(digest, '$[#]', json(?1)) WHERE window_start = (SELECT max(window_start) FROM owner_alerts WHERE window_start > ?2) AND json_type(?1) = 'object'",
      )
      .bind(line, since)
      .run();
    return stored(r.meta?.changes === 1);
  });
}
