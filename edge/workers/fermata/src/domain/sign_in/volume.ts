// A jump in Sign-in mail (threat model B18). Pure: how much mail in an hour
// is a jump, and the Owner's alert about one. The limits on Sign-in mail
// (D-268) do the stopping; this only tells the Owner. The line comes from
// the per-email limit, which is deploy config, so the figure itself is
// never in the repo, a log or the mail (D-06). The mail carries two counts
// and nothing a requester typed.
import type { Served } from "../config.ts";
import { dateInWords } from "../pages/grants.ts";
import type { SignInLimits } from "./limits.ts";
import { type SignInMail, address, hasControl, siteIn } from "./mail.ts";

const HOUR = 60 * 60;

/** A jump is this many times the per-email limit's count of links in an hour, whatever window that limit has. */
export const JUMP_TIMES = 5;
/** However low the per-email limit is, fewer links than this in an hour are ordinary use. */
export const JUMP_FLOOR = 20;
/** How long after one alert the next may go, in seconds. */
export const VOLUME_ALERT_EVERY = 24 * HOUR;
/** How long a run has to send before another may try: shorter than the hour between runs. */
export const VOLUME_CLAIM_SECS = HOUR / 2;

/** What a run counted over the last hour. */
export type SignInVolume = { readonly links: number; readonly addresses: number };

/** The start of the hour a run at now counts. */
export const volumeSince = (now: number): number => Math.max(0, now - HOUR);

/** Whether an hour's links are a jump under these limits. */
export const isJump = (links: number, limits: SignInLimits): boolean => links >= Math.max(JUMP_FLOOR, JUMP_TIMES * limits.perEmail.count);

/**
 * The alert. `countedAt` is when the hour was counted; a mail that went out
 * late (an earlier send failed) doesn't call it the last hour. The counts
 * are of links made, each before its mail is sent, so the words don't say
 * that every mail arrived. Null when a
 * part could inject a header or an address isn't one.
 */
export function volumeAlertMail(m: {
  readonly to: string;
  readonly from: string;
  readonly siteName: string;
  readonly environment: Served;
  readonly volume: SignInVolume;
  readonly countedAt: number;
  readonly now: number;
}): SignInMail | null {
  if (!address(m.to) || !address(m.from) || hasControl(m.siteName)) return null;
  const { links, addresses } = m.volume;
  const late = m.now - m.countedAt >= VOLUME_CLAIM_SECS;
  const place = `${m.environment.charAt(0).toUpperCase()}${m.environment.slice(1)}`;
  const text = [
    `${place} tried to send an unusual number of sign-in emails in ${late ? "one hour" : "the last hour"}. Some may not have been delivered.`,
    "",
    `  Emails: ${links}, for ${addresses === 1 ? "one address" : `${addresses} different addresses`}`,
    `  Counted: ${dateInWords(m.countedAt)}`,
    "",
    "If you just shared the site with a lot of people, this may be them. There is nothing to do.",
    "",
    "If not, someone may be typing in other people's addresses to fill their inboxes. These emails alone give nobody access. The limits for each address and each network are still on, but a flood from many networks can get past them.",
    "",
    'To look into it, ask Claude to follow "Sign-in emails" in development/runbooks/alerts.md.',
    "",
    `You will get at most one of these emails a day from ${m.environment}, even if it keeps going.`,
    "",
  ].join("\n");
  return Object.freeze({ to: m.to, from: m.from, subject: `Unusual number of sign-in emails from ${siteIn(m.siteName, m.environment)}`, text });
}
