// The Owner alert (FER-0007, D-34, D-331). Pure: the facts an alert and a
// digest line carry, the message, and the coarse browser and country. It
// goes only to OWNER_EMAIL, through the Sign-in binding; the shell sends
// it. The client's name is its own words, so it is labelled as such and
// kept out of the Subject. No code, secret or SubjectId is ever an input.
import { isoUtc } from "../pages/grants.ts";
import { type SignInMail, address, hasControl } from "../sign_in/mail.ts";

/** held: a Pending owner grant waits; denied: the code that entered the lockout; locked: a code during it. */
export type AlertKind = "held" | "denied" | "locked";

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
}

export type AlertPlace = "hold" | "grants";

/** The most lines one window's digest keeps; the rest are counted in one more entry. */
export const DIGEST_MAX_LINES = 50;

/** A digest line: what happened, when, and the client, host and Scopes. Not the country or browser. */
export function digestLine(f: AlertFacts): string {
  return JSON.stringify({ kind: f.kind, at: f.at, client: f.client, host: f.host, scopes: f.scopes, ...(f.place === "grants" ? { place: "grants" } : {}) });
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

const SUBJECTS: Record<Exclude<AlertKind, "locked">, (site: string) => string> = {
  held: (site) => `An Owner sign-in on ${site} is waiting for your code`,
  denied: (site) => `An Owner sign-in on ${site} was denied after wrong codes`,
};

const OPENINGS: Record<Exclude<AlertKind, "locked">, (site: string) => string> = {
  held: (site) => `An app asked for the Owner's access on ${site} and is waiting for a code from your authenticator.`,
  denied: (site) => `Too many wrong codes were entered for an Owner sign-in on ${site}, so it was denied and every Owner release is locked for the next hour.`,
};

const CLOSINGS: Record<Exclude<AlertKind, "locked">, string> = {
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

const GRANTS_CLOSING = "If this wasn't you, someone can read your email and is guessing codes. Nothing was shown and existing connections are unchanged. Another lockout within the hour goes in the digest, not a new email.";

const GRANTS_KINDS: Record<AlertKind, string> = { held: "A code was entered on your connections page", denied: "Wrong codes on your connections page entered the lockout", locked: "A code was posted on your connections page during the lockout" };

const KINDS: Record<AlertKind, string> = { held: "An Owner sign-in waited for a code", denied: "Wrong codes entered the lockout", locked: "A code was posted during the lockout" };

/** Text with each C0 or C1 control character turned into a space. */
function spaced(text: string): string {
  return Array.from(text, (c) => (hasControl(c) ? " " : c)).join("");
}

/** A stored digest line read back, or null when it isn't one this module wrote. */
function lineOf(v: unknown): Omit<AlertFacts, "country" | "browser"> | null {
  const l = v as Partial<Record<keyof AlertFacts, unknown>> | null;
  if (l === null || typeof l !== "object") return null;
  const kind = l.kind;
  if (kind !== "held" && kind !== "denied" && kind !== "locked") return null;
  if (typeof l.at !== "number" || !Number.isSafeInteger(l.at) || l.at < 0) return null;
  if (typeof l.client !== "string" || typeof l.host !== "string" || typeof l.scopes !== "string") return null;
  if (l.place !== undefined && l.place !== "grants") return null;
  return { kind, at: l.at, client: l.client, host: l.host, scopes: l.scopes, ...(l.place === "grants" ? { place: "grants" as const } : {}) };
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
        ? [`${GRANTS_KINDS[l.kind]}, ${isoUtc(l.at)}`]
        : [[`${KINDS[l.kind]}, ${isoUtc(l.at)}`, `  The app calls itself "${spaced(l.client)}" (its own words, not checked).`, `  It returns to: ${spaced(l.host)}`, `  It asked for: ${spaced(l.scopes)}`].join("\n")],
  );
  const unread = read.length - entries.length;
  const text = [
    `Your Owner alert digest for ${m.siteName}: what happened after the alert you were sent, in the day that followed it.`,
    "",
    ...entries.flatMap((e) => [e, ""]),
    ...(more > 0 ? [`${more} more after these were counted but not listed.`, ""] : []),
    ...(unread > 0 ? [`${unread} more could not be read.`, ""] : []),
    "If none of this was you, someone can read your email. Nothing was granted without a code from your authenticator.",
    "",
  ].join("\n");
  return Object.freeze({ to: m.to, from: m.from, subject: `Your Owner alert digest for ${m.siteName}`, text });
}
