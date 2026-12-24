// The Sign-in mail (FER-0003 PR 4, D-269). Pure: what the mail needs from
// config, staging's allowlist, the header-injection check and the message
// itself. The shell sends it through the send_email binding, after the
// answer, so nothing here touches the network. A problem names the setting,
// never its value.
import { normaliseEmail } from "@polyphony/counterpoint";
import type { Served } from "../config.ts";
import { lifetimeInWords } from "../pages/pages.ts";

export type MailConfig = {
  /** The From address, allowed by the binding's allowed_sender_addresses. */
  readonly sender: string;
  /** Staging only: the addresses a link may be mailed to (D-46); null elsewhere. */
  readonly allowlist: ReadonlySet<string> | null;
};
export type MailConfigRead = { readonly ok: true; readonly value: MailConfig } | { readonly ok: false; readonly problems: readonly string[] };

/** The message the binding sends (developers.cloudflare.com/email-service/api/send-emails/workers-api/). */
export type SignInMail = { readonly to: string; readonly from: string; readonly subject: string; readonly text: string };

/** The site and which copy of it wrote: a mail from staging must not read as one from production (FU-979). */
export const siteIn = (siteName: string, environment: Served): string => `${siteName} (${environment})`;

const ADDRESS = /^[^\s@]{1,64}@[^\s@]{1,253}$/;

/** Whether text holds a C0 or C1 control character (CR, LF and NUL among them). */
export function hasControl(text: string): boolean {
  for (const c of text) {
    const n = c.codePointAt(0) ?? 0;
    if (n < 0x20 || (n >= 0x7f && n <= 0x9f)) return true;
  }
  return false;
}

export const address = (v: unknown): v is string => typeof v === "string" && v.length <= 254 && ADDRESS.test(v) && !hasControl(v);

/** An allowlist entry in the same normalised form the form's email is compared in (D-197); null when it doesn't normalise. */
function allowlisted(v: unknown): string | null {
  if (!address(v)) return null;
  const n = normaliseEmail(v);
  return n.ok ? n.value : null;
}

/**
 * Reads SIGN_IN_SENDER and, on staging, the allowlist (D-46): staging's
 * capture address (MAIL_CAPTURE_ADDRESS, from staging's state) and the
 * Owner's (OWNER_EMAIL, the secret Fermata already holds). Outside staging
 * there is no allowlist, and a capture address there is a configuration error.
 * Both entries are normalised as the typed email is (D-197), so a mixed-case
 * setting still matches; one that doesn't normalise is a setting problem.
 */
export function readMailConfig(env: Readonly<Record<string, unknown>>, environment: "local" | "staging" | "production"): MailConfigRead {
  const problems: string[] = [];
  const sender = env["SIGN_IN_SENDER"];
  if (!address(sender)) problems.push("SIGN_IN_SENDER");
  let allowlist: ReadonlySet<string> | null = null;
  const capture = env["MAIL_CAPTURE_ADDRESS"];
  const owner = env["OWNER_EMAIL"];
  if (environment === "staging") {
    const c = allowlisted(capture);
    const o = allowlisted(owner);
    if (c === null) problems.push("MAIL_CAPTURE_ADDRESS");
    if (o === null) problems.push("OWNER_EMAIL");
    if (c !== null && o !== null) allowlist = new Set([c, o]);
  } else if (capture !== undefined) {
    // Only staging captures mail; a capture address elsewhere means a staging config reached the wrong place.
    problems.push("MAIL_CAPTURE_ADDRESS");
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, value: Object.freeze({ sender: sender as string, allowlist }) };
}

/** Whether a link may be mailed to this normalised address: anywhere but staging, or on staging's allowlist. */
export const mayMail = (config: MailConfig, email: string): boolean => config.allowlist === null || config.allowlist.has(email);

/**
 * The Sign-in mail: plain text, a fixed subject, the link and how long it
 * lasts. A Grants link's mail (D-325 amends D-269) says it opens the page
 * where the person sees and revokes their connections. Null when any part
 * could inject a header.
 */
export function signInMail(m: {
  readonly to: string;
  readonly from: string;
  readonly siteName: string;
  readonly link: string;
  readonly lifetimeSeconds: number;
  readonly purpose?: "grants";
}): SignInMail | null {
  if ([m.to, m.from, m.siteName, m.link].some(hasControl)) return null;
  const lifetime = lifetimeInWords(m.lifetimeSeconds);
  if (m.purpose === "grants") {
    const grants = [
      `Someone asked to see the connections made with this email address on ${m.siteName}.`,
      "",
      "To see the apps you connected and switch any of them off, open this link in the browser where you asked:",
      "",
      m.link,
      "",
      `The link works once, for ${lifetime}.`,
      "",
      "If you didn't ask, you can ignore this email. Nothing changes unless the link is opened.",
      "",
    ].join("\n");
    return Object.freeze({ to: m.to, from: m.from, subject: `Your link to your connections on ${m.siteName}`, text: grants });
  }
  const text = [
    `Someone asked to sign in to ${m.siteName} with this email address.`,
    "",
    "To see what you would be allowing, and approve or deny it, open this link in the browser where you asked:",
    "",
    m.link,
    "",
    `The link works once, for ${lifetime}.`,
    "",
    "If you didn't ask, you can ignore this email. Nothing happens unless the link is opened and approved.",
    "",
  ].join("\n");
  return Object.freeze({ to: m.to, from: m.from, subject: `Your sign-in link for ${m.siteName}`, text });
}
