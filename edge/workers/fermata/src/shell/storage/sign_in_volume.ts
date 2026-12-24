// How many Sign-in links an hour made, and the one row that keeps the
// Owner's alert about a jump to one a day (migration 0014). Counts only:
// no address is read out of the table or stored here.
import { type D1Database, type Stored, failed, isTime, once, stored } from "./d1.ts";

export type VolumeCount = { readonly links: number; readonly addresses: number };
/** A jump whose alert this run claimed. */
export type DueVolumeAlert = VolumeCount & { readonly countedAt: number };

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** The Sign-in links made after since, up to now, and how many addresses they were for. */
export function countSignInLinks(db: D1Database, since: number, now: number): Promise<Stored<VolumeCount>> {
  if (!isTime(since) || !isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("SELECT count(*) AS links, count(DISTINCT email) AS addresses FROM sign_in_links WHERE created_at > ?1 AND created_at <= ?2")
      .bind(since, now)
      .first<{ links?: unknown; addresses?: unknown }>();
    if (r === null || !isCount(r.links) || !isCount(r.addresses)) return failed("storage_failed");
    return stored(Object.freeze({ links: r.links, addresses: r.addresses }));
  });
}

/** Records a jump to alert about, unless one is still waiting to go out or went out after since. True when it was recorded. */
export function recordVolumeJump(db: D1Database, v: VolumeCount, now: number, since: number): Promise<Stored<boolean>> {
  if (!isTime(now) || !isTime(since)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare(
        "INSERT INTO sign_in_volume_alert (id, counted_at, links, addresses) VALUES (1, ?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET counted_at = excluded.counted_at, links = excluded.links, addresses = excluded.addresses, claimed_at = NULL, sent_at = NULL WHERE sent_at IS NOT NULL AND sent_at <= ?4",
      )
      .bind(now, v.links, v.addresses, since)
      .run();
    return stored(r.meta?.changes === 1);
  });
}

/**
 * Claims the jump whose alert hasn't gone out, unless another run claimed
 * it after since, in one statement. A claim needs no giving back: a run
 * that fails, or dies, leaves it for the next hour's.
 */
export function claimVolumeAlert(db: D1Database, now: number, since: number): Promise<Stored<DueVolumeAlert | null>> {
  if (!isTime(now) || !isTime(since)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("UPDATE sign_in_volume_alert SET claimed_at = ?1 WHERE id = 1 AND sent_at IS NULL AND (claimed_at IS NULL OR claimed_at <= ?2) RETURNING counted_at, links, addresses")
      .bind(now, since)
      .first<{ counted_at: number; links: number; addresses: number }>();
    return stored(r === null ? null : Object.freeze({ countedAt: r.counted_at, links: r.links, addresses: r.addresses }));
  });
}

/** Marks the claimed jump's alert as sent, which starts the day before the next. */
export function markVolumeAlertSent(db: D1Database, now: number): Promise<Stored<boolean>> {
  if (!isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db.prepare("UPDATE sign_in_volume_alert SET sent_at = ?1 WHERE id = 1 AND sent_at IS NULL").bind(now).run();
    return stored(r.meta?.changes === 1);
  });
}
