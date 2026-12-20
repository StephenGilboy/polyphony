// What each deployable component collects about the people who use it, why,
// how long it keeps it and who processes it (OVT-0009, D-39, D-143). Pure
// data. The periods come from Counterpoint's retention table (D-329), the
// one Fermata's scheduled retention run enforces (FER-0010, FU-645); the shell reads
// it (shell/retention.ts) and the page model carries it, so the privacy
// page can't say a period the code doesn't hold. No limit number appears
// anywhere here (D-06): counters are "a short window".

export type RecordKind = "sign_in_link" | "email" | "subject_id" | "last_used" | "audit_log" | "pending_owner_grant" | "grants_session" | "retired_refresh_token";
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
export const COMPONENTS = ["fermata", "cadence", "overture", "motif-echo", "motif-tonic", "motif-fugue", "motif-antiphon", "motif-repertoire"] as const;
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
      "cookies, each holding only a random value: one ties a sign-in link to the browser that asked for it, one keeps you signed in to the Grants page, and one holds the Owner's pending confirmation",
    ],
    why: "To send you a sign-in link, to know which connections are yours, to let you and the Owner see them, and to keep the service safe from abuse.",
    retention: ["sign_in_link", "email", "subject_id", "last_used", "audit_log", "pending_owner_grant", "grants_session", "retired_refresh_token"],
    kept: [
      "Cloudflare Turnstile checks the sign-in form: it sees your network address and signals from your browser to tell people from bots.",
      "Counters used to slow down too many sign-in requests, keyed by a hash of your network, are kept only for a short window; the limit per email address counts your Sign-in link records.",
      "A Grants page session and its cookie last as long as a sign-in link works; signing out deletes the session.",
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
  overture: {
    name: "These pages (Overture)",
    collects: [],
    why: "To show you these pages.",
    retention: [],
    kept: [NOTHING, "The accent colour you pick is kept in your own browser, not on the server."],
    processors: CLOUDFLARE,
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
      "A Message is kept only as long as its retention schedule allows, then deleted.",
      "Counters used to slow down too many Messages, keyed by your SubjectId, are kept only for a short window.",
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
};

/** Cloudflare's Workers Logs keep request logs for up to 7 days (developers.cloudflare.com/workers/observability/logs/workers-logs/, read 2026-12-12). */
export const REQUEST_LOG_DAYS = 7;
