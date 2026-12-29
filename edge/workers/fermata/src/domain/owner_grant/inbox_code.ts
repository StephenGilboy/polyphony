// The Inbox code (FER-0019, D-441). Pure: the code as drawn, what is hashed,
// the form that takes it and the mail that brings it. The mail goes only to
// OWNER_EMAIL and holds no link: an address could be read by a page that
// shares this host. Its text says what to do if the Owner didn't ask, and
// what the code gives away, above the code. Counterpoint decides what a code
// is and what a try does.
import { type OwnerProof, PENDING_LIFETIME_SECS, type RequestBegan, displayInboxCode, normaliseInboxCode, ownerProof } from "@polyphony/counterpoint";
import type { Served } from "../config.ts";
import { GRANTS_PATH, OWNER_STEP_FORM_MAX } from "../grants_view/grants_view.ts";
import { dateInWords } from "../pages/grants.ts";
import { type SignInMail, address, hasControl, siteIn } from "../sign_in/mail.ts";
import { base32 } from "./enrolment.ts";

/** Five random bytes: 40 bits, eight characters. */
export const INBOX_CODE_BYTES = 5;

/** A drawn code in its normal form (to hash) and as the mail shows it, or null when Counterpoint doesn't read the bytes as one. */
export function inboxCodeFrom(bytes: Uint8Array): { readonly normal: string; readonly shown: string } | null {
  const text = base32(bytes);
  const normal = normaliseInboxCode(text);
  const shown = displayInboxCode(text);
  return normal.ok && normal.value !== null && shown.ok && shown.value !== null ? Object.freeze({ normal: normal.value, shown: shown.value }) : null;
}

/** What is hashed: a label of its own and the request's id, so a hash matches in no other table and for no other request. */
export const inboxCodeHashInput = (requestId: string, normal: string): string => `polyphony/owner-inbox/v1\0${requestId}\0${normal}`;

/** A typed code in its normal form, or null when it has another kind of code's shape: that counts no try. */
export function typedInboxCode(typed: string): string | null {
  const r = normaliseInboxCode(typed);
  return r.ok ? r.value : null;
}

/** The form's fields: the purpose it showed and the code. Anything else in it, or a purpose Counterpoint doesn't list, is no request. */
export function inboxFormOf(body: string): { readonly purpose: OwnerProof; readonly code: string } | null {
  if (new TextEncoder().encode(body).length > OWNER_STEP_FORM_MAX) return null;
  const form = new URLSearchParams(body);
  if ([...form.keys()].toSorted().join() !== "code,purpose") return null;
  const purpose = ownerProof(form.get("purpose") ?? "");
  return purpose.ok ? Object.freeze({ purpose: purpose.value, code: form.get("code") ?? "" }) : null;
}

/** The purpose in a Send it again or Cancel form, which holds nothing else. */
export function inboxPurposeOf(body: string): OwnerProof | null {
  if (new TextEncoder().encode(body).length > OWNER_STEP_FORM_MAX) return null;
  const form = new URLSearchParams(body);
  if ([...form.keys()].join() !== "purpose") return null;
  const purpose = ownerProof(form.get("purpose") ?? "");
  return purpose.ok ? purpose.value : null;
}

export interface InboxMailFacts {
  readonly purpose: OwnerProof;
  readonly beganWith: RequestBegan;
  /** The code as shown. */
  readonly code: string;
  /** When the Owner code asked, in unix seconds: another mail for the request has the same time, and no later end. */
  readonly at: number;
  /** Send it again asked for this mail. */
  readonly again: boolean;
  /** Where this mail was asked for from: for another mail, not necessarily where the request was. */
  readonly country: string | null;
  readonly browser: string;
  /** Lockdown is on already, so the mail doesn't say to press it. */
  readonly lockdownOn: boolean;
}

const WHAT: Readonly<Record<OwnerProof, string>> = Object.freeze({ authenticator: "a new authenticator", backup_codes: "new backup codes" });

/** The mail with the code, or null when a part could inject a header or the recipient isn't an address. */
export function inboxCodeMail(m: { readonly to: string; readonly from: string; readonly siteName: string; readonly environment: Served; readonly facts: InboxMailFacts }): SignInMail | null {
  const f = m.facts;
  if (!address(m.to) || !address(m.from) || [m.siteName, f.code, f.browser].some(hasControl)) return null;
  const site = siteIn(m.siteName, m.environment);
  const what = WHAT[f.purpose];
  const text = [
    `Someone asked for ${what} on your connections page on ${site}, with one of your codes${f.again ? ", and then for this email" : ""}.`,
    "",
    ...(f.again
      ? [`  First asked: ${dateInWords(f.at)}`, `  Send it again was pressed from: ${f.browser}, country ${f.country ?? "unknown"}`, "", "The first request may have come from another browser. If you pressed Send it again, that line is you, not whoever asked first."]
      : [`  When: ${dateInWords(f.at)}`, `  From: ${f.browser}, country ${f.country ?? "unknown"}`]),
    "",
    `If you didn't ask for this, don't type this code anywhere. Someone has used one of your codes. ${
      f.lockdownOn
        ? "Lockdown is already on. Next, run the setup script's authenticator reset, as the runbook for a compromised inbox or authenticator says."
        : `Press Lockdown on your connections page (${GRANTS_PATH}), and check your other sign-ins.`
    }`,
    "",
    `This code makes ${what}. Whoever has this code can make their own way in as you, and it keeps working. Type it only on your connections page (${GRANTS_PATH}). No other page asks for it.`,
    ...(f.purpose === "backup_codes" || f.beganWith === "backup" ? ["", "When you finish, your old backup codes stop working and you get new ones."] : []),
    "",
    `  Code: ${f.code}`,
    "",
    `It works until ${dateInWords(f.at + PENDING_LIFETIME_SECS)}, in the browser that asked. Nothing changes until you type it.${f.again ? " The code in an earlier email no longer works." : ""}`,
    "",
  ].join("\n");
  return Object.freeze({ to: m.to, from: m.from, subject: `Your code for ${what} on ${site}`, text });
}
