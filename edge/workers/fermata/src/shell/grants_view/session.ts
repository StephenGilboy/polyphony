// The Grants session in the shell (FER-0005, D-325): read from the cookie by
// its keyed hash (only ids the server issued have a row), and started from a
// Grants link's Open in the browser that asked. Starting one writes
// `grants_session_started`; nothing here logs the id, its hash or the email.
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { GRANTS_PATH, grantsSessionCookie, grantsSessionHashInput, grantsSessionIdOf } from "../../domain/grants_view/grants_view.ts";
import { type D1Database, type GrantsSession, appendAudit, deleteGrantsSession, insertGrantsSession, readGrantsSession } from "../storage/index.ts";
import { type Pages, keyedHash } from "../pages.ts";

/** The keyed hash of this request's session id, or null when it carries none that is well formed. */
export async function sessionHashOf(request: Request, p: Pages): Promise<string | null> {
  const id = grantsSessionIdOf(request.headers.get("cookie"));
  return id === null ? null : keyedHash(p.key, grantsSessionHashInput(id));
}

/** This request's live session, null for none (no cookie, unknown id or ended), or "failed" when storage didn't answer. */
export async function sessionOf(request: Request, p: Pages, db: D1Database, now: number, linkLifetime: number): Promise<GrantsSession | null | "failed"> {
  const hash = await sessionHashOf(request, p);
  if (hash === null) return null;
  const read = await readGrantsSession(db, hash, now, linkLifetime);
  return read.ok ? read.value : "failed";
}

/**
 * Starts a session for `subjectId` with a fresh id: its row, then its Audit
 * entry (a session whose entry can't be written is deleted again), then a
 * 303 to the page with the Strict cookie. null when storage refused.
 */
export async function startSession(p: Pages, db: D1Database, m: { readonly subjectId: string; readonly id: string; readonly now: number; readonly linkLifetime: number }): Promise<Response | null> {
  const hash = await keyedHash(p.key, grantsSessionHashInput(m.id));
  const made = await insertGrantsSession(db, { sessionHash: hash, subjectId: m.subjectId, createdAt: m.now });
  if (!made.ok) return null;
  const entry = makeAuditEntry({ event: "grants_session_started", subjectId: m.subjectId });
  const logged = entry.ok ? await appendAudit(db, entry.value) : null;
  if (logged === null || !logged.ok) {
    await deleteGrantsSession(db, hash);
    return null;
  }
  return new Response(null, { status: 303, headers: { location: GRANTS_PATH, "set-cookie": grantsSessionCookie(m.id, m.linkLifetime), "cache-control": "no-store" } });
}

/** 16 random bytes as 32 lower-case hex characters: the id of a guess, an enrolment, a backup set or a safety log entry. */
export function hexId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
