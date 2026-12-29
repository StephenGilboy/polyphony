// Owner notices and the one row that keeps their mail to one sender and one
// at once an hour (migration 0018, FER-0027, D-467). Storage knows no Tool:
// the list comes in, and a row whose Tool isn't on it waits for code that
// has words for it.
import type { Notice, NoticeEnd, NoticeTool } from "../../domain/owner_notice/notice.ts";
import type { Connection } from "../../domain/owner_notice/mail.ts";
import { type D1Database, type Stored, failed, isTime, once, stored } from "./d1.ts";

/** A due notice, with the id that deletes it once it has been told. */
export type NoticeToMail = Notice & { readonly id: string };

/** Stores an open notice; false when its id is already there. */
export function insertNotice(db: D1Database, n: { readonly id: string; readonly grantId: string; readonly tool: NoticeTool; readonly slug: string | null; readonly openedAt: number }): Promise<Stored<boolean>> {
  if (!isTime(n.openedAt)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("INSERT INTO owner_notices (id, grant_id, tool, slug, opened_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (id) DO NOTHING")
      .bind(n.id, n.grantId, n.tool, n.slug, n.openedAt)
      .run();
    return stored(r.meta?.changes === 1);
  });
}

/**
 * Records how a noticed call ended. Nothing changed: the open notice goes,
 * and one that isn't there is no fault. Changed: it is marked, once, and
 * false says that there was none to mark. A notice that was told a change
 * is never taken back.
 */
export function settleNotice(db: D1Database, id: string, end: NoticeEnd, now: number): Promise<Stored<boolean>> {
  if (!isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    if (end === "nothing") {
      await db.prepare("DELETE FROM owner_notices WHERE id = ?1 AND changed_at IS NULL").bind(id).run();
      return stored(true);
    }
    const r = await db
      .prepare("UPDATE owner_notices SET changed_at = coalesce(changed_at, ?2), home_moved = max(home_moved, ?3) WHERE id = ?1")
      .bind(id, now, end === "home_changed" ? 1 : 0)
      .run();
    return stored(r.meta?.changes === 1);
  });
}

/**
 * Claims the sending, in one statement, when a notice is due and nobody
 * claimed it after claimedSince. sentSince is for a mail at once: none
 * may have gone after it; null for the hourly run. It works with no row, as
 * on the first day and after a restore. A claim nobody gives back ends by
 * itself.
 */
export function claimNoticeMail(
  db: D1Database,
  c: { readonly tools: readonly NoticeTool[]; readonly now: number; readonly openBefore: number; readonly claimedSince: number; readonly sentSince: number | null },
): Promise<Stored<boolean>> {
  if (![c.now, c.openBefore, c.claimedSince, c.sentSince ?? 0].every(isTime)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare(
        "INSERT INTO owner_notice_mail (id, claimed_at) SELECT 1, ?1 WHERE EXISTS (SELECT 1 FROM owner_notices WHERE tool IN (SELECT value FROM json_each(?2)) AND (changed_at IS NOT NULL OR opened_at <= ?3)) ON CONFLICT (id) DO UPDATE SET claimed_at = excluded.claimed_at WHERE (claimed_at IS NULL OR claimed_at <= ?4) AND (?5 IS NULL OR sent_at IS NULL OR sent_at <= ?5)",
      )
      .bind(c.now, JSON.stringify(c.tools), c.openBefore, c.claimedSince, c.sentSince)
      .run();
    return stored(r.meta?.changes === 1);
  });
}

type Row = { id: string; grant_id: string; tool: string; slug: string | null; opened_at: number; changed_at: number | null; home_moved: number };

/** The due notices, in the order of tools and then newest first, at most limit: any more wait for the next mail. */
export function dueNotices(db: D1Database, tools: readonly NoticeTool[], openBefore: number, limit: number): Promise<Stored<readonly NoticeToMail[]>> {
  if (!isTime(openBefore)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const { results } = await db
      .prepare(
        "SELECT n.id, n.grant_id, n.tool, n.slug, n.opened_at, n.changed_at, n.home_moved FROM owner_notices AS n JOIN json_each(?1) AS t ON t.value = n.tool WHERE n.changed_at IS NOT NULL OR n.opened_at <= ?2 ORDER BY t.key, coalesce(n.changed_at, n.opened_at) DESC, n.id LIMIT ?3",
      )
      .bind(JSON.stringify(tools), openBefore, limit)
      .all<Row>();
    return stored(Object.freeze(results.map((r) => Object.freeze({ id: r.id, grantId: r.grant_id, tool: r.tool as NoticeTool, slug: r.slug, openedAt: r.opened_at, changedAt: r.changed_at, homeMoved: r.home_moved === 1 }))));
  });
}

/** The name and time in each of these Grants' granted entries; a Grant with none isn't in the answer. */
export function grantNames(db: D1Database, grantIds: readonly string[]): Promise<Stored<ReadonlyMap<string, Connection>>> {
  return once(async () => {
    const { results } = await db
      .prepare("SELECT grant_id, client_name, at FROM audit_log WHERE event = 'granted' AND client_name IS NOT NULL AND grant_id IN (SELECT value FROM json_each(?1)) ORDER BY id DESC")
      .bind(JSON.stringify(grantIds))
      .all<{ grant_id: string; client_name: string; at: number }>();
    return stored(new Map(results.map((r) => [r.grant_id, Object.freeze({ name: r.client_name, at: r.at })])));
  });
}

/**
 * After a mail went: its notices go, by id, the time is set and the claim
 * is given back, all in one batch. A notice that was told as open and has
 * settled since stays for the next mail.
 */
export function noticesTold(db: D1Database, told: readonly NoticeToMail[], now: number): Promise<Stored<null>> {
  if (!isTime(now)) return Promise.resolve(failed("invalid"));
  const ids = (sure: boolean) => JSON.stringify(told.filter((n) => (n.changedAt !== null) === sure).map((n) => n.id));
  return once(async () => {
    await db.batch([
      db.prepare("DELETE FROM owner_notices WHERE id IN (SELECT value FROM json_each(?1))").bind(ids(true)),
      db.prepare("DELETE FROM owner_notices WHERE changed_at IS NULL AND id IN (SELECT value FROM json_each(?1))").bind(ids(false)),
      db.prepare("UPDATE owner_notice_mail SET sent_at = ?1, claimed_at = NULL WHERE id = 1").bind(now),
    ]);
    return stored(null);
  });
}

/**
 * Gives back a claim whose mail didn't go, unless another sender has taken
 * it since. triedAs is the time a failed try leaves in its place, early
 * enough that the claim has ended; null leaves none.
 */
export function releaseNoticeMail(db: D1Database, claimedAt: number, triedAs: number | null): Promise<Stored<null>> {
  if (triedAs !== null && !isTime(triedAs)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    await db.prepare("UPDATE owner_notice_mail SET claimed_at = ?2 WHERE id = 1 AND claimed_at = ?1").bind(claimedAt, triedAs).run();
    return stored(null);
  });
}
