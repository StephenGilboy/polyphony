// The Owner alert (FER-0007, D-34, D-331). Pure: the facts an alert and a
// digest line carry, the message, and the coarse browser and country. It
// goes only to OWNER_EMAIL, through the Sign-in binding; the shell sends
// it. The client's name is its own words, so it is labelled as such and
// kept out of the Subject. No code, secret or SubjectId is ever an input.
import type { Served } from "../config.ts";
import { surelyThisDevice } from "../oauth/client_identity.ts";
import { dateInWords, isoUtc } from "../pages/grants.ts";
import { type SignInMail, address, hasControl, siteIn } from "../sign_in/mail.ts";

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
  /** The Scopes held for the Owner's code, space-separated: what the app would get, which may differ from what it asked for (D-449). */
  readonly scopes: string;
  /** A two-letter country from the request's cf object, or null. */
  readonly country: string | null;
  readonly browser: string;
  /** Where the code was entered: a Pending owner grant's page (the default), or the Grants page's Owner step (D-326) or the confirm page (FER-0013), which have no client. */
  readonly place?: AlertPlace;
  /** backup_used only: unspent codes left in the live set, or null when they couldn't be counted. */
  readonly left?: number | null;
  /** totp_enrolled only: the backup set was replaced in the same commit. */
  readonly backupReplaced?: boolean;
  /** denied on the Grants page only, for the mail sent at once: the session had already passed the Owner's code step. */
  readonly pastCodeStep?: boolean;
  /** totp_enrolled only, for the mail sent at once: the Owner's own pages are open here, so other browsers were signed out of those too (FER-0013). */
  readonly ownPages?: boolean;
}

export type AlertPlace = "hold" | "grants" | "confirm";

/** Whether a client waits on the code: only at a Pending owner grant. */
const hasApp = (f: Pick<AlertFacts, "place">): boolean => f.place === undefined || f.place === "hold";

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
    ...(hasApp(f) ? {} : { place: f.place }),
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

// A dot inside a word, with the three other characters a URL parser reads as one.
const LINK_DOT = /(?<=\S)[.\u3002\uff0e\uff61](?=\S)/gu;

// Characters that draw as a double quote, and ones that draw as a single quote, so that two in a row draw as a double one:
// a name stands between two of ours. From Unicode's look-alike table (confusables.txt) and what fonts draw. The table's
// real letters (U+05D9, U+05F2, U+144A, U+16CC) stay out, because changing them would spoil ordinary names.
const DOUBLE = String.raw`"\u02ba\u02dd\u02ee\u02f6\u05f4\u1cd3\u201c-\u201f\u2033\u2034\u2036\u2037\u2057\u275d\u275e\u2e42\u3003\u301d-\u301f\uff02\u{1f676}-\u{1f678}`;
const SINGLE = String.raw`'\x60\u00b4\u02b9\u02bb-\u02be\u02c8\u02ca\u02cb\u02f4\u0384\u055a\u055b\u055d\u05f3\u07f4\u07f5\u1fbd\u1fbf\u1ffe\u2018-\u201b\u2032\u2035\u275b\u275c\u2cff\ua78b\ua78c\uff07\uff40\u{16f51}\u{16f52}\u{1e94b}`;
const DOUBLE_QUOTES = new RegExp(`[${DOUBLE}${SINGLE}]{2,}|[${DOUBLE}]`, "gu");
// What a mail app draws as nothing: between two single quotes it would leave them looking like a double one.
const UNSEEN = /\p{Default_Ignorable_Code_Point}/gu;

/**
 * An app's own words (its name, or where it returns to) so that a mail app
 * has nothing to make a link or an address of, and so that a name can't
 * close its own quotes and go on in words that look like Fermata's. Always,
 * with no guess about what looks like a link. It changes what the mail
 * shows, never what is stored. An older name may still hold a line or
 * paragraph separator.
 */
function unlinked(text: string): string {
  return text
    .replace(/[\u2028\u2029]/g, " ")
    .replace(UNSEEN, "")
    .replace(DOUBLE_QUOTES, "'")
    .replace(LINK_DOT, "[.]")
    .replaceAll("://", "[:]//")
    .replace(/[@\uff20\ufe6b]/g, "[at]");
}

type App = Pick<AlertFacts, "client" | "host">;

/** Says why there are brackets, as its own paragraph: only when one of these apps has a dot in them. */
function bracketNote(apps: readonly App[]): string[] {
  const dotted = apps.some((a) => [a.client, a.host].some((t) => unlinked(t).includes("[.]")));
  return dotted ? ["Dots in names and addresses are in brackets, so that your mail app doesn't make them links.", ""] : [];
}

/** The app in the mails sent at once about a wrong or backup code. `label` says how the Scopes stand to it, and never that it asked for them. */
function appSentences(f: Pick<AlertFacts, "client" | "host" | "scopes">, label: string): string[] {
  return [`The app calls itself "${unlinked(f.client)}" (its own words, not checked).`, `It returns to: ${unlinked(f.host)}`, `${label}: ${f.scopes}`];
}

/** What the app is and what is held for it, as the held alert and a digest entry show it: one indented line each. `label` as in appSentences. */
function appLines(f: Pick<AlertFacts, "client" | "host" | "scopes">, label: string): string[] {
  const where = surelyThisDevice(f.host) ? " (an app on the computer that was signing in)" : "";
  return [`  App: "${unlinked(f.client)}" (the name it gave itself, not checked)`, `  Returns to: ${unlinked(f.host)}${where}`, `  ${label}: ${f.scopes}`];
}

const INBOX_ADVICE = "so they can probably read your email. Change your email password and sign out its other devices.";

/**
 * The first hold in a window (FU-979). A hold exists only after the mailed
 * link was opened in the browser that asked and the app was approved there,
 * so the mail says that an address typed in isn't enough. Its code came in
 * the same step, right or wrong (FER-0026): the mail is true for both.
 */
function heldMail(to: string, from: string, siteName: string, environment: Served, f: AlertFacts): SignInMail {
  const text = [
    `Someone signed in with your email address and entered a code to connect an app in your name on ${environment}.`,
    "",
    `  When: ${dateInWords(f.at)}`,
    ...appLines(f, "With a right code it gets"),
    `  From: ${f.browser}, country ${f.country ?? "unknown"}`,
    "",
    ...bracketNote([f]),
    "If you are connecting an app right now, this is you. There is nothing to do.",
    "",
    `If it isn't you: typing your email address is not enough to get this far. Someone opened the sign-in link we emailed you and approved the app, ${INBOX_ADVICE} Then check your connections page on ${environment} (/oauth/grants). If the app is listed there as connected, the code was right: end it, and press Lockdown on that page.`,
    "",
    "Any more sign-ins like this in the next day will come in one summary, not separate emails.",
    "",
  ].join("\n");
  return Object.freeze({ to, from, subject: `An app is being connected on ${siteIn(siteName, environment)}`, text });
}

/**
 * The alert sent at once: the first hold in a window, or the entry into
 * the lockout. Null when a part could inject a header or the recipient is
 * not an address; a locked attempt is never sent at once.
 */
export function ownerAlertMail(m: { readonly to: string; readonly from: string; readonly siteName: string; readonly environment: Served; readonly facts: AlertFacts }): SignInMail | null {
  const kind = m.facts.kind;
  if (kind === "locked") return null;
  if (!address(m.to) || !address(m.from) || [m.siteName, m.facts.client, m.facts.host, m.facts.scopes, m.facts.browser].some(hasControl)) return null;
  if (kind === "held" && hasApp(m.facts)) return heldMail(m.to, m.from, m.siteName, m.environment, m.facts);
  const site = siteIn(m.siteName, m.environment);
  if (kind === "backup_used" || kind === "backup_spent_reuse") return backupMail(m.to, m.from, m.siteName, m.environment, m.facts, kind);
  if (kind === "backup_set_made") return setMadeMail(m.to, m.from, site, m.facts);
  if (kind === "totp_enrolled") return enrolledMail(m.to, m.from, site, m.facts);
  if (!hasApp(m.facts)) {
    // Only a lockout entry comes from these pages: they hold nothing for an app.
    if (kind !== "denied") return null;
    if (m.facts.place === "confirm") return confirmDeniedMail(m.to, m.from, site, m.facts);
    const past = m.facts.pastCodeStep === true;
    const text = [
      `Too many wrong codes were entered on your connections page on ${site}, ${past ? "by a sign-in that had already passed its code step" : "to see everyone's connections"}, so every Owner code is locked for the next hour.`,
      "",
      `When: ${isoUtc(m.facts.at)}`,
      `From: ${m.facts.browser}, country ${m.facts.country ?? "unknown"}`,
      "",
      past ? PAST_CODE_STEP_CLOSING : CODE_STEP_CLOSING,
      "",
    ].join("\n");
    return Object.freeze({ to: m.to, from: m.from, subject: `Wrong codes on your connections page on ${site}`, text });
  }
  const text = [
    `Too many wrong codes were entered for an Owner sign-in on ${site}, so it was denied and every Owner release is locked for the next hour.`,
    "",
    ...appSentences(m.facts, "It would have got"),
    `When: ${isoUtc(m.facts.at)}`,
    `From: ${m.facts.browser}, country ${m.facts.country ?? "unknown"}`,
    "",
    ...bracketNote([m.facts]),
    "If this wasn't you, someone can read your email and is guessing codes. Existing connections are unchanged. Another lockout within the hour goes in the digest, not a new email.",
    "",
  ].join("\n");
  return Object.freeze({ to: m.to, from: m.from, subject: `An Owner sign-in on ${site} was denied after wrong codes`, text });
}

/** Wrong codes on the confirm page entered the lockout (FER-0013): that browser held a live Owner session. */
function confirmDeniedMail(to: string, from: string, site: string, f: AlertFacts): SignInMail {
  const text = [
    `Too many wrong codes were entered to confirm something on your own pages on ${site}, so it was cancelled and every Owner code is locked for the next hour.`,
    "",
    `When: ${isoUtc(f.at)}`,
    `From: ${f.browser}, country ${f.country ?? "unknown"}`,
    "",
    CONFIRM_CLOSING,
    "",
  ].join("\n");
  return Object.freeze({ to, from, subject: `Wrong codes on your own pages on ${site}`, text });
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
function newSetWhere(siteName: string, environment: Served): string {
  return `To make a new set, sign in to your connections page on ${siteName} (${environment}, /oauth/grants), then use "Make new backup codes" under Backup codes. A new set replaces every old code, used or not.`;
}

/** A backup code used or reused (FER-0008, D-36): always mailed at once, never naming the code. */
function backupMail(to: string, from: string, siteName: string, environment: Served, f: AlertFacts, kind: "backup_used" | "backup_spent_reuse"): SignInMail {
  const site = siteIn(siteName, environment);
  const where = f.place === "confirm" ? `to confirm something on your own pages on ${site}` : f.place === "grants" ? `on your connections page on ${site}` : `for an Owner sign-in on ${site}`;
  const opening = kind === "backup_used" ? `One of your backup codes was just used ${where}.` : `A backup code that was already used was entered again ${where}.`;
  const app = !hasApp(f) ? [] : appSentences(f, kind === "backup_used" ? "It gets" : "It was waiting to get");
  const text = [
    opening,
    ...(kind === "backup_used" ? [leftLine(f.left)] : []),
    "",
    ...app,
    `When: ${isoUtc(f.at)}`,
    `From: ${f.browser}, country ${f.country ?? "unknown"}`,
    "",
    ...(hasApp(f) ? bracketNote([f]) : []),
    BACKUP_CLOSINGS[kind],
    ...(kind === "backup_used" ? ["", newSetWhere(siteName, environment)] : []),
    "",
  ].join("\n");
  const subject = kind === "backup_used" ? `A backup code was used on ${site}` : `A used backup code was entered on ${site}`;
  return Object.freeze({ to, from, subject, text });
}

/** A new backup set was made (FER-0008 PR 4): always mailed at once, with no code. */
function setMadeMail(to: string, from: string, site: string, f: AlertFacts): SignInMail {
  const text = [
    `A new set of backup codes was just made on your connections page on ${site}. The old ones no longer work.`,
    "",
    `When: ${isoUtc(f.at)}`,
    `From: ${f.browser}, country ${f.country ?? "unknown"}`,
    "",
    "If this was you, keep the new codes offline. If it wasn't, someone can read your email and had one of your codes: make a new set yourself at once, which stops theirs working.",
    "",
  ].join("\n");
  return Object.freeze({ to, from, subject: `New backup codes were made on ${site}`, text });
}

/** When a new authenticator replaced the backup codes too: whoever set it up saw the new ones, and the reset leaves them working (FU-980). */
const REPLACED_ADVICE = "Then make a new set of backup codes there at once, because they have seen the new ones.";

/** A new authenticator was set up (FER-0012, D-374): always mailed at once, with no secret or code. */
function enrolledMail(to: string, from: string, site: string, f: AlertFacts): SignInMail {
  const text = [
    `A new authenticator was just set up on your connections page on ${site}. Codes from the old one no longer work. Every other browser signed in to your connections page${f.ownPages === true ? " or to your own pages" : ""} was signed out.`,
    ...(f.backupReplaced === true ? ["It was started with a backup code, so a new set of backup codes was made too. The old backup codes no longer work."] : []),
    "",
    `When: ${isoUtc(f.at)}`,
    `From: ${f.browser}, country ${f.country ?? "unknown"}`,
    "",
    `If this was you, nothing else is needed. If it wasn't, someone can read your email and had one of your codes: run the setup script's authenticator reset, which outranks this one, then press Lockdown on your connections page.${f.backupReplaced === true ? ` ${REPLACED_ADVICE}` : ""}`,
    "",
  ].join("\n");
  return Object.freeze({ to, from, subject: `A new authenticator was set up on ${site}`, text });
}

const WRONG_CODES_END = "The wrong codes themselves changed nothing. Another lockout within the hour goes in the digest, not a new email.";

/** A lockout at the code step: the emailed link alone already shows the Owner's own Grants and can end them. It speaks for this sign-in only, because the lockout counts an hour of codes and an earlier session may have got further. */
const CODE_STEP_CLOSING = `If this wasn't you, someone can read your email and is guessing codes. This sign-in could see your own connections and end them, but not see anyone else's. ${WRONG_CODES_END}`;

/** A lockout past the code step: that session had everyone's Grants, and the page's Lockdown refuses codes until the lockout ends. */
const PAST_CODE_STEP_CLOSING = `If this wasn't you, someone is using a sign-in where a right code was already entered. They could see everyone's connections and end them. Turn Lockdown on from the terminal (lockdown.sh), because the page takes no codes during the lock. Then change your email password and sign out its other devices. ${WRONG_CODES_END}`;

/** A lockout on the confirm page: that browser was signed in to the Owner's own pages, so a right code was entered in it before, and it may have reached the connections page too. */
const CONFIRM_CLOSING = `If this wasn't you, someone is using a sign-in where a right code was already entered. They could read your own pages, and may have seen everyone's connections and ended them. Turn Lockdown on from the terminal (lockdown.sh), because the page takes no codes during the lock. Then change your email password and sign out its other devices. ${WRONG_CODES_END}`;

const CONFIRM_KINDS: Partial<Record<AlertKind, string>> = {
  denied: "Wrong codes to confirm something on your own pages entered the lockout",
  locked: "A code to confirm something on your own pages was posted during the lockout",
  backup_used: "A backup code was used to confirm something on your own pages",
  backup_spent_reuse: "A used backup code was entered again to confirm something on your own pages",
};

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
  held: "An app got as far as asking for your authenticator code",
  denied: "Wrong codes entered the lockout",
  locked: "A code was posted during the lockout",
  backup_used: "A backup code was used",
  backup_spent_reuse: "A used backup code was entered again",
  backup_set_made: "New backup codes were made",
  totp_enrolled: "A new authenticator was set up",
};

type DigestLine = Omit<AlertFacts, "country" | "browser">;

/** A digest entry's first line: what happened, with codes left for a backup use. */
function headOf(l: DigestLine): string {
  const what = (l.place === "confirm" ? CONFIRM_KINDS[l.kind] : l.place === "grants" ? GRANTS_KINDS[l.kind] : undefined) ?? KINDS[l.kind];
  const left = l.kind === "backup_used" && typeof l.left === "number" ? ` (${l.left} left)` : l.backupReplaced === true ? " (new backup codes too)" : "";
  return `${what}${left}`;
}

const HOUR = 60 * 60;

/** How long before the email something happened, or nothing when it is after `now`. */
function agoInWords(at: number, now: number): string {
  const secs = now - at;
  if (secs < 0) return "";
  if (secs < HOUR) return ", less than an hour before this email";
  const hours = Math.round(secs / HOUR);
  if (hours < 48) return `, about ${hours} ${hours === 1 ? "hour" : "hours"} before this email`;
  return `, about ${Math.round(hours / 24)} days before this email`;
}

/** One digest entry: what happened, when, and the app when there was one. */
function entryOf(l: DigestLine, now: number): string {
  const app = !hasApp(l) ? [] : appLines({ client: spaced(l.client), host: spaced(l.host), scopes: spaced(l.scopes) }, "What it was waiting to get");
  return [headOf(l), `  When: ${dateInWords(l.at)}${agoInWords(l.at, now)}`, ...app].join("\n");
}

/** What else to say and do about a kind if it wasn't the Owner, beyond the inbox. */
const NOT_YOU: Readonly<Record<AlertKind, string | null>> = Object.freeze({
  held: null,
  denied: "They were also trying codes.",
  locked: "They were also trying codes.",
  backup_used: "They also had one of your backup codes: make a new set of backup codes at once, which stops every old one working.",
  backup_spent_reuse: "They have also seen one of your used backup codes: make a new set of backup codes, which stops every old one working.",
  backup_set_made: "They also had one of your codes and made new backup codes: make a new set yourself at once, which stops theirs working.",
  totp_enrolled: "They also had one of your codes and set up their own authenticator: run the setup script's authenticator reset, which outranks theirs, then press Lockdown on your connections page.",
});

/** The kinds that happen only when a right code was entered. */
const RIGHT_CODE_KINDS: readonly AlertKind[] = Object.freeze(["backup_used", "backup_set_made", "totp_enrolled"]);

/**
 * How a digest ends (FU-979). When every entry is a waiting sign-in it can
 * say exactly what was done and that it gave no access. With other kinds,
 * or entries it can't show (`hidden`), it says only what holds for the
 * ones listed: a used backup code needs a new set even when it was the
 * Owner, because it is listed only when its own mail couldn't be sent.
 */
function digestEnding(entries: readonly DigestLine[], hidden: boolean, environment: Served): string[] {
  const page = `your connections page on ${environment} (/oauth/grants) for apps you don't recognise.`;
  const check = `Then check ${page}`;
  if (entries.length === 0) return [`This summary can't show what happened. Check ${page}`];
  if (!hidden && entries.every((l) => l.kind === "held" && hasApp(l))) {
    const one = entries.length === 1;
    return [
      `If you were connecting ${one ? "an app around then" : "apps at those times"}, this was you. There is nothing to do.`,
      "",
      `If it wasn't you: typing your email address is not enough to get this far. Someone opened the sign-in link we emailed you and approved the app, ${INBOX_ADVICE} ${check}`,
      "",
      `${one ? "This step alone gave the app no access. It" : "These steps alone gave no app access. They"} also needed a code from your authenticator or a backup code.`,
    ];
  }
  const kinds = entries.map((l) => l.kind);
  // The authenticator reset comes first: until it is done, the Owner may have no working code to make a backup set with.
  const enrolled = entries.filter((l) => l.kind === "totp_enrolled");
  const advice = [
    ...enrolled.map((l) => NOT_YOU[l.kind]),
    ...(enrolled.some((l) => l.backupReplaced === true) ? [REPLACED_ADVICE] : []),
    ...kinds.filter((k) => k !== "totp_enrolled").map((k) => NOT_YOU[k]),
  ];
  const more = [...new Set(advice.filter((t) => t !== null))];
  const access = kinds.some((k) => RIGHT_CODE_KINDS.includes(k))
    ? "A right code was used, so access may have been given."
    : "None of the steps listed here gives access on its own. That needs a right code from your authenticator or an unused backup code.";
  const wasYou = kinds.includes("backup_used") ? "keep your unused backup codes offline and make a new set to replace the one you used, unless you already have." : "there is nothing to do.";
  return [
    `If ${hidden ? "everything listed here" : "all of this"} was you, ${wasYou}`,
    "",
    `If any of ${hidden ? "what is listed" : "it"} wasn't you: typing your email address is not enough to get this far. Someone opened a link we emailed you and used it, ${INBOX_ADVICE} ${[...more, check].join(" ")}`,
    "",
    access,
  ];
}

/** Text with each C0 or C1 control character turned into a space. */
function spaced(text: string): string {
  return Array.from(text, (c) => (hasControl(c) ? " " : c)).join("");
}

/** A stored digest line read back, or null when it isn't one this module wrote. */
function lineOf(v: unknown): DigestLine | null {
  const l = v as Partial<Record<keyof AlertFacts, unknown>> | null;
  if (l === null || typeof l !== "object") return null;
  const kind = l.kind;
  if (typeof kind !== "string" || !Object.hasOwn(KINDS, kind)) return null;
  if (typeof l.at !== "number" || !Number.isSafeInteger(l.at) || l.at < 0) return null;
  if (typeof l.client !== "string" || typeof l.host !== "string" || typeof l.scopes !== "string") return null;
  if (l.place !== undefined && l.place !== "grants" && l.place !== "confirm") return null;
  if (l.left !== undefined && (kind !== "backup_used" || typeof l.left !== "number" || !Number.isSafeInteger(l.left) || l.left < 0)) return null;
  if (l.backupReplaced !== undefined && (kind !== "totp_enrolled" || l.backupReplaced !== true)) return null;
  return {
    kind: kind as AlertKind,
    at: l.at,
    client: l.client,
    host: l.host,
    scopes: l.scopes,
    ...(l.place === undefined ? {} : { place: l.place }),
    ...(typeof l.left === "number" ? { left: l.left } : {}),
    ...(l.backupReplaced === true ? { backupReplaced: true } : {}),
  };
}

/**
 * The digest of an ended window (D-331): one entry per line, in order. Null
 * when there is nothing to send, the recipient isn't an address or a part
 * could inject a header; a line that can't be read is counted, not shown.
 * `now` is when it is sent, up to a day or more after what it lists.
 */
export function ownerDigestMail(m: { readonly to: string; readonly from: string; readonly siteName: string; readonly environment: Served; readonly now: number; readonly lines: readonly unknown[] }): SignInMail | null {
  if (m.lines.length === 0 || !address(m.to) || !address(m.from) || hasControl(m.siteName)) return null;
  const more = m.lines.reduce<number>((n, v) => {
    const c = (v as { kind?: unknown; count?: unknown } | null)?.kind === "more" ? (v as { count?: unknown }).count : undefined;
    return typeof c === "number" && Number.isSafeInteger(c) && c > 0 ? n + c : n;
  }, 0);
  const read = m.lines.filter((v) => (v as { kind?: unknown } | null)?.kind !== "more").map(lineOf);
  const entries = read.filter((l) => l !== null);
  const unread = read.length - entries.length;
  const text = [
    `This is a daily summary for ${m.environment}. Everything in it has already happened.`,
    "",
    ...entries.flatMap((l) => [entryOf(l, m.now), ""]),
    ...(more > 0 ? [`${more} more after these were counted but not listed.`, ""] : []),
    ...(unread > 0 ? [`${unread} more could not be read.`, ""] : []),
    ...bracketNote(entries.filter(hasApp)),
    ...digestEnding(entries, more > 0 || unread > 0, m.environment),
    "",
  ].join("\n");
  return Object.freeze({ to: m.to, from: m.from, subject: `Owner sign-ins on ${siteIn(m.siteName, m.environment)}: daily summary`, text });
}
