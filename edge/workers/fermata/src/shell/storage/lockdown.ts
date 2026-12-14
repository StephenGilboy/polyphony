// Lockdown's rows (FER-0009, D-360): read only here. The newest row's state
// and the newest on row (its D1 time and its id, the Lockdown's mark) are
// what Counterpoint decides from; storage never decides. A row's state is
// whatever D1 holds, passed on as read: anything but "on" or "off" is
// Counterpoint's Unknown, which fails closed.
import type { LockdownRead } from "@polyphony/counterpoint";
import { type D1Database, type Stored, once, stored } from "./d1.ts";

type LockdownRow = { newest: string | null; since: number | null; mark: number | null };

function readOf(r: LockdownRow): LockdownRead {
  return Object.freeze({ newest: r.newest as LockdownRead["newest"], since: r.since, mark: r.mark });
}

/** Lockdown's rows as they read now: one query. */
export function lockdownRead(db: D1Database): Promise<Stored<LockdownRead>> {
  return once(async () => {
    const r = await db
      .prepare(
        "SELECT (SELECT state FROM lockdown_events ORDER BY id DESC LIMIT 1) AS newest, (SELECT at FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1) AS since, (SELECT id FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1) AS mark",
      )
      .first<LockdownRow>();
    return stored(readOf(r ?? { newest: null, since: null, mark: null }));
  });
}

/** A Grant's standing: whether it ended, when it was granted (null: never), and Lockdown. */
export type GrantStanding = { readonly ended: boolean; readonly grantedAt: number | null; readonly lockdown: LockdownRead };

/** A Grant's end, its granted time and Lockdown, in one query: the authority's and the refresh rule's one read. */
export function grantStanding(db: D1Database, grantId: string): Promise<Stored<GrantStanding>> {
  return once(async () => {
    const r = await db
      .prepare(
        "SELECT EXISTS (SELECT 1 FROM audit_log WHERE grant_id = ?1 AND event IN ('revoked', 'revoked_by_owner', 'expired')) AS ended, (SELECT at FROM audit_log WHERE grant_id = ?1 AND event = 'granted' ORDER BY id LIMIT 1) AS granted_at, (SELECT state FROM lockdown_events ORDER BY id DESC LIMIT 1) AS newest, (SELECT at FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1) AS since, (SELECT id FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1) AS mark",
      )
      .bind(grantId)
      .first<LockdownRow & { ended: number; granted_at: number | null }>();
    if (r === null) return stored(Object.freeze({ ended: false, grantedAt: null, lockdown: readOf({ newest: null, since: null, mark: null }) }));
    return stored(Object.freeze({ ended: r.ended === 1, grantedAt: r.granted_at, lockdown: readOf(r) }));
  });
}
