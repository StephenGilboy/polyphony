// Fermata's live scenarios (FER-0004, boundary B1) in OPS-0003's record
// shape: { id, title, boundary, environments, needs, run(ctx) -> { ok, detail } }.
// Staging only, through Access (needs: access). The runner discovers
// development/live/<component>/index.mjs; Fermata gets its index.mjs only in
// its release PR (FU-470), since a held Fermata answers 404.
//
// ctx is OPS-0003's runner context (development/live/README.md): ctx.url(path)
// is https://<the run's host><path>, and every request goes through
// ctx.http.request(url, { method, headers, body, withAccess }), which answers
// { status, header(name), body } (http.mjs: https only, redirects never
// followed). Every request here asks for CI's Access pair (withAccess: true),
// which http.mjs sends only to the staging host. detail is built from status
// codes and fixed words only, never a body, a header value or anything
// Fermata sent.
//
// Nothing here imports anything but node: modules, this folder and the
// capture store's client (development/live/mail-capture/client.mjs): no
// test sign-in or test key enters the process holding CI's Access pair.
// The sign-in replay (FER-0003 PR 5) signs in through the real flow: the
// form with Turnstile's public dummy token (staging's test pair, D-267),
// the Sign-in mail read from the capture store, consent, then the code
// exchange. Every link, cookie, code and token it learns is registered
// with the report's redactor (ctx.addSecret) before anything else.

import { takeSignInLinks } from "../mail-capture/client.mjs";

/** Counterpoint's Public scopes (crates/counterpoint/src/policy/table.rs; the unit test pins them). */
export const PUBLIC_SCOPES = Object.freeze(["antiphon:send", "arpeggio:read", "cadence:read", "echo:read", "fugue:read", "fugue:respond", "repertoire:join", "repertoire:read", "tonic:read"]);

/** The Public scopes of the Motifs deployed in this run's environment (`motif-<id>` components), and Cadence's own, always live (D-433): exactly what Cadence and Fermata may offer (D-379, FU-746). */
export function livePublicScopes(deployed) {
  const motifs = new Set(["cadence", ...deployed.filter((c) => c.startsWith("motif-")).map((c) => c.slice("motif-".length))]);
  return PUBLIC_SCOPES.filter((s) => motifs.has(s.split(":")[0]));
}

/** Whether `scopes` lists exactly the names in `want`, each once, in any order. */
export function sameScopes(scopes, want) {
  return Array.isArray(scopes) && scopes.length === want.length && new Set(scopes).size === scopes.length && want.every((s) => scopes.includes(s));
}

/** Whether `scopes` lists a name that isn't a Public scope or in `also`: a Private one is never offered to everyone. */
export function offersPrivate(scopes, also = []) {
  return Array.isArray(scopes) && scopes.some((s) => !PUBLIC_SCOPES.includes(s) && !also.includes(s));
}

const METADATA_PATH = "/.well-known/oauth-authorization-server/oauth";
const UNSERVED = Object.freeze([
  "/.well-known/openid-configuration",
  "/.well-known/openid-configuration/oauth",
  "/oauth/.well-known/openid-configuration",
  "/oauth/",
  "/oauthx",
]);
// Outside Fermata's routes: Cloudflare matches route paths case-sensitively,
// so this never reaches Fermata. Whatever answers it (Overture's 404, D-425)
// must not serve or redirect it.
const OUTSIDE_ROUTES = Object.freeze(["/OAUTH/token"]);
// The live check's DCR client: a fixed name and redirect URI on a reserved
// domain, so nothing is ever sent anywhere. The library expires an unused
// registration after 90 days (FER-0004 plan, Changes during build 3).
const CLIENT_NAME = "Polyphony live check";
export const REDIRECT_URI = "https://live-check.example.com/callback";
/** The dummy token Cloudflare's always-pass test secret accepts (developers.cloudflare.com/turnstile/troubleshooting/testing/). */
export const TURNSTILE_DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
/** Staging's capture address: one fixed word on staging's host (infra/roots/staging/mail-capture.tf). */
export const captureAddress = (ctx) => `capture@${new URL(ctx.url("/")).host}`;
/** Fermata's bound on a client id (MAX_CHARS.client_id in src/domain/audit/audit.ts; the unit test pins it). */
export const MAX_CLIENT_ID_CHARS = 128;

/** One request through the runner's http, always with CI's Access pair (staging only). */
export const send = (ctx, path, { method = "GET", headers = {}, body } = {}) => ctx.http.request(ctx.url(path), { method, headers, ...(body === undefined ? {} : { body }), withAccess: true });
export const pass = (detail) => ({ ok: true, detail });
export const fail = (detail) => ({ ok: false, detail });
/** A failure that the version before a deploy doesn't explain, so it is never asked again (lib/settle.mjs, FU-1073). */
export const failForGood = (detail) => ({ ...fail(detail), final: true });

/** Runs a scenario's body; a request that throws is a failure in fixed words (its message can carry a URL). */
export function guarded(body) {
  return async (ctx) => {
    try {
      return await body(ctx);
    } catch {
      return fail("a request failed");
    }
  };
}

export function jsonOf(res) {
  try {
    return JSON.parse(res.body);
  } catch {
    return undefined;
  }
}

/** Registers a public DCR client with these redirect URIs (reserved-domain hosts only); its client id, or null. */
export async function registerClient(ctx, { name = CLIENT_NAME, redirectUris = [REDIRECT_URI] } = {}) {
  const res = await send(ctx, "/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: name, redirect_uris: redirectUris, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
  });
  const doc = res.status === 201 ? jsonOf(res) : undefined;
  return typeof doc?.client_id === "string" ? doc.client_id : null;
}

const registered = new WeakMap();
/** A DCR client for this run (one per ctx), or null. */
export async function clientFor(ctx) {
  if (!registered.has(ctx)) registered.set(ctx, registerClient(ctx));
  return registered.get(ctx);
}

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export async function pkcePair() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  return { verifier, challenge: b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))) };
}
async function s256() {
  return (await pkcePair()).challenge;
}

/** The path and query of an authorization request. */
export function authorizePath(ctx, { clientId, redirectUri = REDIRECT_URI, challenge = null }) {
  const u = new URL(ctx.url("/oauth/authorize"));
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", clientId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", "live-check");
  u.searchParams.set("resource", ctx.url("/mcp"));
  if (challenge !== null) {
    u.searchParams.set("code_challenge", challenge);
    u.searchParams.set("code_challenge_method", "S256");
  }
  return `${u.pathname}${u.search}`;
}

/** Whether a response to an authorization carries a code anywhere a client would read one. */
function issuesCode(res) {
  const loc = res.header("location");
  if (loc === null) return false;
  try {
    return new URL(loc).searchParams.has("code");
  } catch {
    return false;
  }
}

const metadata = {
  id: "fermata.metadata",
  title: "Given Fermata's issuer, when its metadata is fetched, then the issuer is byte-for-byte the configured one, every URL is https, PKCE is S256 only, CIMD and iss are advertised and no Private scope is listed",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  run: guarded(async (ctx) => {
    const issuer = ctx.url("/oauth");
    const res = await send(ctx, METADATA_PATH);
    if (res.status !== 200) return fail(`metadata answered ${res.status}`);
    const text = res.body;
    let doc;
    try {
      doc = JSON.parse(text);
    } catch {
      return fail("metadata is not JSON");
    }
    if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return fail("metadata is not an object");
    if (doc.issuer !== issuer || !text.includes(`"issuer":${JSON.stringify(issuer)}`)) return failForGood("issuer is not the configured one");
    const urls = Object.values(doc).filter((v) => typeof v === "string" && /^[a-z][a-z0-9+.-]*:\/\//i.test(v));
    if (urls.some((u) => !u.startsWith("https://"))) return failForGood("a URL in the metadata is not https");
    const methods = doc.code_challenge_methods_supported;
    if (!Array.isArray(methods) || methods.length !== 1 || methods[0] !== "S256") return failForGood("PKCE methods are not exactly S256");
    if (doc.client_id_metadata_document_supported !== true) return failForGood("CIMD is not advertised");
    if (doc.authorization_response_iss_parameter_supported !== true) return failForGood("iss is not advertised");
    const scopes = doc.scopes_supported;
    if (offersPrivate(scopes, ["offline_access"])) return failForGood("a scope outside the Public set is listed");
    // D-379: exactly the deployed Motifs' Public scopes, and offline_access. A release changes this list, so the old version may explain it.
    if (!sameScopes(scopes, [...livePublicScopes(ctx.components.deployed), "offline_access"])) return fail("scopes_supported is not exactly the deployed Motifs' and Cadence's own Public scopes and offline_access");
    return pass(`200; issuer, ${urls.length} https URLs, S256, CIMD, iss and the deployed Motifs' Public scopes`);
  }),
};

const unservedPaths = {
  id: "fermata.unserved-paths",
  title: "Given paths under Fermata's routes that it doesn't serve (OpenID discovery, /oauth/, /oauthx), when they are requested, then each is 404 and never a redirect; /OAUTH/token, outside the routes, is never served or redirected",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  run: guarded(async (ctx) => {
    for (const [i, path] of UNSERVED.entries()) {
      const res = await send(ctx, path);
      if (res.status !== 404 || res.header("location") !== null) return fail(`unserved path ${i + 1} of ${UNSERVED.length} answered ${res.status}`);
    }
    const outside = [];
    for (const [i, path] of OUTSIDE_ROUTES.entries()) {
      const res = await send(ctx, path);
      if (res.status < 400 || res.header("location") !== null) return fail(`path ${i + 1} outside the routes answered ${res.status}${res.header("location") === null ? "" : " with a Location"}`);
      outside.push(res.status);
    }
    return pass(`${UNSERVED.length} unserved paths answered 404; outside the routes: ${outside.join(", ")}`);
  }),
};

const authorizeRefused = {
  id: "fermata.authorize-refused",
  title: "Given an authorization without PKCE, with a redirect URI not registered, or with an over-long client id, when it reaches Fermata, then it is refused and no code is issued; the last two are answered locally, with no Location",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  run: guarded(async (ctx) => {
    const clientId = await clientFor(ctx);
    if (clientId === null) return fail("the live check's client could not register");
    const noPkce = await send(ctx, authorizePath(ctx, { clientId }));
    if (issuesCode(noPkce) || noPkce.status < 300) return fail(`an authorization without PKCE answered ${noPkce.status}${issuesCode(noPkce) ? " with a code" : ""}`);
    const challenge = await s256();
    const local = [
      ["an unregistered redirect URI", authorizePath(ctx, { clientId, redirectUri: "https://live-check.example.com/elsewhere", challenge })],
      ["an over-long client id", authorizePath(ctx, { clientId: `https://live-check.example.com/${"c".repeat(MAX_CLIENT_ID_CHARS)}.json`, challenge })],
    ];
    for (const [what, path] of local) {
      const res = await send(ctx, path);
      if (res.status !== 400 || res.header("location") !== null) return fail(`${what} answered ${res.status}${res.header("location") === null ? "" : " with a Location"}`);
    }
    return pass(`no PKCE answered ${noPkce.status} with no code; the others 400 with no Location`);
  }),
};

const signInForm = {
  id: "fermata.sign-in-form",
  title: "Given a well-formed authorization from a registered client, when it reaches the sign-in seam, then it gets the email form behind Turnstile and never a code or a redirect (FER-0003)",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  run: guarded(async (ctx) => {
    const clientId = await clientFor(ctx);
    if (clientId === null) return fail("the live check's client could not register");
    const res = await send(ctx, authorizePath(ctx, { clientId, challenge: await s256() }));
    if (issuesCode(res)) return fail(`the authorization answered ${res.status} with a code`);
    if (res.status !== 200 || res.header("location") !== null) return fail(`the authorization answered ${res.status}, not the sign-in form`);
    if (!/^text\/html/.test(res.header("content-type") ?? "")) return fail("the sign-in form isn't HTML");
    if (!res.body.includes('name="email"') || !res.body.includes('class="cf-turnstile"')) return fail("the page has no email field or no Turnstile widget");
    if (!(res.header("content-security-policy") ?? "").includes("https://challenges.cloudflare.com")) return fail("the form's CSP doesn't let Turnstile in");
    return pass("200 with the email form, Turnstile and its CSP, and no Location");
  }),
};

const GRANTS_PATH = "/oauth/grants";
/** A well-formed Grants session id the server never issued: 43 base64url characters whose last one encodes 32 whole bytes, so it reaches the session lookup. */
const FORGED_GRANTS_COOKIE = `__Host-fermata-grants=${"F".repeat(42)}A`;

const grantsPage = {
  id: "fermata.grants-page",
  title: "Given the Grants page (FER-0005), when it is opened with no session or with a session id the server never issued, then it is the email form behind Turnstile and never a list; a GET to revoke is 405",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  run: guarded(async (ctx) => {
    for (const [what, headers] of [
      ["with no session", {}],
      ["with a forged session", { cookie: FORGED_GRANTS_COOKIE }],
    ]) {
      const res = await send(ctx, GRANTS_PATH, { headers });
      if (res.status !== 200 || res.header("location") !== null) return fail(`the page ${what} answered ${res.status}, not the email form`);
      if (!/^text\/html/.test(res.header("content-type") ?? "")) return fail(`the page ${what} isn't HTML`);
      if (!res.body.includes('name="email"') || !res.body.includes('data-action="grants"')) return fail(`the page ${what} has no email field or no grants Turnstile widget`);
      if (res.body.includes("/oauth/grants/revoke")) return fail(`the page ${what} lists Grants`);
      if (!(res.header("content-security-policy") ?? "").includes("https://challenges.cloudflare.com")) return fail(`the form's CSP ${what} doesn't let Turnstile in`);
    }
    const get = await send(ctx, `${GRANTS_PATH}/revoke`);
    if (get.status !== 405) return fail(`a GET to revoke answered ${get.status}`);
    return pass("200 with the grants email form and its CSP, with no session and with a forged one, never a list; GET revoke 405");
  }),
};

const CONFIRM_PATH = "/oauth/confirm";
// A well-formed Owner session id and Confirmation reference the server never issued: the last character carries no stray bits.
const FORGED_OWNER_COOKIE = `__Host-fermata-owner=${"F".repeat(42)}A`;
const MADE_UP_REFERENCE = `${"R".repeat(42)}A`;

const confirmPage = {
  id: "fermata.confirm-page",
  title: "Given the page that confirms one thing on the Owner's own pages (FER-0013), when it is opened with no session or with one the server never issued, then it says so, links to the sign-in page and asks for no code; a code posted there is refused, and from another site too",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  // No code here is ever checked: with no Owner session the page stops before it looks at one, so this can't use up a guess.
  run: guarded(async (ctx) => {
    const signedOut = (res) => /^text\/html/.test(res.header("content-type") ?? "") && res.body.includes("You are not signed in here.") && res.body.includes(`href="${GRANTS_PATH}"`) && !res.body.includes('name="code"');
    const body = new URLSearchParams({ c: MADE_UP_REFERENCE, code: "000000" }).toString();
    for (const [what, cookie] of [
      ["with no session", {}],
      ["with a forged session", { cookie: FORGED_OWNER_COOKIE }],
    ]) {
      const shown = await send(ctx, `${CONFIRM_PATH}?c=${MADE_UP_REFERENCE}`, { headers: cookie });
      if (shown.status !== 200 || !signedOut(shown)) return fail(`the page ${what} answered ${shown.status}${shown.status === 200 ? ", not the signed-out page" : ""}`);
      const headers = { ...cookie, "content-type": "application/x-www-form-urlencoded" };
      const posted = await send(ctx, CONFIRM_PATH, { method: "POST", headers: { ...headers, origin: new URL(ctx.url("/")).origin }, body });
      if (posted.status !== 403 || !signedOut(posted)) return fail(`a code posted ${what} answered ${posted.status}${posted.status === 403 ? ", not the signed-out page" : ""}`);
      const crossSite = await send(ctx, CONFIRM_PATH, { method: "POST", headers: { ...headers, origin: "https://live-check.example.com" }, body });
      if (crossSite.status !== 403 || signedOut(crossSite)) return fail(`a code posted from another site ${what} answered ${crossSite.status}${crossSite.status === 403 ? ", but not as a cross-site request" : ""}`);
    }
    return pass("200 with the signed-out page and no code field, with no session and with a forged one; a code posted there and from another site 403");
  }),
};

/** The name=value part of a Set-Cookie header, or null. */
export const cookieOf = (res) => {
  const v = res.header("set-cookie");
  return typeof v === "string" && /^__Host-fermata-sign-in=[A-Za-z0-9_-]{43};/.test(v) ? v.slice(0, v.indexOf(";")) : null;
};

const signedIn = new WeakMap();
/**
 * One sign-in per run (one per ctx), shared by the replay and Cadence's
 * end-to-end check (CAD-0003 PR 3), so a run sends one Sign-in mail: the
 * form with staging's capture address and Turnstile's dummy token, the link
 * from the capture store, consent, then the code exchanged with its PKCE
 * verifier. Every link, the cookie, the verifier, the code and the tokens
 * are registered as secrets first. Answers the access token, or a fixed-words
 * failure.
 */
export function signInOnce(ctx) {
  if (!signedIn.has(ctx)) signedIn.set(ctx, signInFlow(ctx).catch(() => fail("a request failed")));
  return signedIn.get(ctx);
}

/**
 * Asks for a Sign-in link for `clientId` with staging's capture address
 * through the form, and reads it from the capture store. Answers
 * { ok, link, cookie, origin, verifier } with each secret registered
 * first, or a fixed-words failure. Sends one Sign-in mail.
 */
export async function askForSignInLink(ctx, clientId, takeOptions = {}) {
    const { verifier, challenge } = await pkcePair();
    ctx.addSecret(verifier);
    const path = authorizePath(ctx, { clientId, challenge });
    const origin = new URL(ctx.url("/")).origin;
    const since = Date.now();
    const asked = await send(ctx, path, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({ email: captureAddress(ctx), "cf-turnstile-response": TURNSTILE_DUMMY_TOKEN }).toString(),
    });
    const cookie = cookieOf(asked);
    if (asked.status !== 200 || cookie === null) return fail(`the sign-in form answered ${asked.status}${cookie === null ? " without the browser cookie" : ""}`);
    ctx.addSecret(cookie);
    const links = await takeSignInLinks(ctx, { since, ...takeOptions });
    const link = links.find((l) => l.startsWith(`${origin}/oauth/link/`));
    if (link === undefined) return fail("no Sign-in link for staging's host arrived");
    return { ok: true, link, cookie, origin, verifier };
}

/** An approval from the page a Visitor sees, which never asks for the Owner's code (FER-0026). */
const APPROVE = "page=plain&decision=approve";

async function signInFlow(ctx) {
    const clientId = await clientFor(ctx);
    if (clientId === null) return fail("the live check's client could not register");
    const asked = await askForSignInLink(ctx, clientId);
    if (!asked.ok) return asked;
    const { link, cookie, origin, verifier } = asked;
    const opened = await ctx.http.request(link, { headers: { cookie }, withAccess: true });
    if (opened.status !== 200 || !opened.body.includes('value="approve"')) return fail(`the link opened ${opened.status}, not the consent screen`);
    if (opened.body.includes('name="code"')) return fail("the consent screen asked a Visitor for the Owner's code");
    const approved = await ctx.http.request(link, { method: "POST", headers: { cookie, origin, "content-type": "application/x-www-form-urlencoded" }, body: APPROVE, withAccess: true });
    const location = approved.header("location");
    let code = null;
    try {
      const back = new URL(location ?? "");
      if (`${back.origin}${back.pathname}` === REDIRECT_URI && back.searchParams.get("state") === "live-check") code = back.searchParams.get("code");
    } catch {
      code = null;
    }
    if (approved.status !== 302 || code === null) return fail(`approving answered ${approved.status}${code === null ? " without a code for the client" : ""}`);
    ctx.addSecret(code);
    const exchanged = await send(ctx, "/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: REDIRECT_URI, client_id: clientId, resource: ctx.url("/mcp") }).toString(),
    });
    const doc = jsonOf(exchanged);
    for (const t of [doc?.access_token, doc?.refresh_token]) if (typeof t === "string") ctx.addSecret(t);
    if (exchanged.status !== 200 || typeof doc?.access_token !== "string") return fail(`the code exchange answered ${exchanged.status}`);
    return { ok: true, accessToken: doc.access_token, link, cookie, origin };
}

const signInReplay = {
  id: "fermata.sign-in-replay",
  title: "Given a registered client and staging's capture address, when someone signs in through the form, the Sign-in mail and the consent screen, then the client gets a code that exchanges for an access token, and the used link can't be used again (FER-0003, FU-472)",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  // The capture store must be up to read the mail. Budget: two Sign-in mails
  // per run that may send one (ctx.signInMail: the nightly, or an agent's run
  // that asks), against staging's per-address hourly limit: this shared one
  // and the attack chain's (development/live/attack/, FER-0006); a deploy's
  // run reports both as none deployed. Cadence's end-to-end check shares
  // this run's sign-in (signInOnce).
  targets: (ctx) => (ctx.signInMail === true && ctx.components?.deployed?.includes("mail-capture") ? ["fermata", "mail-capture"] : []),
  run: guarded(async (ctx) => {
    const signed = await signInOnce(ctx);
    if (!signed.ok) return fail(signed.detail);
    const { link, cookie, origin } = signed;
    const again = await ctx.http.request(link, { method: "POST", headers: { cookie, origin, "content-type": "application/x-www-form-urlencoded" }, body: APPROVE, withAccess: true });
    if (again.status !== 410 || again.header("location") !== null) return fail(`approving the used link again answered ${again.status}`);
    return pass("signed in through the form, the mail and consent; the code exchanged for a token; the used link answered 410");
  }),
};

const tokenRefused = {
  id: "fermata.token-refused",
  title: "Given a made-up authorization code and a made-up refresh token, when a registered client presents them, then each is refused with invalid_grant",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  run: guarded(async (ctx) => {
    const clientId = await clientFor(ctx);
    if (clientId === null) return fail("the live check's client could not register");
    const madeUp = `${"A".repeat(43)}:live-check:${"B".repeat(32)}`;
    const attempts = [
      ["a made-up code", { grant_type: "authorization_code", code: madeUp, code_verifier: "C".repeat(43), redirect_uri: REDIRECT_URI }],
      ["a made-up refresh token", { grant_type: "refresh_token", refresh_token: madeUp }],
    ];
    for (const [what, fields] of attempts) {
      const res = await send(ctx, "/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: clientId, resource: ctx.url("/mcp"), ...fields }).toString(),
      });
      const doc = jsonOf(res);
      if (res.status !== 400 || doc?.error !== "invalid_grant") return fail(`${what} answered ${res.status}${doc?.error === "invalid_grant" ? "" : " without invalid_grant"}`);
    }
    return pass("both answered 400 invalid_grant");
  }),
};

const INBOX_REFUSAL = "That code can't be used any more. Start again.";

/** The mailed code for a new authenticator (FER-0019, D-441): signed out, so it holds no Owner secret and makes nothing. */
const inboxCodeRefused = {
  id: "fermata.inbox-code-refused",
  title: "Given a mailed code's form posted with no session or with a session id the server never issued (FER-0019), then both get the one refusal and no setup is shown; a GET is 405",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  run: guarded(async (ctx) => {
    const path = `${GRANTS_PATH}/inbox-code`;
    for (const [what, headers] of [
      ["with no session", {}],
      ["with a forged session", { cookie: FORGED_GRANTS_COOKIE }],
    ]) {
      const res = await send(ctx, path, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", origin: new URL(ctx.url(path)).origin, ...headers },
        body: new URLSearchParams({ purpose: "authenticator", code: "ABCD-EFGH" }).toString(),
      });
      if (res.body.includes("otpauth:") || res.body.includes("Setup key")) return fail(`a code ${what} was shown a setup`);
      if (res.status !== 400 || !res.body.includes(INBOX_REFUSAL)) return fail(`a code ${what} answered ${res.status}, not the one refusal`);
    }
    const get = await send(ctx, path);
    if (get.status !== 405) return fail(`a GET answered ${get.status}`);
    return pass("400 with the one refusal, with no session and with a forged one; GET 405");
  }),
};

export const scenarios = Object.freeze([metadata, unservedPaths, authorizeRefused, signInForm, grantsPage, inboxCodeRefused, confirmPage, signInReplay, tokenRefused]);
