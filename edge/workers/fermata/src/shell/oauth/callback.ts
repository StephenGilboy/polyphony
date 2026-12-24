// Fermata's tokenExchangeCallback (FER-0004, drift 8): the library calls it
// after every check and before it writes anything, so a Grant is recorded
// in the Audit log before any token for it exists, and a refresh is
// Counterpoint's to allow (and only for live Motifs' Scopes, D-379). An invalid_grant thrown here makes the library
// revoke the Grant; a store failure answers temporarily_unavailable and
// leaves the code or refresh token as it was.
import { GrantType, OAuthError, type TokenExchangeCallbackOptions, type TokenExchangeCallbackResult } from "@cloudflare/workers-oauth-provider";
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { checkLiveScopes } from "@polyphony/counterpoint";
import { codeExchange, readTokenProps, refresh, tokenScopes } from "../../domain/oauth/index.ts";
import { grantStandingAnswer } from "../../domain/oauth/standing.ts";
import { type D1Database, appendAudit, grantStanding, grantedEntry, recordGranted } from "../storage/index.ts";
import type { Fermata } from "../startup.ts";
import { nowSeconds } from "./clock.ts";
import { writeEnd } from "./ends.ts";
import { logFermata } from "./log.ts";
import { TRY_AGAIN_SECONDS } from "./respond.ts";

type Options = TokenExchangeCallbackOptions<Record<string, unknown>>;

const invalidGrant = (reason: string) => new OAuthError("invalid_grant", { description: "The grant is not valid", internal: { category: "fermata", reason } });
const unavailable = (reason: string) => new OAuthError("temporarily_unavailable", { description: "Try again later", statusCode: 503, headers: { "Retry-After": String(TRY_AGAIN_SECONDS) }, internal: { category: "fermata", reason } });

/** Records the refresh token a rotation of this Grant takes out of its record; false when it can't be shown to be recorded. */
export type BeforeRotation = (grantId: string) => Promise<boolean>;

export function callbackFor(f: Fermata, beforeRotation: BeforeRotation): (o: Options) => Promise<TokenExchangeCallbackResult> {
  return async (o) => {
    const db = o.env["DB"] as D1Database;
    if (o.grantType === GrantType.AUTHORIZATION_CODE) return exchange(f, db, o);
    if (o.grantType === GrantType.REFRESH_TOKEN) return refreshed(f, db, o, beforeRotation);
    throw invalidGrant("grant_type_refused");
  };
}

/** The callback's accessTokenScope for an Agent Grant, which always answers with all of its Scopes (D-449); nothing for any other Grant. */
function wholeGrant(grantScopes: string): { accessTokenScope?: string[] } {
  const scopes = tokenScopes(grantScopes);
  return scopes === null ? {} : { accessTokenScope: [...scopes] };
}

async function exchange(f: Fermata, db: D1Database, o: Options): Promise<TokenExchangeCallbackResult> {
  const now = nowSeconds();
  const made = codeExchange(o.props, o.grantId, now, f.lifetimes);
  if (!made.ok) throw invalidGrant("props_invalid");
  const p = made.value.newProps;
  if (p.subjectId !== o.userId || p.client.id !== o.clientId) throw invalidGrant("props_mismatch");
  const entry = makeAuditEntry({ event: "granted", subjectId: p.subjectId, grantId: o.grantId, client: { id: p.client.id, name: p.client.label }, scopes: p.scopes });
  if (!entry.ok) throw invalidGrant("entry_invalid");
  const recorded = await recordGranted(db, entry.value, p.lockdownMark);
  // Lockdown is on, or began after this work did: nothing is recorded or issued, and the library revokes the Grant (D-360).
  if (recorded.ok && recorded.value === "locked") throw invalidGrant("locked");
  if (!recorded.ok) {
    // A second redemption racing the first: its Grant is already granted, so the code was redeemed twice.
    const granted = await grantedEntry(db, o.grantId);
    if (granted.ok && granted.value !== null) {
      await writeEnd(f.log, db, o.grantId, "second_redemption");
      throw invalidGrant("second_redemption");
    }
    logFermata(f.log, "grant_record_failed");
    throw unavailable("grant_record_failed");
  }
  return { accessTokenTTL: made.value.accessTokenTTL, refreshTokenTTL: made.value.refreshTokenTTL, newProps: p, accessTokenProps: p, ...wholeGrant(p.scopes) };
}

async function refreshed(f: Fermata, db: D1Database, o: Options, beforeRotation: BeforeRotation): Promise<TokenExchangeCallbackResult> {
  const p = readTokenProps(o.props);
  if (p === null || p.grantId !== o.grantId || p.subjectId !== o.userId) throw invalidGrant("props_invalid");
  const standing = await grantStanding(db, o.grantId);
  if (!standing.ok) throw unavailable("end_read_failed");
  // Lockdown on: nothing now, but the Grant is not ended for it (D-360); one made before the Lockdown is ended for good.
  const answer = grantStandingAnswer(standing.value, "Token");
  if (answer === "Locked") throw unavailable("locked");
  if (answer === "Refused") throw invalidGrant("grant_ended");
  // D-379: a Grant holding a Scope of a Motif that isn't live is never refreshed. It ends as revoked and the library
  // revokes it, so the client signs in again (and is granted only live Motifs' Scopes) instead of looping on tokens
  // the TokenAuthority refuses.
  if (!checkLiveScopes(p.scopes, f.liveMotifs).ok) {
    await writeEnd(f.log, db, o.grantId, "scope_not_live");
    throw invalidGrant("scope_not_live");
  }
  const rule = refresh(p, nowSeconds(), f.lifetimes);
  if (rule.kind === "Invalid") throw invalidGrant("props_invalid");
  if (rule.kind === "Expired") {
    await writeEnd(f.log, db, o.grantId, "expired");
    throw invalidGrant("grant_expired");
  }
  const entry = makeAuditEntry({ event: "refreshed", subjectId: p.subjectId, grantId: o.grantId, client: { id: p.client.id, name: p.client.label }, scopes: p.scopes });
  if (!entry.ok) throw invalidGrant("entry_invalid");
  // Every check has passed and the library rotates next. The token that leaves is recorded now (FU-944, D-357): after
  // the rotation the record no longer names it, so a retry couldn't.
  if (!(await beforeRotation(o.grantId))) throw unavailable("refresh_not_recorded");
  const r = await appendAudit(db, entry.value);
  if (!r.ok) {
    logFermata(f.log, "refresh_record_failed");
    throw unavailable("refresh_record_failed");
  }
  return { accessTokenTTL: rule.accessTokenTTL, ...wholeGrant(p.scopes) };
}
