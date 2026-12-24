// Telling the Owner about a jump in Sign-in mail (threat model B18), from
// the hourly cron, so a sign-in request does no more work. A jump is
// recorded first and mailed second: a send that fails, or a run that dies,
// is tried again by the next run, even if the hour is quiet by then, and
// only a mail that went out starts the day before the next one.
import { parseSignInLimits } from "../../domain/sign_in/limits.ts";
import { VOLUME_ALERT_EVERY, VOLUME_CLAIM_SECS, isJump, volumeAlertMail, volumeSince } from "../../domain/sign_in/volume.ts";
import { logFermata, logFermataSettings } from "../oauth/log.ts";
import { pagesFor } from "../pages.ts";
import type { Fermata } from "../startup.ts";
import { type D1Database, claimVolumeAlert, countSignInLinks, markVolumeAlertSent, recordVolumeJump } from "../storage/index.ts";
import { mailOwner } from "./alert.ts";

type F = Pick<Fermata, "environment" | "log">;

async function look(env: Readonly<Record<string, unknown>>, f: F, db: D1Database, now: number): Promise<void> {
  const limits = parseSignInLimits(env["FERMATA_SIGN_IN_LIMITS"]);
  if (limits === null) {
    logFermataSettings(f.log, "sign_in_unconfigured", ["FERMATA_SIGN_IN_LIMITS"]);
    return;
  }
  const count = await countSignInLinks(db, volumeSince(now), now);
  if (!count.ok) {
    logFermata(f.log, "sign_in_volume_failed");
    return;
  }
  if (!isJump(count.value.links, limits)) return;
  const recorded = await recordVolumeJump(db, count.value, now, Math.max(0, now - VOLUME_ALERT_EVERY));
  if (!recorded.ok) logFermata(f.log, "sign_in_volume_failed");
  // Logged for each hour of a jump, mailed or not, with no count: the count would show the line.
  logFermata(f.log, "sign_in_volume_jumped");
}

/** One hourly look: records a jump, then mails the Owner about the one still waiting, if any. */
export async function alertVolume(env: Readonly<Record<string, unknown>>, f: F, db: D1Database, now: number): Promise<void> {
  await look(env, f, db, now);
  const p = await pagesFor(env);
  const due = p === null ? null : await claimVolumeAlert(db, now, Math.max(0, now - VOLUME_CLAIM_SECS));
  if (p === null || due === null || !due.ok) {
    logFermata(f.log, "sign_in_volume_failed");
    return;
  }
  const jump = due.value;
  if (jump === null) return;
  const sent = await mailOwner(env, f, (to, from) => volumeAlertMail({ to, from, siteName: p.shell.siteName, environment: f.environment, volume: jump, countedAt: jump.countedAt, now }));
  if (sent && !(await markVolumeAlertSent(db, now)).ok) logFermata(f.log, "sign_in_volume_failed");
}
