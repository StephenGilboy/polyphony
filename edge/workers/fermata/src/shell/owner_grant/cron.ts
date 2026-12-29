// Fermata's hourly cron (FER-0007 PR 4b, D-331). Each run sends the digest
// of every Owner alert window whose 24 hours have ended, then ends every
// Pending owner grant past its time with one owner_grant_expired. Both are
// claimed in one statement before anything is sent or written, so runs
// that overlap (Cloudflare doesn't promise they can't) send each digest
// once and end each pending once. A digest whose send fails is given back
// for the next run; a window with no lines is done without mail.
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { ownerDigestMail } from "../../domain/owner_grant/alert.ts";
import { alertWindowStart } from "../../domain/owner_grant/code.ts";
import { PENDING_LIFETIME_SECS } from "../../domain/owner_grant/pending.ts";
import { pagesFor } from "../pages.ts";
import { logFermata } from "../oauth/log.ts";
import type { Fermata } from "../startup.ts";
import { type D1Database, appendAudit, claimDueOwnerDigests, endStalePendingOwnerGrants, unclaimOwnerDigest } from "../storage/index.ts";
import { mailOwner } from "./alert.ts";
import { alertLockdown } from "../lockdown/alert.ts";
import { refill } from "../safety_log/index.ts";
import { mailNotices } from "../owner_notice/mail.ts";
import { alertVolume } from "./volume.ts";

async function sendDigests(env: Readonly<Record<string, unknown>>, f: Pick<Fermata, "environment" | "log">, db: D1Database, now: number): Promise<void> {
  const since = alertWindowStart(now);
  const p = await pagesFor(env);
  if (since === null || p === null) {
    logFermata(f.log, "owner_alert_failed");
    return;
  }
  const due = await claimDueOwnerDigests(db, since);
  if (!due.ok) {
    logFermata(f.log, "owner_alert_failed");
    return;
  }
  for (const d of due.value) {
    if (d.lines.length === 0) continue;
    const sent = await mailOwner(env, f, (to, from) => ownerDigestMail({ to, from, siteName: p.shell.siteName, environment: f.environment, now, lines: d.lines }));
    if (!sent && !(await unclaimOwnerDigest(db, d.windowStart)).ok) logFermata(f.log, "owner_alert_failed");
  }
}

async function endStale(f: Pick<Fermata, "log">, db: D1Database, now: number): Promise<void> {
  const ended = await endStalePendingOwnerGrants(db, now, PENDING_LIFETIME_SECS);
  if (!ended.ok) {
    logFermata(f.log, "owner_grant_end_failed");
    return;
  }
  for (const e of ended.value) {
    const entry = makeAuditEntry({ event: "owner_grant_expired", subjectId: e.ownerSubject, client: { id: e.clientId, name: e.clientName }, scopes: e.scopes });
    if (!entry.ok || !(await appendAudit(db, entry.value)).ok) logFermata(f.log, "owner_grant_audit_failed");
  }
}

/** One hourly run: due digests, stale pendings, Lockdown alerts, the safety log, a look at how much Sign-in mail went out, then what changed on the blog. Each part's failure is logged and doesn't stop the others. */
export async function ownerCron(env: Readonly<Record<string, unknown>>, f: Pick<Fermata, "environment" | "log">, db: D1Database, now: number): Promise<void> {
  await sendDigests(env, f, db, now).catch(() => logFermata(f.log, "owner_alert_failed"));
  await endStale(f, db, now).catch(() => logFermata(f.log, "owner_grant_end_failed"));
  // Any Lockdown row whose alert hasn't gone out: a terminal switch, or a web one whose mail failed (FER-0009).
  await alertLockdown(env, f, db, now).catch(() => logFermata(f.log, "lockdown_alert_failed"));
  // Whatever the safety log lacks: a terminal switch, or a web one whose entry failed (OPS-0005).
  await refill(env, f.log, db, now);
  // A jump in Sign-in mail over the last hour (threat model B18).
  await alertVolume(env, f, db, now).catch(() => logFermata(f.log, "sign_in_volume_failed"));
  // Changes to the public blog that no mail has told yet (FER-0027, D-467).
  await mailNotices(env, f, db, now, "hourly").catch(() => logFermata(f.log, "owner_notice_failed"));
}
