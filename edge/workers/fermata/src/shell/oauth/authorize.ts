// /oauth/authorize (FER-0004): the library validates the client, its
// redirect URI, PKCE and the resource; Fermata checks the Client label, has
// the sign-in seam sign the person in, decides the Scopes with Counterpoint,
// and completes the authorization. The seam can preview that decision for
// an address before anyone approves, writing nothing, so the consent screen
// shows the Scopes that will really be granted (FER-0003, D-265). An error before the client and redirect
// URI are validated is rendered here and never redirected.
import { AuthorizationError, type AuthRequest, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { type Asks, connects, screenFor, screenKind } from "../../domain/oauth/connects.ts";
import { type Subject, clientIdFits, clientLabel, grantProps } from "../../domain/oauth/index.ts";
import type { Fermata } from "../startup.ts";
import { lockdownMark } from "@polyphony/counterpoint";
import { type D1Database, lockdownRead, recordSubject } from "../storage/index.ts";
import { holdOwnerGrant } from "../owner_grant/hold.ts";
import { type OwnerTotp, ownerTotpFor } from "../owner_grant/totp.ts";
import { nowSeconds } from "./clock.ts";
import { type FermataLog, logFermata } from "./log.ts";
import { back, redirectTo, refusedLocally, unavailableNow } from "./respond.ts";
import type { Preview, SignIn, WaitUntil } from "./sign_in/index.ts";

type Validated = { readonly ok: true; readonly ar: AuthRequest } | { readonly ok: false; readonly response: Response };

async function validated(api: OAuthHelpers, request: Request, log: FermataLog): Promise<Validated> {
  try {
    return { ok: true, ar: await api.parseAuthRequest(request) };
  } catch (e) {
    // Only a library-validated redirect is ever followed; anything else (a CIMD document that
    // failed, an unknown client, a redirect URI not registered) is answered here.
    if (e instanceof AuthorizationError && typeof e.redirectTo === "string") return { ok: false, response: redirectTo(e.redirectTo) };
    logFermata(log, e instanceof AuthorizationError ? "authorize_refused" : "authorize_client_unresolved");
    return { ok: false, response: refusedLocally() };
  }
}

export async function authorize(request: Request, f: Fermata, api: OAuthHelpers, db: D1Database, signIn: SignIn, env: Readonly<Record<string, unknown>>, waitUntil: WaitUntil): Promise<Response> {
  // A client id the Audit log can't hold is refused before any document is fetched (drift 7).
  if (!clientIdFits(new URL(request.url).searchParams.get("client_id"))) return refusedLocally();
  const v = await validated(api, request, f.log);
  if (!v.ok) return v.response;
  const ar = v.ar;
  if (typeof ar.codeChallenge !== "string" || ar.codeChallenge === "" || ar.codeChallengeMethod !== "S256") return back(ar, "invalid_request");

  let client;
  try {
    client = await api.lookupClient(ar.clientId);
  } catch {
    return refusedLocally();
  }
  const label = clientLabel(client?.clientName);
  if (client === null || !label.ok) return refusedLocally();

  const asks: Asks = {
    scope: ar.scope.length === 0 ? undefined : ar.scope.join(" "),
    redirectUri: ar.redirectUri,
    resources: new URL(request.url).searchParams.getAll("resource"),
  };
  /**
   * What connecting gives this Subject now. The Owner's authenticator is read
   * only when something would be held for its code, so never for a Visitor.
   * With none set up an agent app gets what it asked for, and nothing private
   * is given at all; a read that fails is never taken for "none" (FER-0017).
   */
  const decide = async (subject: Subject, known?: OwnerTotp): Promise<Preview> => {
    const d = connects(subject, asks, f, true);
    if (d.kind === "Refused") return d;
    if (d.kind === "Complete") {
      const screen = screenFor(subject, d.scopes, asks.redirectUri);
      return { kind: "Granted", scopes: d.scopes, ...(screen === null ? {} : { screen }) };
    }
    const totp = known ?? (await ownerTotpFor(env, db, f.ownerSubjectId));
    if (totp.kind === "Unavailable") {
      logFermata(f.log, "owner_totp_unavailable");
      return { kind: "Unavailable" };
    }
    if (totp.kind === "Ready") return { kind: "Held", scopes: d.scopes, screen: screenKind(d.scopes, asks.redirectUri), totp };
    const without = connects(subject, asks, f, false);
    if (without.kind === "Refused") return without;
    return without.kind === "Held" ? { kind: "Refused", error: "access_denied" } : { kind: "Granted", scopes: without.scopes, screen: "plain", totp };
  };
  // The same decision as after Signed, for the consent screen: no Subject is recorded, nothing is completed.
  const preview = async (email: string): Promise<Preview> => {
    const subject = await f.subjectFor(email);
    return subject.ok ? decide(subject.value) : { kind: "Refused", error: "address_refused" };
  };

  const signed = await signIn.run(request, ar, label.value, preview, { env, db, fermata: f, waitUntil });
  if (signed.kind === "Response") return signed.response;
  if (signed.kind === "Denied") return back(ar, "access_denied");

  const subject = await f.subjectFor(signed.email);
  if (!subject.ok) {
    logFermata(f.log, "sign_in_address_refused");
    return refusedLocally();
  }
  const stored = await recordSubject(db, { subjectId: subject.value.subjectId, email: subject.value.normalised });
  if (!stored.ok) {
    logFermata(f.log, "subject_record_failed");
    return unavailableNow();
  }

  const decision = await decide(subject.value, signed.totp);
  if (decision.kind === "Unavailable") return unavailableNow();
  if (decision.kind === "Refused") return back(ar, decision.error === "address_refused" ? "access_denied" : decision.error);
  // The mark comes from this read, the one that found Lockdown off: work begun now never makes a Grant after a later press (D-360).
  const lockdown = await lockdownRead(db);
  const mark = lockdown.ok ? lockdownMark(lockdown.value) : null;
  if (mark === null || !mark.ok || mark.value === null) {
    logFermata(f.log, "authorize_locked");
    return unavailableNow();
  }
  if (decision.kind === "Held") {
    // FER-0007: held for the Owner's code, which came with the approval or is still to come.
    return holdOwnerGrant({
      request,
      env,
      db,
      f,
      api,
      waitUntil,
      totp: decision.totp,
      ...(signed.posted === undefined ? {} : { posted: signed.posted }),
      owner: subject.value.subjectId,
      client: { id: ar.clientId, label: label.value },
      redirectUri: ar.redirectUri,
      scopes: decision.scopes,
      now: nowSeconds(),
      lockdownMark: mark.value,
    });
  }

  const props = grantProps(subject.value, decision.scopes, { id: ar.clientId, label: label.value }, mark.value);
  try {
    const { redirectTo: location } = await api.completeAuthorization({
      request: ar,
      userId: subject.value.subjectId,
      metadata: { label: label.value },
      scope: [...decision.scopes],
      props,
      revokeExistingGrants: false,
    });
    return redirectTo(location);
  } catch {
    logFermata(f.log, "authorize_complete_failed");
    return unavailableNow();
  }
}
