// The Grants page (FER-0005, D-325): /oauth/grants and its sign-out. With
// a live Grants session, GET lists the session Subject's Grants from the
// OAuth library, the Audit log and Last used, and writes `expired` for a
// record read past its Grant's expiry (D-255). Without one, GET and POST
// are the email form that mails a Grants link (the sign-in form's
// machinery, one budget for both kinds). Sign-out is a same-origin POST
// that deletes the session's row and clears the cookie. Revoke (PR 3b) is
// a same-origin POST that ends one of the session Subject's own active
// Grants: its end entry first (what makes Cadence refuse, D-255), then the
// library's record and tokens.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { GRANTS_LIST_MAX, GRANTS_PATH, type LibraryGrant, REVOKE_FORM_MAX, grantsSessionClear, grantsStatus, grantsView, revokeFormOf } from "../../domain/grants_view/grants_view.ts";
import { renderGrants, renderGrantsCheckInbox, renderGrantsSignIn } from "../../domain/pages/grants.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { sameOrigin } from "../../domain/sign_in/links.ts";
import { type GrantsSession, deleteGrantsSession, grantEnded, grantsHistory, insertGrantsLinkUnderLimit, lastUsedOf } from "../storage/index.ts";
import { writeEnd } from "../oauth/ends.ts";
import { type Pages, formOf, pagesFor } from "../oauth/link.ts";
import { logFermata } from "../oauth/log.ts";
import { unavailableNow } from "../oauth/respond.ts";
import type { SignInContext } from "../oauth/sign_in/index.ts";
import { type EmailSignInDeps, type LinkRequestSpec, defaultDeps, requestLink } from "../oauth/sign_in/email.ts";
import { sessionHashOf, sessionOf } from "./session.ts";

export type GrantsContext = SignInContext & { readonly api: OAuthHelpers };

const GRANTS_SPEC: LinkRequestSpec = {
  purpose: "grants",
  action: GRANTS_PATH,
  renderForm: renderGrantsSignIn,
  renderSent: renderGrantsCheckInbox,
  insert: insertGrantsLinkUnderLimit,
};

const refusedCrossSite = () => new Response("Cross-site requests are refused.\n", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
const seeOther = (location: string, cookie?: string) => new Response(null, { status: 303, headers: { location, "cache-control": "no-store", ...(cookie === undefined ? {} : { "set-cookie": cookie }) } });

/** The Grants page's handlers. Production's deps are the sign-in form's; tests pass a fake siteverify. */
export function grantsPage(deps: EmailSignInDeps = defaultDeps()) {
  return Object.freeze({
    async page(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      if (p === null) return unavailableNow();
      if (request.method === "GET") {
        const session = await sessionOf(request, p, c.db, deps.now(), c.fermata.lifetimes.sign_in_link);
        if (session === "failed") {
          logFermata(c.fermata.log, "grants_session_read_failed");
          return unavailableNow();
        }
        if (session !== null) return list(request, c, p, session, deps.now());
      }
      return requestLink(request, c, deps, GRANTS_SPEC);
    },

    async signOut(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      if (p === null) return unavailableNow();
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
      const url = new URL(request.url);
      if (!sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
        logFermata(c.fermata.log, "grants_cross_site");
        return refusedCrossSite();
      }
      const hash = await sessionHashOf(request, p);
      if (hash !== null) {
        const gone = await deleteGrantsSession(c.db, hash);
        if (!gone.ok) {
          logFermata(c.fermata.log, "grants_sign_out_failed");
          return unavailableNow();
        }
      }
      return seeOther(GRANTS_PATH, grantsSessionClear());
    },

    async revoke(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      if (p === null) return unavailableNow();
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
      const url = new URL(request.url);
      if (!sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
        logFermata(c.fermata.log, "grants_cross_site");
        return refusedCrossSite();
      }
      const session = await sessionOf(request, p, c.db, deps.now(), c.fermata.lifetimes.sign_in_link);
      if (session === "failed") {
        logFermata(c.fermata.log, "grants_session_read_failed");
        return unavailableNow();
      }
      if (session === null) return seeOther(GRANTS_PATH);
      const form = revokeFormOf((await formOf(request, REVOKE_FORM_MAX)) ?? "");
      return seeOther(`${GRANTS_PATH}?${await revokeOwn(c, session.subjectId, form?.grantId ?? null)}`);
    },
  });
}

const NOTHING = "result=nothing";
const FAILED = "result=failed";

/**
 * Ends `grantId` if it is one of `subjectId`'s active Grants: the library
 * must hold it for this Subject and no end entry may exist. Unknown,
 * another Subject's and already-ended ids answer the same, after the same
 * one list call. Answers the page's query.
 */
async function revokeOwn(c: GrantsContext, subjectId: string, grantId: string | null): Promise<string> {
  let records: { items: LibraryGrant[] };
  try {
    records = await c.api.listUserGrants(subjectId, { limit: GRANTS_LIST_MAX });
  } catch {
    logFermata(c.fermata.log, "grants_list_failed");
    return FAILED;
  }
  if (grantId === null || !records.items.some((r) => r.id === grantId && r.userId === subjectId)) return NOTHING;
  const ended = await grantEnded(c.db, grantId);
  if (!ended.ok) {
    logFermata(c.fermata.log, "grants_read_failed");
    return FAILED;
  }
  if (ended.value) return NOTHING;
  // The end entry first: it is what makes the TokenAuthority refuse, whatever the library's KV still holds (D-255).
  if (!(await writeEnd(c.fermata.log, c.db, grantId, "subject_revoked"))) return FAILED;
  try {
    await c.api.revokeGrant(grantId, subjectId);
  } catch {
    // The Grant is ended for Cadence already; its record stays until a retry or its expiry, and shows as revoked.
    logFermata(c.fermata.log, "grants_revoke_library_failed");
  }
  return `revoked=${encodeURIComponent(grantId)}`;
}

/** The session Subject's Grants, and `expired` written for each record in hand past its Grant's expiry. */
async function list(request: Request, c: GrantsContext, p: Pages, session: GrantsSession, now: number): Promise<Response> {
  const subjectId = session.subjectId;
  let records: { items: LibraryGrant[]; cursor?: string | undefined };
  try {
    records = await c.api.listUserGrants(subjectId, { limit: GRANTS_LIST_MAX });
  } catch {
    logFermata(c.fermata.log, "grants_list_failed");
    return unavailableNow();
  }
  const [history, lastUsed] = await Promise.all([grantsHistory(c.db, subjectId), lastUsedOf(c.db, subjectId)]);
  if (!history.ok || !lastUsed.ok) {
    logFermata(c.fermata.log, "grants_read_failed");
    return unavailableNow();
  }
  const view = grantsView({ subjectId, records: records.items, more: records.cursor !== undefined, entries: history.value, lastUsed: lastUsed.value, now });
  // The record in hand proves expiry (D-255); a write that fails leaves the row shown as Expired and is tried again on the next read.
  for (const id of view.expiredProofs) await writeEnd(c.fermata.log, c.db, id, "expired");
  const status = grantsStatus(new URL(request.url).searchParams, view);
  return new Response(renderGrants({ ...p.shell, rows: view.rows, status, more: view.more }), { status: 200, headers: pageHeaders(p.config.hsts) });
}
