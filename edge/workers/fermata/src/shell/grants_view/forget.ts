// Forget me (FER-0010, D-364, D-39): a Visitor's same-origin POST from a
// live Grants session with its box ticked. Counterpoint decides first
// whether the Subject may be erased (the Owner never is this way). Then,
// in the request: every Grant the library lists gets its `revoked` end
// entry (what makes the TokenAuthority refuse, D-255); the safety log gets
// its entry (OPS-0005: a restored copy must not bring them back); the Subject's rows
// go in one batch behind a `forgotten` Audit entry; and last, best effort,
// the library's records. A failure before the batch deletes nothing and
// answers 503, and pressing again carries on. Logs outcomes only.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { forgetAllowed } from "@polyphony/counterpoint";
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { FORGET_FORM_MAX, GRANTS_LIST_MAX, GRANTS_PATH, type LibraryGrant, forgetConfirmedOf, grantsSessionClear } from "../../domain/grants_view/grants_view.ts";
import { renderForgotten } from "../../domain/pages/grants.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { sameOrigin } from "../../domain/sign_in/links.ts";
import { REVOKE_ALL_PAGES_MAX } from "../lockdown/revoke_all.ts";
import { writeEnd } from "../oauth/ends.ts";
import { formOf } from "../oauth/link.ts";
import { type FermataLog, logFermata } from "../oauth/log.ts";
import { unavailableNow } from "../oauth/respond.ts";
import { record } from "../safety_log/index.ts";
import { pagesFor } from "../pages.ts";
import { type D1Database, auditStatement, forgetSubject } from "../storage/index.ts";
import type { GrantsContext } from "./page.ts";
import { hexId, sessionOf } from "./session.ts";

const seeOther = (location: string) => new Response(null, { status: 303, headers: { location, "cache-control": "no-store" } });

/** Every Grant id the library holds for `subjectId`, following its cursor; null when a page failed or there were more pages than the cap. */
async function libraryGrants(api: OAuthHelpers, subjectId: string): Promise<readonly string[] | null> {
  const ids: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < REVOKE_ALL_PAGES_MAX; page++) {
    let records: { items: LibraryGrant[]; cursor?: string };
    try {
      records = await api.listUserGrants(subjectId, cursor === undefined ? { limit: GRANTS_LIST_MAX } : { limit: GRANTS_LIST_MAX, cursor });
    } catch {
      return null;
    }
    for (const g of records.items) if (g.userId === subjectId) ids.push(g.id);
    if (records.cursor === undefined || records.cursor === "") return ids;
    cursor = records.cursor;
  }
  return null;
}

/** Writes each Grant's end entry unless it has one; false at the first that can't be written. */
async function endEach(log: FermataLog, db: D1Database, grantIds: readonly string[]): Promise<boolean> {
  for (const id of grantIds) if (!(await writeEnd(log, db, id, "subject_revoked"))) return false;
  return true;
}

/** Removes each Grant's library record; logs one line if any removal failed. The end entries already refuse every token. */
async function dropEach(log: FermataLog, api: OAuthHelpers, subjectId: string, grantIds: readonly string[]): Promise<void> {
  let failed = false;
  for (const id of grantIds) {
    try {
      await api.revokeGrant(id, subjectId);
    } catch {
      failed = true;
    }
  }
  if (failed) logFermata(log, "forget_revoke_failed");
}

/** POST /oauth/grants/forget. */
export async function forgetMe(request: Request, c: GrantsContext, now: number): Promise<Response> {
  const p = await pagesFor(c.env);
  if (p === null) return unavailableNow();
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
  const url = new URL(request.url);
  if (!sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
    logFermata(c.fermata.log, "grants_cross_site");
    return new Response("Cross-site requests are refused.\n", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  const session = await sessionOf(request, p, c.db, now, c.fermata.lifetimes.sign_in_link);
  if (session === "failed") {
    logFermata(c.fermata.log, "grants_session_read_failed");
    return unavailableNow();
  }
  if (session === null) return seeOther(GRANTS_PATH);
  if (!forgetConfirmedOf((await formOf(request, FORGET_FORM_MAX)) ?? "")) return seeOther(`${GRANTS_PATH}?forget=unconfirmed`);
  const subjectId = session.subjectId;
  // Always the configured Owner from startup: an absent one would make everyone a Visitor.
  const allowed = forgetAllowed(subjectId, c.fermata.ownerSubjectId);
  if (!allowed.ok) {
    logFermata(c.fermata.log, "forget_failed");
    return unavailableNow();
  }
  if (allowed.value === "OwnerRefused") return seeOther(`${GRANTS_PATH}?forget=owner`);

  const grants = await libraryGrants(c.api, subjectId);
  const entry = makeAuditEntry({ event: "forgotten", subjectId });
  const forgotten = entry.ok ? auditStatement(c.db, entry.value) : null;
  if (grants === null || forgotten === null || !(await endEach(c.fermata.log, c.db, grants)) || !(await record(c.env, c.fermata.log, [{ kind: "forgotten", at: now, id: hexId(), subject: subjectId }])) || !(await forgetSubject(c.db, subjectId, forgotten)).ok) {
    logFermata(c.fermata.log, "forget_failed");
    return unavailableNow();
  }
  await dropEach(c.fermata.log, c.api, subjectId, grants);
  logFermata(c.fermata.log, "grants_forgotten");
  return new Response(renderForgotten(p.shell), { status: 200, headers: { ...pageHeaders(p.config.hsts), "set-cookie": grantsSessionClear() } });
}
