// /oauth/authorize (FER-0004): the library validates the client, its
// redirect URI, PKCE and the resource; Fermata checks the Client label, has
// the sign-in seam sign the person in, decides the Scopes with Counterpoint,
// and completes the authorization. The seam can preview that decision for
// an address before anyone approves, writing nothing, so the consent screen
// shows the Scopes that will really be granted (FER-0003, D-265). An error before the client and redirect
// URI are validated is rendered here and never redirected.
import { AuthorizationError, authorizationErrorRedirect, type AuthRequest, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { agentsOffer } from "../../domain/oauth/agents_offer.ts";
import { clientIdFits, clientLabel, decideAuthorization, grantProps } from "../../domain/oauth/index.ts";
import type { Fermata } from "../startup.ts";
import { lockdownMark } from "@polyphony/counterpoint";
import { type D1Database, lockdownRead, recordSubject } from "../storage/index.ts";
import { holdOwnerGrant } from "../owner_grant/hold.ts";
import { ownerTotpFor } from "../owner_grant/totp.ts";
import { nowSeconds } from "./clock.ts";
import { type FermataLog, logFermata } from "./log.ts";
import { redirectTo, refusedLocally, unavailableNow } from "./respond.ts";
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

const back = (ar: AuthRequest, code: "access_denied" | "invalid_scope" | "invalid_request") =>
  redirectTo(authorizationErrorRedirect({ redirectUri: ar.redirectUri, state: ar.state, ...(ar.issuer === undefined ? {} : { issuer: ar.issuer }) }, code));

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

  const requested = ar.scope.length === 0 ? undefined : ar.scope.join(" ");
  // The same decision as after Signed, for the consent screen: no Subject is recorded, nothing is completed.
  const preview = async (email: string): Promise<Preview> => {
    const subject = await f.subjectFor(email);
    if (!subject.ok) return Object.freeze({ kind: "Refused" as const, error: "address_refused" as const });
    const d = decideAuthorization(subject.value, requested, f.ownerSubjectId, f.liveMotifs, "asked");
    if (d.kind === "Refused") return d;
    const offer = agentsOffer(subject.value, requested, f.ownerSubjectId, f.liveMotifs);
    return Object.freeze({ kind: d.kind === "Complete" ? ("Granted" as const) : d.kind, scopes: d.scopes, ...(offer === null ? {} : { offer }) });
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

  const decision = decideAuthorization(subject.value, requested, f.ownerSubjectId, f.liveMotifs, signed.choice ?? "asked");
  if (decision.kind === "Refused") return back(ar, decision.error);
  // The mark comes from this read, the one that found Lockdown off: work begun now never makes a Grant after a later press (D-360).
  const lockdown = await lockdownRead(db);
  const mark = lockdown.ok ? lockdownMark(lockdown.value) : null;
  if (mark === null || !mark.ok || mark.value === null) {
    logFermata(f.log, "authorize_locked");
    return unavailableNow();
  }
  if (decision.kind === "Held") {
    // FER-0007: held for the Owner's code, only once the TOTP secret is configured (D-330); until then, refused as before.
    const totp = signed.totp ?? (await ownerTotpFor(env, db, f.ownerSubjectId));
    if (totp.kind === "Unavailable") {
      logFermata(f.log, "owner_totp_unavailable");
      return unavailableNow();
    }
    if (totp.kind === "None") return back(ar, "access_denied");
    return holdOwnerGrant({
      request,
      env,
      db,
      f,
      waitUntil,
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
