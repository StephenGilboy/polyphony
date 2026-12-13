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
}

/** The most lines one window's digest keeps; the rest are counted in one more entry. */
export const DIGEST_MAX_LINES = 50;

/** A digest line: what happened, when, and the client, host and Scopes. Not the country or browser. */
export function digestLine(f: AlertFacts): string {
  return JSON.stringify({ kind: f.kind, at: f.at, client: f.client, host: f.host, scopes: f.scopes });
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
