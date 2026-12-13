// Holding an Owner Grant (FER-0007, D-34). When the signed-in Owner's
// approval would grant a Private scope, Fermata completes nothing: it holds
// a Pending owner grant with exactly the Scopes shown, binds it to this
// browser with its own Strict cookie (only the keyed hash is stored), writes
// owner_grant_requested and answers the code page. A live pending blocks a
// new one (logged, nothing written, no alert); a timed-out one is ended
// first, once. The alert itself is PR 4's.
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { PENDING_LIFETIME_SECS, ownerGrantCookie, ownerGrantHashInput } from "../../domain/owner_grant/pending.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { renderOwnerCode, renderOwnerWaiting } from "../../domain/pages/owner_code.ts";
import { hostOf, keyedHash, pagesFor } from "../oauth/link.ts";
import { type FermataLog, logFermata } from "../oauth/log.ts";
import { unavailableNow } from "../oauth/respond.ts";
import { type D1Database, appendAudit, holdPendingOwnerGrant } from "../storage/index.ts";

export interface HoldRequest {
  readonly request: Request;
  readonly env: Readonly<Record<string, unknown>>;
  readonly db: D1Database;
  readonly log: FermataLog;
  readonly owner: string;
  readonly client: { readonly id: string; readonly label: string };
  readonly redirectUri: unknown;
  readonly scopes: readonly string[];
  readonly now: number;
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
  const held = await holdPendingOwnerGrant(
    h.db,
    {
      cookieHash,
      ownerSubject: h.owner,
      authQuery: new URL(h.request.url).search.slice(1),
      clientId: h.client.id,
      clientName: h.client.label,
      redirectHost,
      scopes,
      createdAt: h.now,
    },
    PENDING_LIFETIME_SECS,
  );
  if (!held.ok) {
    logFermata(h.log, "owner_grant_hold_failed");
    return unavailableNow();
  }
  const e = held.value.expired;
  if (e !== null) await audit(h.db, h.log, "owner_grant_expired", h.owner, { id: e.clientId, name: e.clientName }, e.scopes);
  if (!held.value.held) {
    logFermata(h.log, "owner_grant_waiting");
    return new Response(renderOwnerWaiting({ ...p.shell, lifetime: PENDING_LIFETIME_SECS }), { status: 409, headers: pageHeaders(p.config.hsts) });
  }
  await audit(h.db, h.log, "owner_grant_requested", h.owner, { id: h.client.id, name: h.client.label }, scopes);
  logFermata(h.log, "owner_grant_held");
  const headers = new Headers(pageHeaders(p.config.hsts));
  headers.append("set-cookie", ownerGrantCookie(value));
  return new Response(renderOwnerCode({ ...p.shell, clientLabel: h.client.label, redirectHost, scopes: h.scopes, lifetime: PENDING_LIFETIME_SECS }), { status: 200, headers });
}
