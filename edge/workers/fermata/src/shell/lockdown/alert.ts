// Mailing the Owner about each Lockdown row (FER-0009 PR 5b, D-37): run in
// waitUntil after a web switch, and by the hourly cron for any row whose
// alert hasn't gone out (how a terminal switch is alerted). A row is marked
// only after its mail went, so a failed send is tried again next hour; two
// runs that overlap can both send, and a second mail beats a lost one.
import { lockdownMail } from "../../domain/lockdown/alert.ts";
import { pagesFor } from "../pages.ts";
import { logFermata } from "../oauth/log.ts";
import { mailOwner } from "../owner_grant/alert.ts";
import type { Fermata } from "../startup.ts";
import { type D1Database, markLockdownAlerted, unalertedLockdownRows } from "../storage/index.ts";

export async function alertLockdown(env: Readonly<Record<string, unknown>>, f: Pick<Fermata, "environment" | "log">, db: D1Database, now: number): Promise<void> {
  const p = await pagesFor(env);
  const rows = await unalertedLockdownRows(db);
  if (p === null || !rows.ok) {
    logFermata(f.log, "lockdown_alert_failed");
    return;
  }
  for (const r of rows.value) {
    const sent = await mailOwner(env, f, (to, from) => lockdownMail({ to, from, siteName: p.shell.siteName, environment: f.environment, alert: r }));
    if (sent && !(await markLockdownAlerted(db, r.id, now)).ok) logFermata(f.log, "lockdown_alert_failed");
  }
}
