// Last used, per Grant (FER-0002, D-09). Cadence decides when to report
// (Counterpoint's lastUsedDue); this only records. It never inserts (a row
// exists only from the Grant's granted entry) and never moves a time
// earlier, so a late or replayed report can't hide a newer use. It also
// refuses a report inside D-09's interval of the stored one, so however many
// Cadence isolates report, a Grant's row changes at most once a minute
// (CAD-0004). Once the Grant has an end entry its row changes no more
// (FU-666), so a report racing a revoke can't stamp a use after the end.
import { LAST_USED_INTERVAL_SECS } from "@polyphony/counterpoint";
import { type D1Database, type Stored, failed, isTime, once, stored } from "./d1.ts";

/** Records that grantId was used at at; answers whether a row changed (false for an unknown or ended Grant, or a time not a full interval after the stored one). */
export function recordLastUsed(db: D1Database, grantId: string, at: number): Promise<Stored<boolean>> {
  if (!isTime(at)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("UPDATE last_used SET last_used_at = ?2 WHERE grant_id = ?1 AND (last_used_at IS NULL OR last_used_at <= ?2 - ?3) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE grant_id = ?1 AND event IN ('revoked', 'revoked_by_owner', 'expired'))")
      .bind(grantId, at, LAST_USED_INTERVAL_SECS)
      .run();
    return stored((r.meta?.changes ?? 0) > 0);
  });
}

/** A Subject's Grants and when each was last used (null: never), for the Grants page. */
export function lastUsedOf(db: D1Database, subjectId: string): Promise<Stored<ReadonlyMap<string, number | null>>> {
  return once(async () => {
    const { results } = await db.prepare("SELECT grant_id, last_used_at FROM last_used WHERE subject_id = ?1").bind(subjectId).all<{ grant_id: string; last_used_at: number | null }>();
    return stored(new Map(results.map((r) => [r.grant_id, r.last_used_at])));
  });
}
