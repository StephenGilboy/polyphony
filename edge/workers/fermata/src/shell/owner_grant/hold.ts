// Holding an Owner Grant (FER-0007, D-34). When the signed-in Owner's
// approval would grant a Private scope, Fermata completes nothing: it holds
// a Pending owner grant with exactly the Scopes shown, binds it to this
// browser with its own Strict cookie (only the keyed hash is stored), writes
// owner_grant_requested and checks the code that came with the approval
// (FER-0026) as release.ts does for one entered later. A live pending blocks a
// new one (logged, nothing written, no alert); a timed-out one is ended
// first, once. A new hold alerts the Owner (PR 4a): at once if it is the
// first in a window, else as a digest line.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { PENDING_LIFETIME_SECS, ownerGrantCookie, ownerGrantHashInput } from "../../domain/owner_grant/pending.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { renderOwnerWaiting } from "../../domain/pages/owner_code.ts";
import { hostOf } from "../oauth/link.ts";
import { keyedHash, pagesFor } from "../pages.ts";
import { type FermataLog, logFermata } from "../oauth/log.ts";
import type { PostedCode, WaitUntil } from "../oauth/sign_in/index.ts";
import type { Fermata } from "../startup.ts";
import { alertOwner } from "./alert.ts";
import { enterCode, waitingScreen } from "./release.ts";
import type { OwnerTotp } from "./totp.ts";
import { unavailableNow } from "../oauth/respond.ts";
import { type D1Database, appendAudit, holdPendingOwnerGrant } from "../storage/index.ts";

export interface HoldRequest {
  readonly request: Request;
  readonly env: Readonly<Record<string, unknown>>;
  readonly db: D1Database;
  readonly f: Fermata;
  readonly api: OAuthHelpers;
  readonly waitUntil: WaitUntil;
  readonly owner: string;
  readonly client: { readonly id: string; readonly label: string };
  readonly redirectUri: unknown;
  readonly scopes: readonly string[];
  readonly now: number;
  /** The Owner's authenticator, as read before the link was spent. */
  readonly totp: OwnerTotp;
  /** The code that came with the approval; without one the hold waits for it. */
  readonly posted?: PostedCode;
  /** The Lockdown mark the authorize read (D-360): kept with the hold, put into the Grant's props at release. */
  readonly lockdownMark: number;
}

function randomValue(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function audit(db: D1Database, log: FermataLog, event: "owner_grant_requested" | "owner_grant_expired", owner: string, client: { id: string; name: string }, scopes: string): Promise<void> {
  const entry = makeAuditEntry({ event, subjectId: owner, client, scopes });
  if (!entry.ok || !(await appendAudit(db, entry.value)).ok) logFermata(log, "owner_grant_audit_failed");
}

export async function holdOwnerGrant(h: HoldRequest): Promise<Response> {
  const p = await pagesFor(h.env);
  if (p === null) return unavailableNow();
  const value = randomValue();
  const cookieHash = await keyedHash(p.key, ownerGrantHashInput(value));
  const redirectHost = hostOf(h.redirectUri);
  const scopes = h.scopes.join(" ");
  const pending = {
    cookieHash,
    ownerSubject: h.owner,
    authQuery: new URL(h.request.url).search.slice(1),
    clientId: h.client.id,
    clientName: h.client.label,
    redirectHost,
    scopes,
    createdAt: h.now,
    lockdownMark: h.lockdownMark,
  };
  const held = await holdPendingOwnerGrant(h.db, pending, PENDING_LIFETIME_SECS);
  if (!held.ok) {
    logFermata(h.f.log, "owner_grant_hold_failed");
    return unavailableNow();
  }
  const e = held.value.expired;
  if (e !== null) await audit(h.db, h.f.log, "owner_grant_expired", h.owner, { id: e.clientId, name: e.clientName }, e.scopes);
  if (!held.value.held) {
    logFermata(h.f.log, "owner_grant_waiting");
    return new Response(renderOwnerWaiting({ ...p.shell, lifetime: PENDING_LIFETIME_SECS }), { status: 409, headers: pageHeaders(p.config.hsts) });
  }
  await audit(h.db, h.f.log, "owner_grant_requested", h.owner, { id: h.client.id, name: h.client.label }, scopes);
  logFermata(h.f.log, "owner_grant_held");
  alertOwner({ env: h.env, f: h.f, db: h.db, waitUntil: h.waitUntil, request: h.posted?.request ?? h.request, siteName: p.shell.siteName, kind: "held", owner: h.owner, now: h.now, pending });
  const answer = h.posted === undefined ? await waitingScreen(p, pending) : await enterCode({ env: h.env, f: h.f, api: h.api, db: h.db, waitUntil: h.waitUntil, request: h.posted.request, p, totp: h.totp, cookieHash, typed: h.posted.code });
  // An answer that ended the request clears the cookie itself. After any other the hold still waits, in this browser.
  if (answer.headers.has("set-cookie")) return answer;
  const headers = new Headers(answer.headers);
  headers.append("set-cookie", ownerGrantCookie(value));
  return new Response(answer.body, { status: answer.status, headers });
}
