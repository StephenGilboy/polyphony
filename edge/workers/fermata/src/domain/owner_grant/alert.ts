// The Owner alert (FER-0007, D-34, D-331). Pure: the facts an alert and a
// digest line carry, the message, and the coarse browser and country. It
// goes only to OWNER_EMAIL, through the Sign-in binding; the shell sends
// it. The client's name is its own words, so it is labelled as such and
// kept out of the Subject. No code, secret or SubjectId is ever an input.
import { isoUtc } from "../pages/grants.ts";
import { type SignInMail, address, hasControl } from "../sign_in/mail.ts";

/**
 * held: a Pending owner grant waits; denied: the code that entered the
 * lockout; locked: a code during it; backup_used: a backup code released
 * (FER-0008, D-36); backup_spent_reuse: a spent backup code entered again;
 * backup_set_made: a new backup set replaced the live one; totp_enrolled:
 * a new authenticator replaced the old one (FER-0012, D-374).
 */
export type AlertKind = "held" | "denied" | "locked" | "backup_used" | "backup_spent_reuse" | "backup_set_made" | "totp_enrolled";

/** The kinds that are always mailed at once, even inside an open window (D-36, D-374). */
export const BACKUP_KINDS: readonly AlertKind[] = Object.freeze(["backup_used", "backup_spent_reuse", "backup_set_made", "totp_enrolled"]);

export interface AlertFacts {
  readonly kind: AlertKind;
  /** Unix seconds. */
  readonly at: number;
  /** The client's own name for itself. */
  readonly client: string;
  readonly host: string;
  /** The Scopes asked for, space-separated. */
  readonly scopes: string;
  /** A two-letter country from the request's cf object, or null. */
  readonly country: string | null;
  readonly browser: string;
  /** Where the code was entered: a Pending owner grant's page (the default) or the Grants page's Owner step (D-326), which has no client. */
  readonly place?: AlertPlace;
  /** backup_used only: unspent codes left in the live set, or null when they couldn't be counted. */
  readonly left?: number | null;
  /** totp_enrolled only: the backup set was replaced in the same commit. */
  readonly backupReplaced?: boolean;
}

export type AlertPlace = "hold" | "grants";

/** The most lines one window's digest keeps; the rest are counted in one more entry. */
export const DIGEST_MAX_LINES = 50;

/** A digest line: what happened, when, and the client, host and Scopes. Not the country or browser. */
export function digestLine(f: AlertFacts): string {
  return JSON.stringify({
    kind: f.kind,
    at: f.at,
    client: f.client,
    host: f.host,
    scopes: f.scopes,
    ...(f.place === "grants" ? { place: "grants" } : {}),
    ...(f.kind === "backup_used" && typeof f.left === "number" ? { left: f.left } : {}),
    ...(f.kind === "totp_enrolled" && f.backupReplaced === true ? { backupReplaced: true } : {}),
  });
}

const FAMILIES: readonly (readonly [RegExp, string])[] = [
  [/\bEdg(e|A|iOS)?\//, "Edge"],
  [/\bOPR\//, "Opera"],
  [/\bFirefox\/|\bFxiOS\//, "Firefox"],
  [/\bChrome\/|\bCriOS\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];

/** The browser's family from its User-Agent, never its version: "another browser" when unknown. */
export function browserFamily(ua: string | null): string {
  if (ua === null) return "another browser";
  for (const [re, name] of FAMILIES) if (re.test(ua)) return name;
  return "another browser";
}

/** The request's country (Cloudflare's two-letter code), or null. Never the city (FU-647). */
export function countryOf(cf: unknown): string | null {
  const c = (cf as { country?: unknown } | null | undefined)?.country;
  return typeof c === "string" && /^[A-Z][A-Z0-9]$/.test(c) ? c : null;
}

type HoldKind = "held" | "denied";

const SUBJECTS: Record<HoldKind, (site: string) => string> = {
  held: (site) => `An Owner sign-in on ${site} is waiting for your code`,
  denied: (site) => `An Owner sign-in on ${site} was denied after wrong codes`,
};

const OPENINGS: Record<HoldKind, (site: string) => string> = {
  held: (site) => `An app asked for the Owner's access on ${site} and is waiting for a code from your authenticator.`,
  denied: (site) => `Too many wrong codes were entered for an Owner sign-in on ${site}, so it was denied and every Owner release is locked for the next hour.`,
};

const CLOSINGS: Record<HoldKind, string> = {
  held: "If this was you, enter the code on the page in your browser. If it wasn't, someone can read your email: enter no code, and nothing is granted. Later Owner sign-ins within a day of this one come together in one digest.",
  denied: "If this wasn't you, someone can read your email and is guessing codes. Existing connections are unchanged. Another lockout within the hour goes in the digest, not a new email.",
};

/**
 * The alert sent at once: the first hold in a window, or the entry into
 * the lockout. Null when a part could inject a header or the recipient is
 * not an address; a locked attempt is never sent at once.
 */
export function ownerAlertMail(m: { readonly to: string; readonly from: string; readonly siteName: string; readonly facts: AlertFacts }): SignInMail | null {
  const kind = m.facts.kind;
  if (kind === "locked") return null;
  if (!address(m.to) || !address(m.from) || [m.siteName, m.facts.client, m.facts.host, m.facts.scopes, m.facts.browser].some(hasControl)) return null;
  if (kind === "backup_used" || kind === "backup_spent_reuse") return backupMail(m.to, m.from, m.siteName, m.facts, kind);
  if (kind === "backup_set_made") return setMadeMail(m.to, m.from, m.siteName, m.facts);
  if (kind === "totp_enrolled") return enrolledMail(m.to, m.from, m.siteName, m.facts);
  if (m.facts.place === "grants") {
    // Only a lockout entry comes from the Grants page: it holds nothing for an app.
    if (kind !== "denied") return null;
    const text = [
      `Too many wrong codes were entered on your connections page on ${m.siteName}, to see everyone's connections, so every Owner code is locked for the next hour.`,
      "",
      `When: ${isoUtc(m.facts.at)}`,
      `From: ${m.facts.browser}, country ${m.facts.country ?? "unknown"}`,
      "",
      GRANTS_CLOSING,
      "",
    ].join("\n");
    return Object.freeze({ to: m.to, from: m.from, subject: `Wrong codes on your connections page on ${m.siteName}`, text });
  }
  const text = [
    OPENINGS[kind](m.siteName),
    "",
    `The app calls itself "${m.facts.client}" (its own words, not checked).`,
    `It returns to: ${m.facts.host}`,
    `It asked for: ${m.facts.scopes}`,
    `When: ${isoUtc(m.facts.at)}`,
    `From: ${m.facts.browser}, country ${m.facts.country ?? "unknown"}`,
    "",
    CLOSINGS[kind],
    "",
  ].join("\n");
  return Object.freeze({ to: m.to, from: m.from, subject: SUBJECTS[kind](m.siteName), text });
}

/** How many codes the live set has left, in words. */
function leftLine(left: number | null | undefined): string {
  if (typeof left !== "number" || !Number.isSafeInteger(left) || left < 0) return "Fermata couldn't count how many backup codes are left.";
  if (left === 0) return "That was your last backup code.";
  return left === 1 ? "1 backup code is left in your set." : `${left} backup codes are left in your set.`;
}

const BACKUP_CLOSINGS: Record<"backup_used" | "backup_spent_reuse", string> = {
  backup_used:
    "If this was you, keep the rest offline and make a new set to replace the one you used. If it wasn't, someone has one of your backup codes and can read your email: make a new set of backup codes at once, which stops every old one working.",
  backup_spent_reuse:
    "It was refused and counted as a wrong code; nothing was granted. If this wasn't you, someone has seen one of your used backup codes and can read your email: make a new set of backup codes, which stops every old one working.",
};

/** Where a new backup set is made (FER-0012 PR 3), in words and a path: Owner alerts carry no link. */
function newSetWhere(siteName: string): string {
  return `To make a new set, sign in to your connections page on ${siteName} (/oauth/grants), then use "Make new backup codes" under Backup codes. A new set replaces every old code, used or not.`;
}

/** A backup code used or reused (FER-0008, D-36): always mailed at once, never naming the code. */
function backupMail(to: string, from: string, siteName: string, f: AlertFacts, kind: "backup_used" | "backup_spent_reuse"): SignInMail {
  const where = f.place === "grants" ? `on your connections page on ${siteName}` : `for an Owner sign-in on ${siteName}`;
  const opening = kind === "backup_used" ? `One of your backup codes was just used ${where}.` : `A backup code that was already used was entered again ${where}.`;
  const app =
    f.place === "grants" ? [] : [`The app calls itself "${f.client}" (its own words, not checked).`, `It returns to: ${f.host}`, `It asked for: ${f.scopes}`];
  const text = [
    opening,
    ...(kind === "backup_used" ? [leftLine(f.left)] : []),
    "",
    ...app,
    `When: ${isoUtc(f.at)}`,
    `From: ${f.browser}, country ${f.country ?? "unknown"}`,
    "",
    BACKUP_CLOSINGS[kind],
    ...(kind === "backup_used" ? ["", newSetWhere(siteName)] : []),
    "",
  ].join("\n");
  const subject = kind === "backup_used" ? `A backup code was used on ${siteName}` : `A used backup code was entered on ${siteName}`;
  return Object.freeze({ to, from, subject, text });
}

/** A new backup set was made (FER-0008 PR 4): always mailed at once, with no code. */
function setMadeMail(to: string, from: string, siteName: string, f: AlertFacts): SignInMail {
  const text = [
    `A new set of backup codes was just made on your connections page on ${siteName}. The old ones no longer work.`,
    "",
    `When: ${isoUtc(f.at)}`,
    `From: ${f.browser}, country ${f.country ?? "unknown"}`,
    "",
    "If this was you, keep the new codes offline. If it wasn't, someone can read your email and had one of your codes: make a new set yourself at once, which stops theirs working.",
    "",
  ].join("\n");
  return Object.freeze({ to, from, subject: `New backup codes were made on ${siteName}`, text });
}

/** A new authenticator was set up (FER-0012, D-374): always mailed at once, with no secret or code. */
function enrolledMail(to: string, from: string, siteName: string, f: AlertFacts): SignInMail {
  const text = [
    `A new authenticator was just set up on your connections page on ${siteName}. Codes from the old one no longer work. Every other browser signed in to your connections page was signed out.`,
    ...(f.backupReplaced === true ? ["It was started with a backup code, so a new set of backup codes was made too. The old backup codes no longer work."] : []),
    "",
    `When: ${isoUtc(f.at)}`,
    `From: ${f.browser}, country ${f.country ?? "unknown"}`,
    "",
    "If this was you, nothing else is needed. If it wasn't, someone can read your email and had one of your codes: run the setup script's authenticator reset, which outranks this one, then press Lockdown on your connections page.",
    "",
  ].join("\n");
  return Object.freeze({ to, from, subject: `A new authenticator was set up on ${siteName}`, text });
}

const GRANTS_CLOSING = "If this wasn't you, someone can read your email and is guessing codes. Nothing was shown and existing connections are unchanged. Another lockout within the hour goes in the digest, not a new email.";

const GRANTS_KINDS: Record<AlertKind, string> = {
  held: "A code was entered on your connections page",
  denied: "Wrong codes on your connections page entered the lockout",
  locked: "A code was posted on your connections page during the lockout",
  backup_used: "A backup code was used on your connections page",
  backup_spent_reuse: "A used backup code was entered again on your connections page",
  backup_set_made: "New backup codes were made on your connections page",
  totp_enrolled: "A new authenticator was set up on your connections page",
};

const KINDS: Record<AlertKind, string> = {
  held: "An Owner sign-in waited for a code",
  denied: "Wrong codes entered the lockout",
  locked: "A code was posted during the lockout",
  backup_used: "A backup code was used",
  backup_spent_reuse: "A used backup code was entered again",
  backup_set_made: "New backup codes were made",
  totp_enrolled: "A new authenticator was set up",
};

/** A digest entry's first line: what happened and when, with codes left for a backup use. */
function headOf(l: Omit<AlertFacts, "country" | "browser">): string {
  const what = (l.place === "grants" ? GRANTS_KINDS : KINDS)[l.kind];
  const left = l.kind === "backup_used" && typeof l.left === "number" ? ` (${l.left} left)` : l.backupReplaced === true ? " (new backup codes too)" : "";
  return `${what}${left}, ${isoUtc(l.at)}`;
}

/** Text with each C0 or C1 control character turned into a space. */
function spaced(text: string): string {
  return Array.from(text, (c) => (hasControl(c) ? " " : c)).join("");
}

/** A stored digest line read back, or null when it isn't one this module wrote. */
function lineOf(v: unknown): Omit<AlertFacts, "country" | "browser"> | null {
  const l = v as Partial<Record<keyof AlertFacts, unknown>> | null;
  if (l === null || typeof l !== "object") return null;
  const kind = l.kind;
  if (typeof kind !== "string" || !Object.hasOwn(KINDS, kind)) return null;
  if (typeof l.at !== "number" || !Number.isSafeInteger(l.at) || l.at < 0) return null;
  if (typeof l.client !== "string" || typeof l.host !== "string" || typeof l.scopes !== "string") return null;
  if (l.place !== undefined && l.place !== "grants") return null;
  if (l.left !== undefined && (kind !== "backup_used" || typeof l.left !== "number" || !Number.isSafeInteger(l.left) || l.left < 0)) return null;
  if (l.backupReplaced !== undefined && (kind !== "totp_enrolled" || l.backupReplaced !== true)) return null;
  return {
    kind: kind as AlertKind,
    at: l.at,
    client: l.client,
    host: l.host,
    scopes: l.scopes,
    ...(l.place === "grants" ? { place: "grants" as const } : {}),
    ...(typeof l.left === "number" ? { left: l.left } : {}),
    ...(l.backupReplaced === true ? { backupReplaced: true } : {}),
  };
}

/**
 * The digest of an ended window (D-331): one entry per line, in order. Null
 * when there is nothing to send, the recipient isn't an address or a part
 * could inject a header; a line that can't be read is counted, not shown.
 */
export function ownerDigestMail(m: { readonly to: string; readonly from: string; readonly siteName: string; readonly lines: readonly unknown[] }): SignInMail | null {
  if (m.lines.length === 0 || !address(m.to) || !address(m.from) || hasControl(m.siteName)) return null;
  const more = m.lines.reduce<number>((n, v) => {
    const c = (v as { kind?: unknown; count?: unknown } | null)?.kind === "more" ? (v as { count?: unknown }).count : undefined;
    return typeof c === "number" && Number.isSafeInteger(c) && c > 0 ? n + c : n;
  }, 0);
  const read = m.lines.filter((v) => (v as { kind?: unknown } | null)?.kind !== "more").map(lineOf);
  const entries = read.flatMap((l) =>
    l === null
      ? []
      : l.place === "grants"
        ? [headOf(l)]
        : [[headOf(l), `  The app calls itself "${spaced(l.client)}" (its own words, not checked).`, `  It returns to: ${spaced(l.host)}`, `  It asked for: ${spaced(l.scopes)}`].join("\n")],
  );
  const unread = read.length - entries.length;
  const text = [
    `Your Owner alert digest for ${m.siteName}: what happened after the alert you were sent, in the day that followed it.`,
    "",
    ...entries.flatMap((e) => [e, ""]),
    ...(more > 0 ? [`${more} more after these were counted but not listed.`, ""] : []),
    ...(unread > 0 ? [`${unread} more could not be read.`, ""] : []),
    "If none of this was you, someone can read your email. Nothing was granted without a code from your authenticator or one of your backup codes.",
    "",
  ].join("\n");
  return Object.freeze({ to: m.to, from: m.from, subject: `Your Owner alert digest for ${m.siteName}`, text });
}
