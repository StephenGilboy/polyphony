// Mailing the Owner about changes to the public blog (FER-0027, D-467):
// after a notice is settled, and from the hourly run. A notice is stored
// first and mailed second, and goes only once a mail that told it was
// accepted, so a send that fails, or a run that dies, is tried again by the
// next hourly run. A mail sent twice beats one that is lost. Lockdown isn't
// asked about: what changed before a press is still told.
import { ownerNoticeMail } from "../../domain/owner_notice/mail.ts";
import { NOTICE_CLAIM_SECS, NOTICE_MAIL_EVERY_SECS, NOTICE_TOOLS, OPEN_NOTICE_DUE_SECS } from "../../domain/owner_notice/notice.ts";
import { logFermata } from "../oauth/log.ts";
import { mailOwner } from "../owner_grant/alert.ts";
import { pagesFor } from "../pages.ts";
import type { Fermata } from "../startup.ts";
import { type D1Database, claimNoticeMail, dueNotices, grantNames, noticesTold, releaseNoticeMail } from "../storage/index.ts";

type Env = Readonly<Record<string, unknown>>;
type F = Pick<Fermata, "environment" | "log">;

/** The most notices one mail takes in, so that a flood kept back by a mail fault can't grow past what a run can hold. */
export const NOTICES_PER_MAIL = 10_000;

/** What a claimed run came to: its mail went and the notices are gone, there was nothing to tell, or something failed, perhaps after the mail had gone. */
type Ran = "sent" | "nothing" | "failed";

/** Sends one mail about what is due. */
async function send(env: Env, f: F, db: D1Database, now: number, openBefore: number): Promise<Ran> {
  const p = await pagesFor(env);
  const due = await dueNotices(db, NOTICE_TOOLS, openBefore, NOTICES_PER_MAIL);
  const connections = due.ok ? await grantNames(db, [...new Set(due.value.map((n) => n.grantId))]) : due;
  if (p === null || !due.ok || !connections.ok) {
    logFermata(f.log, "owner_notice_failed");
    return "failed";
  }
  if (due.value.length === 0) return "nothing";
  const build = (to: string, from: string) => ownerNoticeMail({ to, from, siteName: p.shell.siteName, environment: f.environment, notices: due.value, connections: connections.value });
  if (!(await mailOwner(env, f, build, "owner_notice_mail_failed"))) return "failed";
  const told = await noticesTold(db, due.value, now);
  if (!told.ok) logFermata(f.log, "owner_notice_failed");
  return told.ok ? "sent" : "failed";
}

/** Mails what is due, if this run gets to: at once only when no mail about the blog went in the last hour, or with the hourly run. */
export async function mailNotices(env: Env, f: F, db: D1Database, now: number, when: "at_once" | "hourly"): Promise<void> {
  const since = (secs: number) => Math.max(0, now - secs);
  const openBefore = since(OPEN_NOTICE_DUE_SECS);
  // A failed run leaves its claim behind as one that has ended (below). The
  // hourly run may take it right away. A mail at once waits an hour from
  // that try, so that changes can't make a mail each while sends fail.
  const [claimedSince, sentSince] = when === "at_once" ? [since(NOTICE_MAIL_EVERY_SECS + NOTICE_CLAIM_SECS), since(NOTICE_MAIL_EVERY_SECS)] : [since(NOTICE_CLAIM_SECS), null];
  const claimed = await claimNoticeMail(db, { tools: NOTICE_TOOLS, now, openBefore, claimedSince, sentSince });
  if (!claimed.ok) logFermata(f.log, "owner_notice_failed");
  if (!claimed.ok || !claimed.value) return;
  const ran = await send(env, f, db, now, openBefore);
  if (ran === "sent") return;
  // Given back at once, so that the hourly run a minute later can try.
  const released = await releaseNoticeMail(db, now, ran === "failed" ? since(NOTICE_CLAIM_SECS) : null);
  if (!released.ok) logFermata(f.log, "owner_notice_failed");
}
