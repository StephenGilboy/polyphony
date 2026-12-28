// What each deployable component collects about the people who use it, why,
// how long it keeps it and who processes it (OVT-0009, D-39, D-143). Pure
// data. The periods come from Counterpoint's retention table (D-329), the
// one Fermata's scheduled retention run enforces (FER-0010, FU-645); the shell reads
// it (shell/retention.ts) and the page model carries it, so the privacy
// page can't say a period the code doesn't hold. No limit number appears
// anywhere here (D-06): counters are "a short window".

export type RecordKind = "sign_in_link" | "email" | "subject_id" | "last_used" | "audit_log" | "pending_owner_grant" | "grants_session" | "owner_session" | "owner_confirmation" | "owner_held_request" | "retired_refresh_token";
export type CountsFrom = "created" | "last_grant_ended" | "written" | "grant_ended";

/** One row of D-39's table, as Counterpoint writes it. */
export interface RetentionRow {
  readonly record: RecordKind;
  readonly holds: string;
  readonly keep_hours: number;
  readonly counts_from: CountsFrom;
}

/** Workers the deploy never sends to production (D-280): a staging test inbox, not a public service, so not on the page. */
export const NEVER_LISTED = ["mail-capture"] as const;

/** The components the page can list: every Worker under edge/workers/ but NEVER_LISTED (a test keeps this true). */
export const COMPONENTS = ["fermata", "cadence", "overture", "motif-echo", "motif-tonic", "motif-fugue", "motif-antiphon", "motif-repertoire", "backup"] as const;
export type Component = (typeof COMPONENTS)[number];

export interface ComponentFacts {
  /** The heading: what it is, in plain words, then its name. */
  readonly name: string;
  /** What it collects or keeps about you. */
  readonly collects: readonly string[];
  readonly why: string;
  /** Rows of the retention table that apply. */
  readonly retention: readonly RecordKind[];
  /** Other things it keeps, each with how long, in words. */
  readonly kept: readonly string[];
  readonly processors: string;
}

/** How long a sealed copy lasts (OPS-0005, D-396): the nightly run deletes it after the first, and the bucket's own rule by the second at the latest (infra/roots; a test holds them equal). */
export const COPY_DAYS = 30;
export const COPY_DAYS_MOST = 90;
/** How long the safety log keeps an entry (D-398): as long as the oldest copy. */
export const SAFETY_LOG_DAYS = COPY_DAYS_MOST;

/** The longest the Owner stays signed in to the Owner's own pages (D-426): Counterpoint's OWNER_SESSION_SECS, which a test holds equal. */
export const OWNER_SESSION_HOURS = 12;

const CLOUDFLARE = "Cloudflare, which hosts and stores everything this site runs on.";
const NOTHING = "Nothing about you is stored.";

export const FACTS: Readonly<Record<Component, ComponentFacts>> = {
  fermata: {
    name: "Sign-in and connections (Fermata)",
    collects: [
      "the email address you sign in with, and the SubjectId made from it",
      "your Grants: which agent you connected, the Scopes you approved, when each was made and when it ends",
      "when each Grant was last used",
      "Audit log entries: when a Grant was made, refreshed or ended",
      "Sign-in link records",
      "Grants page sessions: a keyed hash of the session's id, your SubjectId, when it started and whether the Owner's second step made it",
      "cookies, each holding only a random value: one ties a sign-in link to the browser that asked for it, one keeps you signed in to the Grants page, one holds the Owner's pending confirmation, and one keeps the Owner signed in to the Owner's own pages",
    ],
    why: "To send you a sign-in link, to know which connections are yours, to let you and the Owner see them, and to keep the service safe from abuse.",
    retention: ["sign_in_link", "email", "subject_id", "last_used", "audit_log", "pending_owner_grant", "grants_session", "owner_session", "owner_confirmation", "owner_held_request", "retired_refresh_token"],
    kept: [
      "Cloudflare Turnstile checks the sign-in form: it sees your network address and signals from your browser to tell people from bots.",
      "Counters used to slow down too many sign-in requests, keyed by a hash of your network, are kept only for a short window; the limit per email address counts your Sign-in link records.",
      `If you use Forget me, your SubjectId and the time are kept for ${SAFETY_LOG_DAYS} days, and up to ${COPY_DAYS_MOST} more inside a sealed copy, so that putting back an older copy of the site removes you again.`,
      "A Grants page session and its cookie last as long as a sign-in link works; signing out deletes the session.",
      `The Owner's session on the Owner's own pages ends after ${OWNER_SESSION_HOURS} hours, after an hour unused, when the browser closes or at sign-out, whichever comes first. Signing out deletes its record, with the record of anything the Owner was about to confirm there, which works for ten minutes.`,
    ],
    processors: `${CLOUDFLARE} Sign-in emails are sent through Cloudflare's email service.`,
  },
  cadence: {
    name: "The MCP server (Cadence)",
    collects: ["which Grant made each call, counted to keep within limits", "when each Grant was last used, which it passes to Fermata"],
    why: "To check every call against its Grant and to keep the service available to everyone.",
    retention: ["last_used"],
    kept: ["Counters used to slow down too many calls, keyed by your Grant, are kept only for a short window.", "What your agent asks is passed to the Motif that answers it and is not kept."],
    processors: CLOUDFLARE,
  },
  // The chat (OVT-0005, released by OVT-0007): questions go to Workers AI and are never stored; the history lives in the page.
  overture: {
    name: "These pages and the chat (Overture)",
    collects: [
      "the questions you type into the chat, with the conversation so far, which your browser sends again with each question",
      "a chat session cookie holding a random session id, when it ends and a signature, and no personal data",
    ],
    why: "To show you these pages, and to answer your chat questions while keeping the chat safe from abuse and within its daily budget.",
    retention: [],
    kept: [
      "Your questions and the chat's answers are not stored: each question is sent to Cloudflare Workers AI to write the answer; when the chat looks something up, what it asks is passed to the part of this site that answers and is not kept; and the conversation lives only in the open page: reloading or leaving it ends the conversation.",
      "Cloudflare Turnstile checks you before a chat starts: it sees your network address and signals from your browser to tell people from bots. A hash of the check's token is kept for five minutes so it can't be used twice.",
      "Counters used to slow down too many chat questions, keyed by a hash of your network or by your chat session, are kept only for a short window. The day's totals per model hold no information about you.",
      "The chat session cookie lasts as long as the site's chat session, at most a day.",
      "The accent colour you pick is kept in your own browser, not on the server.",
    ],
    processors: `${CLOUDFLARE} The chat's answers are written by Cloudflare Workers AI.`,
  },
  "motif-echo": {
    name: "The echo test (Echo)",
    collects: [],
    why: "To answer a test question.",
    retention: [],
    kept: [NOTHING],
    processors: CLOUDFLARE,
  },
  "motif-tonic": {
    name: "The Owner's profile (Tonic)",
    collects: [],
    why: "To answer questions about the Owner from what the Owner has published.",
    retention: [],
    kept: [NOTHING],
    processors: CLOUDFLARE,
  },
  "motif-fugue": {
    name: "The blog (Fugue)",
    collects: [],
    why: "To serve the Owner's posts.",
    retention: [],
    kept: [NOTHING],
    processors: CLOUDFLARE,
  },
  "motif-antiphon": {
    name: "Messages to the Owner (Antiphon)",
    collects: [
      "the Messages you send: what you wrote, and the name, organisation, role and way to reply that you gave",
      "your SubjectId, so you can see the Messages you sent and so too many Messages can be slowed down",
    ],
    why: "To pass your Message to the Owner, who reads every one, and to keep the service from being flooded.",
    retention: [],
    kept: [
      // The periods are antiphon-core's schedule (crates/antiphon-core/data/retention.json); a test holds these words to it.
      "A Message is deleted 180 days after the Owner has dealt with it, or a year after it arrived if not. One the Owner dealt with and then reopened may stay until 180 days after it was last dealt with, if that is later. One judged to be spam is deleted 30 days after it was judged, or sooner if it was already due. The labels, priority and short machine summary made for it go with it.",
      "Each time you send, a record of your SubjectId, the time and a fingerprint of the text is kept for 30 days, or for as long as the Message is kept if that is longer, to list what you sent and to spot repeats.",
      "The Owner can mark a sender as known or blocked. The mark is kept with your SubjectId until the Owner removes it, and a record of the change for a year. What a blocked sender writes is not stored.",
      // Until Fermata sends Forget requests (FU-093), whose PR replaces this and FORGET_ME_MISSES_MESSAGES.
      "Forget me doesn't yet reach anything kept here: not your Messages, the records of what you sent, or a mark. Messages and records go on the dates above. A mark stays until the Owner removes it.",
      "Counters used to slow down too many Messages are deleted within two days.",
      "Deleted rows can still be brought back for up to 30 days, only by restoring the whole database after a fault.",
      "Emails already sent to the Owner about your Message are outside this service.",
    ],
    processors: CLOUDFLARE,
  },
  "motif-repertoire": {
    name: "The Owner's lessons library (Repertoire)",
    collects: [],
    why: "To let you search and read the lessons the Owner has published.",
    retention: [],
    kept: [NOTHING],
    processors: CLOUDFLARE,
  },
  // The nightly copies (OPS-0005, D-396, D-398): what Fermata's declaration copies is what these words name.
  backup: {
    name: "Nightly copies (Backup)",
    collects: ["a sealed copy, made each night, of what this site keeps: your email address and SubjectId and the Audit log are in it. Your Grants, tokens, sign-in links and sessions are not"],
    why: "To put this site back if what it keeps is ever lost.",
    retention: [],
    kept: [`A sealed copy lasts up to ${COPY_DAYS} days, and ${COPY_DAYS_MOST} at the most. It can't be changed in that time, so nothing is taken out of it early.`, "The same sealed copy is kept with a second company, Backblaze, so that losing one account doesn't lose both. It is deleted there within about three days of the first, and inside the same limit.", "A copy is encrypted before it is stored, and only the Owner's recovery keys open it."],
    processors: `${CLOUDFLARE} Backblaze stores the second copy, and has no key that opens it.`,
  },
};

/** Said beside Forget me while Antiphon is live and no Forget request reaches it (FU-093). */
export const FORGET_ME_MISSES_MESSAGES = "It doesn't yet reach anything kept about Messages to the Owner.";

/** Cloudflare's Workers Logs keep request logs for up to 7 days (developers.cloudflare.com/workers/observability/logs/workers-logs/, read 2026-12-12). */
export const REQUEST_LOG_DAYS = 7;
