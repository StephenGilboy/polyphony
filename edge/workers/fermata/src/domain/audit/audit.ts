// The Audit log's entries (FER-0002, D-26, D-34, D-36, D-245). Pure: the
// closed list of event names, which fields each event needs, what text an
// entry may hold, and how a read is paged. An entry holds a SubjectId,
// never an email. A refusal names the field and never echoes the value.
import { isSubjectId } from "../subject/subject.ts";

/**
 * The event names decided so far: D-26's Grant events, D-34's Owner grant
 * events, D-36's backup code, and the Grants page's session start and
 * Owner revoke and code step (D-325, D-326), a new backup set (FER-0008), and re-enrolment's authenticator and sign-out of the Owner's other sessions (FER-0012, FU-775). Later stories add theirs here (FU-453).
 */
export const AUDIT_EVENTS = Object.freeze([
  "granted",
  "refreshed",
  "revoked",
  "expired",
  "owner_grant_requested",
  "owner_grant_released",
  "owner_grant_denied",
  "owner_grant_expired",
  "owner_totp_failed",
  "owner_backup_code_used",
  "grants_session_started",
  "owner_session_started",
  "owner_confirmed",
  "owner_authenticator_asked",
  "owner_backup_set_asked",
  "owner_inbox_code_failed",
  "owner_inbox_code_used",
  "revoked_by_owner",
  "owner_view_verified",
  "owner_view_denied",
  "owner_backup_set_made",
  "owner_totp_enrolled",
  "owner_sessions_ended",
  "lockdown_on",
  "lockdown_off",
  "forgotten",
] as const);

export type AuditEvent = (typeof AUDIT_EVENTS)[number];

/** What each event needs beside the SubjectId. */
const NEEDS: Readonly<Record<AuditEvent, { readonly grant: boolean; readonly client: boolean }>> = Object.freeze({
  granted: { grant: true, client: true },
  refreshed: { grant: true, client: true },
  revoked: { grant: true, client: true },
  expired: { grant: true, client: true },
  // A Pending owner grant has no Grant yet; releasing one makes it.
  owner_grant_requested: { grant: false, client: true },
  owner_grant_released: { grant: true, client: true },
  owner_grant_denied: { grant: false, client: true },
  owner_grant_expired: { grant: false, client: true },
  owner_totp_failed: { grant: false, client: false },
  owner_backup_code_used: { grant: false, client: false },
  // A Grants session is the Subject's own; it names no Grant or client.
  grants_session_started: { grant: false, client: false },
  // The Owner's session on their own pages, started by the code step (FER-0013, D-426).
  owner_session_started: { grant: false, client: false },
  // A code confirmed one thing on the Owner's own pages (FER-0013, D-426).
  owner_confirmed: { grant: false, client: false },
  // An Owner code asked for a new authenticator or for new backup codes, which wait for a mailed code (FER-0019, D-441); and the fifth wrong mailed code, which ended a request.
  owner_authenticator_asked: { grant: false, client: false },
  owner_backup_set_asked: { grant: false, client: false },
  owner_inbox_code_failed: { grant: false, client: false },
  // The code mailed for a new authenticator or new backup codes was typed, and used its request up (FER-0019, D-441).
  owner_inbox_code_used: { grant: false, client: false },
  revoked_by_owner: { grant: true, client: true },
  // The Owner's code step on the Grants page (D-326): its success, and the code that entered the lockout there or on the confirm page (D-426).
  owner_view_verified: { grant: false, client: false },
  owner_view_denied: { grant: false, client: false },
  // A new backup set replaced the live one (FER-0008 PR 4, D-36).
  owner_backup_set_made: { grant: false, client: false },
  // A new authenticator was confirmed on the Grants page and replaced the old one (FER-0012, D-374).
  owner_totp_enrolled: { grant: false, client: false },
  // That confirm signed out every other Grants session of the Owner's (FU-775).
  owner_sessions_ended: { grant: false, client: false },
  // The Owner turned Lockdown on or off (FER-0009, D-37).
  lockdown_on: { grant: false, client: false },
  lockdown_off: { grant: false, client: false },
  // A Visitor pressed Forget me (FER-0010, D-364): the SubjectId only, so the log shows it happened without the address.
  forgotten: { grant: false, client: false },
});

/** The events that end a Grant: at most one per Grant (D-255, `audit_log_one_end`). */
export const END_EVENTS = Object.freeze(["revoked", "revoked_by_owner", "expired"] as const);
export type EndEvent = (typeof END_EVENTS)[number];

/** The longest value each text field may hold (the migration's CHECKs agree). */
export const MAX_CHARS = Object.freeze({ grant_id: 128, client_id: 128, client_name: 200, scopes: 1024 });

export type AuditField = "event" | "subject_id" | "grant_id" | "client_id" | "client_name" | "scopes" | "before" | "limit";

export type AuditRefusal = { readonly code: "invalid_field" | "missing_field" | "unknown_event"; readonly field: AuditField };

export type Made<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: AuditRefusal };

export type AuditClient = { readonly id: string; readonly name: string };

/** An entry to append: frozen. `null` where its event has no such field. */
export type AuditEntry = {
  readonly event: AuditEvent;
  readonly subjectId: string;
  readonly grantId: string | null;
  readonly client: AuditClient | null;
  /** The Scopes as Counterpoint spells a Scope set: space-separated. */
  readonly scopes: string | null;
};

/** An entry as read back: its id (order) and D1's time. */
export type StoredAuditEntry = AuditEntry & { readonly id: number; readonly at: number };

export type AuditFields = {
  readonly event: string;
  readonly subjectId: string;
  readonly grantId?: string;
  readonly client?: { readonly id: string; readonly name: string };
  readonly scopes?: string;
};

function refuse<T>(code: AuditRefusal["code"], field: AuditField): Made<T> {
  return Object.freeze({ ok: false as const, error: Object.freeze({ code, field }) });
}

// Code points an entry never holds: C0 and C1 controls and DEL; the soft
// hyphen; bidi marks, embeddings, overrides and isolates; zero-width and
// other invisible format characters; Hangul fillers; variation selectors;
// the BOM; interlinear annotation controls. The object replacement character
// (U+FFFC) is not here: visibleName, below, counts it as nothing to see.
const REFUSED_RANGES: readonly (readonly [number, number])[] = Object.freeze([
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x00ad, 0x00ad],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffb],
]);

function refused(cp: number): boolean {
  return REFUSED_RANGES.some(([lo, hi]) => cp >= lo && cp <= hi);
}

/** Text an entry may hold: non-empty, at most max characters, well-formed, nothing hidden. Shared with the Client label rule (FER-0004). */
export function clean(value: string, max: number): boolean {
  if (value.length === 0 || value.length > max || !value.isWellFormed()) return false;
  for (const ch of value) {
    if (refused(ch.codePointAt(0) ?? 0)) return false;
  }
  return true;
}

// A character that leaves a mark on the page: a letter, number, punctuation
// or symbol, except the few that Unicode files there but draws as nothing
// (default-ignorable letters such as the Hangul fillers, the empty Braille
// cell, the null notehead, the two blank hieroglyphs and the object
// replacement character, which only marks where an object was). Spaces, controls,
// format characters, lone combining marks and private-use or unassigned
// code points don't count.
const VISIBLE = /[[\p{L}\p{N}\p{P}\p{S}]--[\p{Default_Ignorable_Code_Point}\u{2800}\u{1D159}\u{13441}\u{13442}\u{FFFC}]]/v;

/** Whether a person can see anything of this name on a page. */
export function visibleName(name: string): boolean {
  return VISIBLE.test(name);
}

/** Whether a name stays on one line wherever it is shown: no line or paragraph separator (U+2028, U+2029). `clean` refuses the other line breaks. */
export function oneLine(name: string): boolean {
  return !/[\p{Zl}\p{Zp}]/u.test(name);
}

function isEvent(e: string): e is AuditEvent {
  return (AUDIT_EVENTS as readonly string[]).includes(e);
}

/** An Audit entry, or the first field that is missing or can't be held. */
export function makeAuditEntry(f: AuditFields): Made<AuditEntry> {
  if (!isEvent(f.event)) return refuse("unknown_event", "event");
  if (!isSubjectId(f.subjectId)) return refuse("invalid_field", "subject_id");
  const needs = NEEDS[f.event];

  if (f.grantId !== undefined && !clean(f.grantId, MAX_CHARS.grant_id)) return refuse("invalid_field", "grant_id");
  if (needs.grant && f.grantId === undefined) return refuse("missing_field", "grant_id");

  if (f.client !== undefined) {
    if (!clean(f.client.id, MAX_CHARS.client_id)) return refuse("invalid_field", "client_id");
    if (!clean(f.client.name, MAX_CHARS.client_name)) return refuse("invalid_field", "client_name");
  } else if (needs.client) return refuse("missing_field", "client_id");

  if (f.scopes !== undefined && !clean(f.scopes, MAX_CHARS.scopes)) return refuse("invalid_field", "scopes");
  if (needs.client && f.scopes === undefined) return refuse("missing_field", "scopes");

  const client = f.client === undefined ? null : Object.freeze({ id: f.client.id, name: f.client.name });
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({ event: f.event, subjectId: f.subjectId, grantId: f.grantId ?? null, client, scopes: f.scopes ?? null }),
  });
}

/** The Grant a `granted` entry makes, for its last-used row; `null` for any other event. */
export function grantRowOf(e: AuditEntry): { readonly grantId: string; readonly subjectId: string } | null {
  if (e.event !== "granted" || e.grantId === null) return null;
  return Object.freeze({ grantId: e.grantId, subjectId: e.subjectId });
}

/** The most entries one read returns, and how many when the caller doesn't say. */
export const AUDIT_PAGE_MAX = 100;
export const AUDIT_PAGE_DEFAULT = 50;

/** A read of the Audit log: newest first, optionally one Subject's and/or one Grant's, below a cursor. */
export type AuditQuery = {
  readonly subjectId: string | null;
  readonly grantId: string | null;
  /** Entries with an id below this one (the previous page's `next`). */
  readonly before: number | null;
  readonly limit: number;
};

export type AuditQueryFields = { readonly subjectId?: string; readonly grantId?: string; readonly before?: number; readonly limit?: number };

function positiveWhole(n: number): boolean {
  return Number.isSafeInteger(n) && n > 0;
}

/** A query, with its page size defaulted and capped here, never by the caller. */
export function makeAuditQuery(q: AuditQueryFields): Made<AuditQuery> {
  if (q.subjectId !== undefined && !isSubjectId(q.subjectId)) return refuse("invalid_field", "subject_id");
  if (q.grantId !== undefined && !clean(q.grantId, MAX_CHARS.grant_id)) return refuse("invalid_field", "grant_id");
  if (q.before !== undefined && !positiveWhole(q.before)) return refuse("invalid_field", "before");
  if (q.limit !== undefined && !positiveWhole(q.limit)) return refuse("invalid_field", "limit");
  const limit = Math.min(q.limit ?? AUDIT_PAGE_DEFAULT, AUDIT_PAGE_MAX);
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({ subjectId: q.subjectId ?? null, grantId: q.grantId ?? null, before: q.before ?? null, limit }),
  });
}

export type AuditPage = { readonly entries: readonly StoredAuditEntry[]; readonly next: number | null };

/** A page from rows read newest first, one more than `limit` asked for: the extra row only says there is more. */
export function auditPage(rows: readonly StoredAuditEntry[], limit: number): AuditPage {
  const entries = Object.freeze(rows.slice(0, limit));
  const last = entries[entries.length - 1];
  return Object.freeze({ entries, next: rows.length > limit && last !== undefined ? last.id : null });
}
