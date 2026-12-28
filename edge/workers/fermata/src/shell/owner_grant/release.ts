// Releasing a Pending owner grant (FER-0007, D-34) with a code from the
// Owner's authenticator: the one that came with the approval, right after
// the hold (hold.ts, FER-0026), or a later one at POST /oauth/owner-grant,
// from the browser holding the pending's own cookie. Both go through
// enterCode, the one path that checks a code. The cheap checks come first
// (same origin, the cookie, a live and unexpired pending, the configured Owner, Scopes
// Counterpoint still grants, a form that names the request that waits), so a
// request that fails them spends none of the Owner's hourly budget. Then checkOwnerCode decides, and a release is
// one batch that ends the pending and consumes the step (only one racing
// request wins). The winner completes the authorization with exactly the
// stored Scopes; existing Grants are never touched. The code and the secret
// are never logged, stored or answered (the refused page keeps what the
// Owner typed in his own field, D-123). The code that enters the lockout
// alerts the Owner at once; a code during it joins the digest (PR 4a).
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { lockdownAllows } from "@polyphony/counterpoint";
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { clientIdentity } from "../../domain/oauth/client_identity.ts";
import { screenKind } from "../../domain/oauth/connects.ts";
import { clientLabel, grantProps, releasableScopes } from "../../domain/oauth/index.ts";
import { pendingTimedOut } from "../../domain/owner_grant/code.ts";
import { PENDING_LIFETIME_SECS, ownerGrantCookieClear, ownerGrantCookieOf, ownerGrantHashInput, ownerGrantMarkInput } from "../../domain/owner_grant/pending.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { type ConnectProblem, renderConnect } from "../../domain/pages/connect.ts";
import { OWNER_CODE_ACTION, type OwnerEndedReason, renderOwnerEnded } from "../../domain/pages/owner_code.ts";
import { type WaitingScreen, fitsWaiting, sameOrigin, waitingScreenOf } from "../../domain/sign_in/links.ts";
import { nowSeconds } from "../oauth/clock.ts";
import { formOf } from "../oauth/link.ts";
import { type Pages, keyedHash, pagesFor } from "../pages.ts";
import { type FermataLog, logFermata } from "../oauth/log.ts";
import { back, redirectTo, unavailableNow } from "../oauth/respond.ts";
import type { WaitUntil } from "../oauth/sign_in/index.ts";
import type { Fermata } from "../startup.ts";
import { type D1Database, type StoredPendingOwnerGrant, appendAudit, endPendingOwnerGrant, lockdownRead, readPendingOwnerGrant, releasePendingOwnerGrant } from "../storage/index.ts";
import { record, spendFacts } from "../safety_log/index.ts";
import { alertOwner } from "./alert.ts";
import { ownerBackupKeyFrom } from "./backup.ts";
import { checkOwnerCode } from "./check.ts";
import { type OwnerTotp, ownerTotpFor } from "./totp.ts";

const MAX_FORM_BYTES = 1024;

const ENDED_STATUS: Record<OwnerEndedReason, number> = { denied: 403, expired: 410, gone: 410 };

function ended(p: Pages, reason: OwnerEndedReason): Response {
  const headers = new Headers(pageHeaders(p.config.hsts));
  headers.append("set-cookie", ownerGrantCookieClear());
  return new Response(renderOwnerEnded({ ...p.shell, reason }), { status: ENDED_STATUS[reason], headers });
}

type Waiting = Pick<StoredPendingOwnerGrant, "authQuery" | "clientId" | "clientName" | "cookieHash" | "redirectHost" | "scopes">;

/** What the screen of a waiting request speaks of, and the mark that names the request. */
async function screenOf(p: Pages, pending: Waiting) {
  const scopes = pending.scopes.split(" ");
  return { scopes, screen: screenKind(scopes, new URLSearchParams(pending.authQuery).get("redirect_uri")), request: await keyedHash(p.key, ownerGrantMarkInput(pending.cookieHash)) };
}

const WAITING_STATUS: Partial<Record<ConnectProblem, number>> = { changed: 409, locked: 429 };

/** The screen for a request that waits: the one that was approved, posting to this route from now on. */
export async function waitingScreen(p: Pages, pending: Waiting, wrong?: { readonly problem: ConnectProblem; readonly typed?: string }): Promise<Response> {
  const { scopes, screen, request } = await screenOf(p, pending);
  const body = renderConnect({
    ...p.shell,
    clientLabel: pending.clientName,
    redirectHost: pending.redirectHost,
    identity: clientIdentity(pending.clientId, pending.redirectHost),
    kind: screen,
    scopes,
    request,
    action: OWNER_CODE_ACTION,
    waits: PENDING_LIFETIME_SECS,
    ...wrong,
  });
  return new Response(body, { status: wrong === undefined ? 200 : (WAITING_STATUS[wrong.problem] ?? 400), headers: pageHeaders(p.config.hsts) });
}

async function audit(
  db: D1Database,
  log: FermataLog,
  event: "owner_grant_released" | "owner_grant_denied" | "owner_grant_expired" | "owner_totp_failed" | "owner_backup_code_used",
  pending: StoredPendingOwnerGrant,
  grantId?: string,
): Promise<void> {
  const client = event === "owner_totp_failed" || event === "owner_backup_code_used" ? undefined : { id: pending.clientId, name: pending.clientName };
  const entry = makeAuditEntry({
    event,
    subjectId: pending.ownerSubject,
    ...(client === undefined ? {} : { client, scopes: pending.scopes }),
    ...(grantId === undefined ? {} : { grantId }),
  });
  if (!entry.ok || !(await appendAudit(db, entry.value)).ok) logFermata(log, "owner_grant_audit_failed");
}

/** Ends the pending (denied or expired) once, writing its Audit entry only from the call that ended it. */
async function end(db: D1Database, log: FermataLog, pending: StoredPendingOwnerGrant, reason: "denied" | "expired", now: number): Promise<boolean> {
  const done = await endPendingOwnerGrant(db, pending.cookieHash, reason, now);
  if (!done.ok) {
    logFermata(log, "owner_grant_end_failed");
    return false;
  }
  if (done.value) await audit(db, log, reason === "denied" ? "owner_grant_denied" : "owner_grant_expired", pending);
  return true;
}

function guessId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function ownerGrant(request: Request, env: Readonly<Record<string, unknown>>, f: Fermata, api: OAuthHelpers, db: D1Database, waitUntil: WaitUntil): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
  const p = await pagesFor(env);
  if (p === null) return unavailableNow();
  const url = new URL(request.url);
  if (!sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
    logFermata(f.log, "owner_grant_cross_site");
    return new Response("Cross-site requests are refused.\n", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  const value = ownerGrantCookieOf(request.headers.get("cookie"));
  if (value === null) return ended(p, "gone");
  const totp = await ownerTotpFor(env, db, f.ownerSubjectId);
  // Not known for now: the request and its cookie are kept for another try (FER-0017).
  if (totp.kind === "Unavailable") {
    logFermata(f.log, "owner_totp_unavailable");
    return unavailableNow();
  }
  const cookieHash = await keyedHash(p.key, ownerGrantHashInput(value));
  const form = new URLSearchParams((await formOf(request, MAX_FORM_BYTES)) ?? "");
  const cancelled = form.getAll("decision").includes("deny");
  const code = form.getAll("code");
  return enterCode({ env, f, api, db, waitUntil, request, p, totp, cookieHash, typed: cancelled ? null : code.length === 1 ? (code[0] ?? "") : "", typedOn: waitingScreenOf(form) });
}

export interface Entry {
  readonly env: Readonly<Record<string, unknown>>;
  readonly f: Fermata;
  readonly api: OAuthHelpers;
  readonly db: D1Database;
  readonly waitUntil: WaitUntil;
  /** The browser's own POST: its origin, and the browser and country an alert names. */
  readonly request: Request;
  readonly p: Pages;
  readonly totp: OwnerTotp;
  /** Which Pending owner grant: the keyed hash of its cookie. */
  readonly cookieHash: string;
  /** The code as typed, or null for Cancel. */
  readonly typed: string | null;
  /** The screen a later code was typed on, as its form names it. Absent for the code that came with the approval, which link.ts has compared. */
  readonly typedOn?: WaitingScreen;
}

/** One code, or Cancel, for one Pending owner grant. An answer that ended the request clears its cookie; any other leaves it waiting. */
export async function enterCode({ env, f, api, db, waitUntil, request, p, totp, cookieHash, typed, typedOn }: Entry): Promise<Response> {
  if (totp.kind !== "Ready") return ended(p, "gone");
  const { origin } = new URL(request.url);
  const read = await readPendingOwnerGrant(db, cookieHash);
  if (!read.ok) {
    logFermata(f.log, "owner_grant_read_failed");
    return unavailableNow();
  }
  const pending = read.value;
  if (pending === null || pending.endReason !== null) {
    logFermata(f.log, "owner_grant_ended");
    return ended(p, pending?.endReason === "denied" || pending?.endReason === "expired" ? pending.endReason : "gone");
  }
  const now = nowSeconds();
  const timedOut = pendingTimedOut(pending.createdAt, now);
  if (timedOut === null) return unavailableNow();
  if (timedOut) {
    if (!(await end(db, f.log, pending, "expired", now))) return unavailableNow();
    return ended(p, "expired");
  }
  // Cancel: the request ends like one that ran out, because no code was wrong, and the app is told no.
  if (typed === null) {
    if (!(await end(db, f.log, pending, "expired", now))) return unavailableNow();
    return refused(api, p, origin, pending);
  }
  const scopes = releasableScopes(pending.ownerSubject, pending.scopes, f.ownerSubjectId, f.liveMotifs);
  if (scopes === null) {
    logFermata(f.log, "owner_grant_not_held");
    return ended(p, "gone");
  }

  // Lockdown on, or unreadable (D-360): 503 before the code is checked, so no code is spent, the hold stays live and nothing is issued.
  const lockdown = await lockdownRead(db);
  const verdict = lockdown.ok ? lockdownAllows(lockdown.value, "OwnerHoldRelease") : null;
  if (verdict === null || !verdict.ok || verdict.value !== "Allow") {
    logFermata(f.log, "owner_grant_locked");
    return unavailableNow();
  }

  // Another tab's screen, or one from before a release: the request that waits is shown, for a new answer.
  if (typedOn !== undefined && !fitsWaiting(typedOn, await screenOf(p, pending))) {
    logFermata(f.log, "owner_grant_other_screen");
    return waitingScreen(p, pending, { problem: "changed" });
  }

  const id = guessId();
  const outcome = await checkOwnerCode(db, { use: "release_grant", key: totp.key, backupKey: await ownerBackupKeyFrom(env), owner: pending.ownerSubject, code: typed, now, guessId: id });
  if (outcome.kind === "failed") return unavailableNow();
  const alert = (kind: "denied" | "locked" | "backup_used" | "backup_spent_reuse") => alertOwner({ env, f, db, waitUntil, request, siteName: p.shell.siteName, kind, owner: pending.ownerSubject, now, pending });
  // A spent backup code entered again is mailed at once (FER-0008, D-36), beside any lockout entry.
  if ((outcome.kind === "Refuse" || outcome.kind === "Deny") && outcome.spentReuse) alert("backup_spent_reuse");
  if (outcome.kind === "Refuse") return waitingScreen(p, pending, { problem: "refused", typed });
  if (outcome.kind === "Locked") {
    alert("locked");
    return waitingScreen(p, pending, { problem: "locked", typed });
  }
  if (outcome.kind === "Deny") {
    if (!(await end(db, f.log, pending, "denied", now))) return unavailableNow();
    logFermata(f.log, "owner_grant_denied");
    alert("denied");
    return ended(p, "denied");
  }

  if (!(await record(env, f.log, spendFacts(outcome.spend, id)))) return unavailableNow();
  const released = await releasePendingOwnerGrant(db, { cookieHash, owner: pending.ownerSubject, spend: outcome.spend, guessId: id, now, lifetime: PENDING_LIFETIME_SECS });
  if (!released.ok) {
    logFermata(f.log, "owner_grant_release_failed");
    return unavailableNow();
  }
  if (!released.value) {
    // A race lost, or a step already used: this guess stays counted, and the Audit log says so.
    await audit(db, f.log, "owner_totp_failed", pending);
    return ended(p, "gone");
  }
  if ("backup" in outcome.spend) {
    await audit(db, f.log, "owner_backup_code_used", pending);
    alert("backup_used");
  }
  return complete(f, api, db, p, origin, pending, scopes);
}

const clearing = (r: Response): Response => {
  const headers = new Headers(r.headers);
  headers.append("set-cookie", ownerGrantCookieClear());
  return new Response(null, { status: r.status, headers });
};

const resumed = (origin: string, pending: StoredPendingOwnerGrant) => new Request(`${origin}/oauth/authorize?${pending.authQuery}`, { method: "GET" });

/** Tells the app no (Cancel). A request that no longer parses has nowhere to go back to. */
async function refused(api: OAuthHelpers, p: Pages, origin: string, pending: StoredPendingOwnerGrant): Promise<Response> {
  try {
    return clearing(back(await api.parseAuthRequest(resumed(origin, pending)), "access_denied"));
  } catch {
    return ended(p, "gone");
  }
}

/** The winner completes the authorization from the stored request, with exactly the stored Scopes. */
async function complete(f: Fermata, api: OAuthHelpers, db: D1Database, p: Pages, origin: string, pending: StoredPendingOwnerGrant, scopes: readonly string[]): Promise<Response> {
  try {
    const ar = await api.parseAuthRequest(resumed(origin, pending));
    const client = await api.lookupClient(ar.clientId);
    const label = clientLabel(client?.clientName);
    if (client === null || !label.ok || ar.clientId !== pending.clientId) throw new Error("client changed");
    // The hold's own mark, never a new read: a hold made before a press never makes a Grant after it (D-360).
    const props = grantProps({ subjectId: pending.ownerSubject, kind: "Owner" }, scopes, { id: ar.clientId, label: label.value }, pending.lockdownMark);
    const { redirectTo: location } = await api.completeAuthorization({
      request: { ...ar, scope: [...scopes] },
      userId: pending.ownerSubject,
      metadata: { label: label.value },
      scope: [...scopes],
      props,
      revokeExistingGrants: false,
    });
    const grantId = new URL(location).searchParams.get("code")?.split(":")[1];
    await audit(db, f.log, "owner_grant_released", pending, grantId);
    logFermata(f.log, "owner_grant_released");
    return clearing(redirectTo(location));
  } catch {
    logFermata(f.log, "owner_grant_complete_failed");
    return ended(p, "gone");
  }
}
