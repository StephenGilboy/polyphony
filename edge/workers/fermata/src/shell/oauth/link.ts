// /oauth/link/<token> (FER-0003 PR 2, D-240, D-266). GET shows the link's
// page and never consumes: mail scanners fetch links. POST (Approve or
// Deny, same origin only) consumes the link from the browser that asked,
// then resumes the authorization the link keeps through FER-0004's
// authorize(), which re-validates the client, its redirect URI and PKCE.
// A Grants link (FER-0005, D-325) shows Open instead, and its POST starts
// a Grants session in the browser that asked.
// Nothing here logs the token, the cookie, the email or the stored query.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { signInLinkState } from "@polyphony/counterpoint";
import { type LinkView, browserTokenOf, decisionOf, linkTokenOf, linkView, sameOrigin } from "../../domain/sign_in/links.ts";
import { clientIdentity } from "../../domain/oauth/client_identity.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { GRANTS_PATH, openDecisionOf } from "../../domain/grants_view/grants_view.ts";
import { renderOpenGrants } from "../../domain/pages/grants.ts";
import { type SignInForm, renderConsent, renderExpired, renderOtherBrowser, renderStartAgain, renderUsed } from "../../domain/pages/pages.ts";
import { readSignInConfig } from "../../domain/sign_in/config.ts";
import type { Fermata } from "../startup.ts";
import { type Pages, keyedHash, pagesFor } from "../pages.ts";
import { startSession } from "../grants_view/session.ts";
import { lockdownGate } from "../lockdown/gate.ts";
import { type D1Database, type ReadLink, consumeGrantsLinkFrom, consumeSignInLinkFrom, readSignInLink } from "../storage/index.ts";
import { authorize } from "./authorize.ts";
import { type OwnerTotp, ownerTotpFor } from "../owner_grant/totp.ts";
import { nowSeconds } from "./clock.ts";
import { logFermata } from "./log.ts";
import { unavailableNow } from "./respond.ts";
import { random32 } from "./sign_in/email.ts";
import type { Preview, SignIn, WaitUntil } from "./sign_in/index.ts";

const MAX_FORM_BYTES = 1024;

function sameHash(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const html = (body: string, p: Pages, status = 200) => new Response(body, { status, headers: pageHeaders(p.config.hsts) });

/** The start-again form for a link's used and expired pages: the email typed, where its kind of link is asked for, with Turnstile when it is configured. */
function startAgainForm(p: Pages, found: ReadLink | null, linkLifetime: number, sitekey: string | null): SignInForm | undefined {
  if (found === null) return undefined;
  const widget = sitekey === null ? {} : { turnstileSitekey: sitekey };
  if (found.purpose === "grants") return { action: GRANTS_PATH, email: found.email, linkLifetime, privacyHref: p.config.privacyHref, purpose: "grants", ...widget };
  if (found.request === null) return undefined;
  return { action: `/oauth/authorize?${found.request.authQuery}`, email: found.email, linkLifetime, privacyHref: p.config.privacyHref, ...widget };
}

function endPage(view: Exclude<LinkView, "consent">, p: Pages, found: ReadLink | null, linkLifetime: number, sitekey: string | null = null): Response {
  // Only the used and expired pages reach the browser that asked; the others never carry the form.
  const form = view === "used" || view === "expired" ? startAgainForm(p, found, linkLifetime, sitekey) : undefined;
  const withForm = (status: number, body: string) => new Response(body, { status, headers: pageHeaders(p.config.hsts, form !== undefined && sitekey !== null) });
  if (view === "used") return withForm(410, renderUsed(form === undefined ? p.shell : { ...p.shell, form }));
  if (view === "expired") return withForm(410, renderExpired(form === undefined ? p.shell : { ...p.shell, form }));
  if (view === "other-browser") return html(renderOtherBrowser(p.shell), p, 403);
  return html(renderStartAgain(p.shell), p, 404);
}

/** Turnstile's sitekey for a start-again form, or null when the sign-in settings aren't complete (the form then has no widget). */
function sitekeyFor(env: Readonly<Record<string, unknown>>, f: Fermata): string | null {
  const read = readSignInConfig(env, f.environment, new URL(f.issuer).hostname);
  return read.ok ? read.value.sitekey : null;
}

/** The authorization a link resumes: its stored query on this origin's /oauth/authorize. */
const resumed = (origin: string, authQuery: string) => new Request(`${origin}/oauth/authorize?${authQuery}`, { method: "GET" });

export function hostOf(redirectUri: unknown): string {
  try {
    return typeof redirectUri === "string" ? new URL(redirectUri).host : "";
  } catch {
    return "";
  }
}

/** The posted form, read to at most `max` bytes; null when it is longer. */
export async function formOf(request: Request, max = MAX_FORM_BYTES): Promise<string | null> {
  if (request.body === null) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export async function link(request: Request, env: Readonly<Record<string, unknown>>, f: Fermata, api: OAuthHelpers, db: D1Database, waitUntil: WaitUntil): Promise<Response> {
  const p = await pagesFor(env);
  if (p === null) return unavailableNow();
  if (request.method !== "GET" && request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "GET, POST", "cache-control": "no-store" } });
  const url = new URL(request.url);
  if (request.method === "POST" && !sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
    logFermata(f.log, "link_cross_site");
    return new Response("Cross-site requests are refused.\n", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  const token = linkTokenOf(url.pathname);
  if (token === null) return endPage("start-again", p, null, 0);
  const tokenHash = await keyedHash(p.key, token);
  const read = await readSignInLink(db, tokenHash);
  if (!read.ok) {
    logFermata(f.log, "link_read_failed");
    return unavailableNow();
  }
  const found = read.value;
  const browser = browserTokenOf(request.headers.get("cookie"));
  const browserHash = browser === null ? null : await keyedHash(p.key, browser);
  const now = nowSeconds();
  if (found !== null && found.purpose === "grants") return grantsLink(request, env, f, db, p, { found, tokenHash, browserHash, now });
  // Any other link signs in to an OAuth client: refused while Lockdown is on, before anything is consumed (FER-0009, D-360).
  const refused = await lockdownGate(request, "OAuthSignInLink", env, db, f.log);
  if (refused !== null) return refused;
  let view: LinkView = "start-again";
  if (found !== null) {
    const state = signInLinkState(found.createdAt, found.used, now, f.lifetimes);
    if (!state.ok) {
      logFermata(f.log, "link_state_failed");
      return unavailableNow();
    }
    const sameBrowser = found.request !== null && browserHash !== null && sameHash(browserHash, found.request.browserHash);
    view = linkView({ state: state.value, sameBrowser });
  }
  if (view !== "consent" || found === null || found.request === null || browserHash === null) return endPage(view === "consent" ? "start-again" : view, p, found, f.lifetimes.sign_in_link, sitekeyFor(env, f));
  const authQuery = found.request.authQuery;

  /** Whether a code can follow, read only for a Held preview: only the Owner's is Held, so a Visitor's sign-in never reads it. */
  const totpForHold = async (pv: Preview): Promise<OwnerTotp | null> => {
    if (pv.kind !== "Held") return null;
    const totp = await ownerTotpFor(env, db, f.ownerSubjectId);
    if (totp.kind === "Unavailable") logFermata(f.log, "owner_totp_unavailable");
    return totp;
  };

  if (request.method === "GET") {
    // The consent screen, from the Scopes Counterpoint would grant this address; nothing is written or consumed.
    const consent: SignIn = {
      async run(_request, authRequest, clientLabel, preview) {
        const pv = await preview(found.email);
        // FER-0007: a Held preview shows its Scopes and says a code follows, once the TOTP secret is configured.
        const totp = await totpForHold(pv);
        if (totp?.kind === "Unavailable") return { kind: "Response", response: unavailableNow() };
        const held = totp?.kind === "Ready";
        if (pv.kind !== "Granted" && !held) return { kind: "Denied" };
        const { clientId, redirectUri } = authRequest as { readonly clientId?: unknown; readonly redirectUri?: unknown };
        const redirectHost = hostOf(redirectUri);
        const identity = clientIdentity(typeof clientId === "string" ? clientId : "", redirectHost);
        const scopes = pv.kind === "Granted" || pv.kind === "Held" ? pv.scopes : [];
        return { kind: "Response", response: html(renderConsent({ ...p.shell, clientLabel, redirectHost, identity, scopes, action: url.pathname, ownerCode: held }), p) };
      },
    };
    return authorize(resumed(url.origin, authQuery), f, api, db, consent, env, waitUntil);
  }

  const decision = decisionOf((await formOf(request)) ?? "");
  if (decision === null) return endPage("start-again", p, null, 0);
  /** Spends the link: the address it signs in, or the page to answer with. */
  const spend = async (): Promise<string | Response> => {
    const consumed = await consumeSignInLinkFrom(db, tokenHash, browserHash, now);
    if (!consumed.ok) {
      logFermata(f.log, "link_consume_failed");
      return unavailableNow();
    }
    // Another request consumed it first.
    return consumed.value === null ? endPage("used", p, found, f.lifetimes.sign_in_link, sitekeyFor(env, f)) : consumed.value.email;
  };
  if (decision === "deny") {
    const email = await spend();
    if (email instanceof Response) return email;
    return authorize(resumed(url.origin, authQuery), f, api, db, { run: async () => ({ kind: "Denied" }) }, env, waitUntil);
  }
  // An approval spends the link last, once nothing that can be tried again stands in the way (FER-0017).
  const decided: SignIn = {
    async run(_request, _authRequest, _clientLabel, preview) {
      const totp = await totpForHold(await preview(found.email));
      if (totp?.kind === "Unavailable") return { kind: "Response", response: unavailableNow() };
      const email = await spend();
      if (email instanceof Response) return { kind: "Response", response: email };
      return { kind: "Signed", email, ...(totp === null ? {} : { totp }) };
    },
  };
  return authorize(resumed(url.origin, authQuery), f, api, db, decided, env, waitUntil);
}

/**
 * A Grants link (D-325): GET shows Open, never consuming; POST with
 * decision=open consumes it from the browser that asked and starts a
 * Grants session for the link's Subject. Any other decision is refused.
 */
async function grantsLink(
  request: Request,
  env: Readonly<Record<string, unknown>>,
  f: Fermata,
  db: D1Database,
  p: Pages,
  m: { readonly found: ReadLink; readonly tokenHash: string; readonly browserHash: string | null; readonly now: number },
): Promise<Response> {
  const { found, browserHash, now } = m;
  const lifetime = f.lifetimes.sign_in_link;
  const state = signInLinkState(found.createdAt, found.used, now, f.lifetimes);
  if (!state.ok) {
    logFermata(f.log, "link_state_failed");
    return unavailableNow();
  }
  const sameBrowser = browserHash !== null && found.grantsBrowserHash !== null && sameHash(browserHash, found.grantsBrowserHash);
  const view = linkView({ state: state.value, sameBrowser });
  if (view !== "consent" || browserHash === null) return endPage(view === "consent" ? "start-again" : view, p, found, lifetime, sitekeyFor(env, f));
  const url = new URL(request.url);
  if (request.method === "GET") return html(renderOpenGrants({ ...p.shell, action: url.pathname }), p);

  if (!openDecisionOf((await formOf(request)) ?? "")) return endPage("start-again", p, null, 0);
  const consumed = await consumeGrantsLinkFrom(db, m.tokenHash, browserHash, now);
  if (!consumed.ok) {
    logFermata(f.log, "link_consume_failed");
    return unavailableNow();
  }
  if (consumed.value === null) return endPage("used", p, found, lifetime, sitekeyFor(env, f));
  const subject = await f.subjectFor(consumed.value.email);
  if (!subject.ok) {
    logFermata(f.log, "subject_record_failed");
    return unavailableNow();
  }
  const started = await startSession(p, db, { subjectId: subject.value.subjectId, id: random32(), now, linkLifetime: lifetime });
  if (started === null) {
    logFermata(f.log, "grants_session_failed");
    return unavailableNow();
  }
  return started;
}
