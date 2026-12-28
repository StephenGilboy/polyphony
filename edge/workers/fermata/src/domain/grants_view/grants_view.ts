// The Grants page's rules (FER-0005, D-255, D-325). Pure. What each of a
// Subject's Grants shows, from what the shell read: the OAuth library's
// records, the Subject's Audit entries and last-used times. A Grant is a
// record or a `granted` entry; how it ended comes only from an end entry,
// or from a record in hand read past the Grant's expiry (the shell then
// writes `expired`). A Grant with neither is a neutral Ended, never inferred.
// Also the revoke and Open forms, the Grants session's cookie and life, and
// when a status may name a client.
import { END_EVENTS, type EndEvent, type StoredAuditEntry, visibleName } from "../audit/audit.ts";
import { RECORD_GRACE_SECONDS, isGrantId } from "../oauth/grant.ts";

export const GRANTS_PATH = "/oauth/grants";
export const GRANTS_SENT_PATH = "/oauth/grants/sent";
export const GRANTS_REVOKE_PATH = "/oauth/grants/revoke";
export const GRANTS_SIGN_OUT_PATH = "/oauth/grants/sign-out";
export const GRANTS_OWNER_PATH = "/oauth/grants/owner";
/** Where the Owner makes a new backup set (FER-0008 PR 4, D-36). */
export const GRANTS_BACKUP_PATH = "/oauth/grants/backup-codes";
/** The panic button and the clear (FER-0009, D-37): the verified Owner's form. */
export const GRANTS_LOCKDOWN_PATH = "/oauth/grants/lockdown";
/** Where the verified Owner starts a new authenticator, and confirms it (FER-0012, D-374). */
export const GRANTS_AUTHENTICATOR_PATH = "/oauth/grants/authenticator";
export const GRANTS_AUTHENTICATOR_CONFIRM_PATH = "/oauth/grants/authenticator/confirm";
/** Where the code mailed for a new authenticator or new backup codes is typed, sent again and cancelled (FER-0019, D-441). */
export const GRANTS_INBOX_CODE_PATH = "/oauth/grants/inbox-code";
export const GRANTS_INBOX_AGAIN_PATH = "/oauth/grants/inbox-code/again";
export const GRANTS_INBOX_CANCEL_PATH = "/oauth/grants/inbox-code/cancel";
/** Forget me (FER-0010): a Visitor ends every Grant and deletes their address. */
export const GRANTS_FORGET_PATH = "/oauth/grants/forget";
/** The largest Forget me form read: it holds one ticked box. */
export const FORGET_FORM_MAX = 256;
/** Below this many unspent codes the page asks for a new set soon. */
export const BACKUP_NUDGE_BELOW = 3;
export const GRANTS_COOKIE = "__Host-fermata-grants";
/** The library's first page of a Subject's Grants; the page says when there are more (FU-632). */
export const GRANTS_LIST_MAX = 100;
/** The largest revoke form read, in bytes. */
export const REVOKE_FORM_MAX = 1024;
/** The most other Subjects the Owner's all-Grants view lists, each with its own library and storage reads; the page says when there are more. */
export const OWNER_VIEW_SUBJECTS_MAX = 20;
/** The largest Owner step form read, in bytes. */
export const OWNER_STEP_FORM_MAX = 256;

/** A session id: 32 random bytes in unpadded base64url, as a Sign-in link's token. */
const SESSION_ID = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

/** The fields Fermata reads from the library's Grant summary (`listUserGrants`). Times in seconds. */
export type LibraryGrant = {
  readonly id: string;
  readonly clientId: string;
  readonly userId: string;
  readonly scope: readonly string[];
  readonly createdAt: number;
  /** The record's life: the Grant's own expiry plus RECORD_GRACE_SECONDS (codeExchange). */
  readonly expiresAt?: number | undefined;
};

export type GrantState = "active" | EndEvent | "ended";

/** One Grant as the page shows it. */
export type GrantRow = {
  readonly grantId: string;
  readonly client: string;
  readonly scopes: readonly string[];
  /** The Scopes are exactly the agents' (FER-0017). The shell says so: this module and the pages load without Counterpoint. */
  readonly forAgents?: boolean;
  readonly grantedAt: number;
  /** The Grant's own expiry; null when no record is in hand. */
  readonly expiresAt: number | null;
  readonly lastUsedAt: number | null;
  readonly state: GrantState;
  /** When its end entry was written; null for active and Ended. */
  readonly endedAt: number | null;
};

export type GrantsViewInput = {
  readonly subjectId: string;
  readonly records: readonly LibraryGrant[];
  /** The library had more than its first page. */
  readonly more: boolean;
  readonly entries: readonly StoredAuditEntry[];
  readonly lastUsed: ReadonlyMap<string, number | null>;
  readonly now: number;
};

export type GrantsView = {
  readonly rows: readonly GrantRow[];
  readonly more: boolean;
  /** Grants whose record in hand is past the Grant's expiry with no end entry: the shell writes `expired` for each (D-255). */
  readonly expiredProofs: readonly string[];
};

function isEnd(event: string): event is EndEvent {
  return (END_EVENTS as readonly string[]).includes(event);
}

/** The Grant's own expiry from its record's life, or null when the record has none. */
function grantExpiry(r: LibraryGrant): number | null {
  return r.expiresAt === undefined ? null : r.expiresAt - RECORD_GRACE_SECONDS;
}

/** What the page calls a Grant's client: its name, or fixed words when a Grant was made under a name nobody can see. */
export const shownName = (name: string): string => (visibleName(name) ? name : "Unnamed app");

/**
 * The page's rows for one Subject: only that Subject's records and entries,
 * and only Grants with a `granted` entry (a record without one is a code
 * never exchanged, not a Grant). Active first, then newest first.
 */
export function grantsView(i: GrantsViewInput): GrantsView {
  const mine = i.entries.filter((e) => e.subjectId === i.subjectId && e.grantId !== null);
  const granted = new Map(mine.filter((e) => e.event === "granted").map((e) => [e.grantId ?? "", e]));
  const ended = new Map(mine.filter((e) => isEnd(e.event)).map((e) => [e.grantId ?? "", e]));
  const records = new Map(i.records.filter((r) => r.userId === i.subjectId).map((r) => [r.id, r]));

  const proofs: string[] = [];
  const rows = [...granted.values()].map((g): GrantRow => {
    const id = g.grantId ?? "";
    const r = records.get(id);
    const end = ended.get(id);
    const expiresAt = r === undefined ? null : grantExpiry(r);
    const pastExpiry = r !== undefined && expiresAt !== null && i.now >= expiresAt;
    if (end === undefined && pastExpiry) proofs.push(id);
    const state: GrantState = end !== undefined && isEnd(end.event) ? end.event : r === undefined ? "ended" : pastExpiry ? "expired" : "active";
    return Object.freeze({
      grantId: id,
      client: shownName(g.client?.name ?? ""),
      scopes: Object.freeze(r !== undefined ? [...r.scope] : (g.scopes ?? "").split(" ").filter((s) => s !== "")),
      grantedAt: g.at,
      expiresAt,
      lastUsedAt: i.lastUsed.get(id) ?? null,
      state,
      endedAt: end?.at ?? null,
    });
  });
  rows.sort((a, b) => Number(b.state === "active") - Number(a.state === "active") || b.grantedAt - a.grantedAt || (a.grantId < b.grantId ? -1 : 1));
  return Object.freeze({ rows: Object.freeze(rows), more: i.more, expiredProofs: Object.freeze(proofs) });
}

/** The one value of `name` in a form, or null when it is missing or repeated. */
export function only(form: URLSearchParams, name: string): string | null {
  const values = form.getAll(name);
  return values.length === 1 ? (values[0] ?? null) : null;
}

/** A revoke form: at most REVOKE_FORM_MAX bytes, exactly a Grant id and `confirm=yes`, nothing else. */
export function revokeFormOf(body: string): { readonly grantId: string } | null {
  if (new TextEncoder().encode(body).length > REVOKE_FORM_MAX) return null;
  const form = new URLSearchParams(body);
  if ([...form.keys()].some((k) => k !== "grant" && k !== "confirm")) return null;
  const grantId = only(form, "grant");
  if (grantId === null || !isGrantId(grantId) || only(form, "confirm") !== "yes") return null;
  return Object.freeze({ grantId });
}

/** What the Owner typed in the step's form: exactly one `code` field, else "" (which no code matches). */
export function ownerStepCodeOf(body: string): string {
  if (new TextEncoder().encode(body).length > OWNER_STEP_FORM_MAX) return "";
  const form = new URLSearchParams(body);
  if ([...form.keys()].some((k) => k !== "code")) return "";
  return only(form, "code") ?? "";
}

/** A confirm form's code: only its one `code` field is read; anything else in the form, such as an id, is ignored (the row comes from the session). */
export function confirmCodeOf(body: string): string {
  if (new TextEncoder().encode(body).length > OWNER_STEP_FORM_MAX) return "";
  return only(new URLSearchParams(body), "code") ?? "";
}

/** The Lockdown form's fields: the state asked for and the code; anything else, or a state that is neither on nor off, is no request. */
export function lockdownFormOf(body: string): { readonly on: boolean; readonly code: string } | null {
  if (new TextEncoder().encode(body).length > OWNER_STEP_FORM_MAX) return null;
  const form = new URLSearchParams(body);
  if ([...form.keys()].some((k) => k !== "code" && k !== "state")) return null;
  const state = only(form, "state");
  if (state !== "on" && state !== "off") return null;
  return Object.freeze({ on: state === "on", code: only(form, "code") ?? "" });
}

/** One other Subject's Grants in the Owner's all-Grants view (D-326): the Subject's email and rows. */
export type SubjectGrants = { readonly email: string; readonly rows: readonly GrantRow[]; readonly more: boolean };

/** Whether a link's form is a Grants link's Open: exactly one `decision=open`. An authorize link's approve or deny never is. */
export function openDecisionOf(body: string): boolean {
  return only(new URLSearchParams(body), "decision") === "open";
}

/** The session id in the cookie called `name`, or null: exactly one of that name, well formed. */
export function sessionIdIn(cookieHeader: string | null, name: string): string | null {
  if (cookieHeader === null) return null;
  const values = cookieHeader
    .split(/;\s*/)
    .filter((p) => p.startsWith(`${name}=`))
    .map((p) => p.slice(name.length + 1));
  return values.length === 1 && SESSION_ID.test(values[0] ?? "") ? (values[0] ?? null) : null;
}

/** The Grants session id from a Cookie header, or null: exactly one `__Host-fermata-grants`, well formed. */
export function grantsSessionIdOf(cookieHeader: string | null): string | null {
  return sessionIdIn(cookieHeader, GRANTS_COOKIE);
}

/**
 * The Set-Cookie value of a new Grants session (D-325). Strict: the page
 * never needs it on a request from another site. Max-Age is the Sign-in
 * link's lifetime; the server's own check (grantsSessionLive) is what ends it.
 */
export function grantsSessionCookie(id: string, linkLifetime: number): string {
  return `${GRANTS_COOKIE}=${id}; Max-Age=${Math.max(1, Math.floor(linkLifetime))}; Secure; HttpOnly; SameSite=Strict; Path=/`;
}

/** The Set-Cookie value that ends the session in the browser (sign-out). */
export function grantsSessionClear(): string {
  return `${GRANTS_COOKIE}=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/`;
}

/** Whether a session that started at `createdAt` is live at `now`: absolute, never renewed or extended. */
export function grantsSessionLive(createdAt: number, now: number, linkLifetime: number): boolean {
  return now >= createdAt && now < createdAt + linkLifetime;
}

/** What is keyed-hashed to store a session: domain-separated from link and browser tokens. */
export function grantsSessionHashInput(id: string): string {
  return `grants-session:${id}`;
}

/** A status after a revoke; `email` is set when the verified Owner revoked another Subject's Grant (FER-0005 PR 4b). */
export type GrantsStatus =
  | { readonly kind: "revoked"; readonly client: string; readonly email?: string }
  | { readonly kind: "nothing" }
  | { readonly kind: "failed" }
  | { readonly kind: "lockdown"; readonly state: "on" | "off" | "unchanged" }
  | { readonly kind: "forget"; readonly state: "unconfirmed" | "owner" }
  | { readonly kind: "inbox"; readonly state: "cancelled" };

/**
 * Whether a Forget me form is confirmed: exactly one `confirm=yes` and no
 * other field. The form names no address or SubjectId: Forget me acts only
 * on the session's own Subject.
 */
export function forgetConfirmedOf(body: string): boolean {
  if (new TextEncoder().encode(body).length > FORGET_FORM_MAX) return false;
  const form = new URLSearchParams(body);
  return [...form.keys()].every((k) => k === "confirm") && only(form, "confirm") === "yes";
}

/**
 * The Forget me status the page shows (FER-0010): `forget=unconfirmed`
 * always, `forget=owner` only on the Owner's own page, so a made-up link
 * can't tell a Visitor something about the Owner. Anything else is none.
 */
export function forgetStatus(query: URLSearchParams, owner: boolean): GrantsStatus | null {
  const keys = [...query.keys()];
  if (keys.length !== 1 || keys[0] !== "forget") return null;
  const v = only(query, "forget");
  if (v === "unconfirmed" || (v === "owner" && owner)) return Object.freeze({ kind: "forget" as const, state: v });
  return null;
}

/**
 * The Lockdown status a verified Owner's page shows (FER-0009): `lockdown=on`
 * or `off` only when Lockdown is in that state now, `unchanged` always; any
 * other query is no Lockdown status.
 */
export function lockdownStatus(query: URLSearchParams, on: boolean): GrantsStatus | null {
  const keys = [...query.keys()];
  if (keys.length !== 1 || keys[0] !== "lockdown") return null;
  const v = only(query, "lockdown");
  if (v === "unchanged" || (v === "on" && on) || (v === "off" && !on)) return Object.freeze({ kind: "lockdown" as const, state: v });
  return null;
}

/** `inbox=cancelled` (FER-0019), only when nothing of this session's waits for a mailed code now. */
export function inboxStatus(query: URLSearchParams, waiting: boolean): GrantsStatus | null {
  const keys = [...query.keys()];
  if (waiting || keys.length !== 1 || only(query, "inbox") !== "cancelled") return null;
  return Object.freeze({ kind: "inbox" as const, state: "cancelled" as const });
}

const ended = (r: GrantRow, id: string | null) => r.grantId === id && (r.state === "revoked" || r.state === "revoked_by_owner");

/**
 * The status the page shows, from its query. `revoked=<id>` names a client
 * only for a revoked Grant the page itself lists: this Subject's own, or,
 * in the verified Owner's view, `others`' with their email. So a made-up
 * link can't make the page say something false. Anything else shows no
 * status.
 */
export function grantsStatus(query: URLSearchParams, view: GrantsView, others: readonly SubjectGrants[] = []): GrantsStatus | null {
  const keys = [...query.keys()];
  if (keys.length !== 1) return null;
  if (keys[0] === "revoked") {
    const id = only(query, "revoked");
    const row = view.rows.find((r) => ended(r, id));
    if (row !== undefined) return Object.freeze({ kind: "revoked" as const, client: row.client });
    for (const s of others) {
      const theirs = s.rows.find((r) => ended(r, id));
      if (theirs !== undefined) return Object.freeze({ kind: "revoked" as const, client: theirs.client, email: s.email });
    }
    return null;
  }
  const result = only(query, "result");
  if (result === "nothing") return Object.freeze({ kind: "nothing" as const });
  if (result === "failed") return Object.freeze({ kind: "failed" as const });
  return null;
}
