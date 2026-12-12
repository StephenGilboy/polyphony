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
// Nothing here imports anything but node: modules and this folder: no test
// sign-in or test key enters the process holding CI's Access pair.

/** Counterpoint's Public scopes (crates/counterpoint/src/policy/table.rs; the unit test pins them). */
export const PUBLIC_SCOPES = Object.freeze(["antiphon:send", "arpeggio:read", "echo:read", "fugue:read", "fugue:respond"]);

const METADATA_PATH = "/.well-known/oauth-authorization-server/oauth";
const UNSERVED = Object.freeze([
  "/.well-known/openid-configuration",
  "/.well-known/openid-configuration/oauth",
  "/oauth/.well-known/openid-configuration",
  "/oauth/",
  "/oauthx",
  "/OAUTH/token",
]);
// The live check's DCR client: a fixed name and redirect URI on a reserved
// domain, so nothing is ever sent anywhere. The library expires an unused
// registration after 90 days (FER-0004 plan, Changes during build 3).
const CLIENT_NAME = "Polyphony live check";
const REDIRECT_URI = "https://live-check.example.com/callback";
// Fermata's sign-in seam's fixed answer until FER-0003 (src/shell/oauth/sign_in/index.ts).
/** Fermata's bound on a client id (MAX_CHARS.client_id in src/domain/audit/audit.ts; the unit test pins it). */
export const MAX_CLIENT_ID_CHARS = 128;

/** One request through the runner's http, always with CI's Access pair (staging only). */
const send = (ctx, path, { method = "GET", headers = {}, body } = {}) => ctx.http.request(ctx.url(path), { method, headers, ...(body === undefined ? {} : { body }), withAccess: true });
const pass = (detail) => ({ ok: true, detail });
const fail = (detail) => ({ ok: false, detail });

/** Runs a scenario's body; a request that throws is a failure in fixed words (its message can carry a URL). */
function guarded(body) {
  return async (ctx) => {
    try {
      return await body(ctx);
    } catch {
      return fail("a request failed");
    }
  };
}

function jsonOf(res) {
  try {
    return JSON.parse(res.body);
  } catch {
    return undefined;
  }
}

const registered = new WeakMap();
/** A DCR client for this run (one per ctx), or null. */
async function clientFor(ctx) {
  if (!registered.has(ctx)) {
    registered.set(
      ctx,
      (async () => {
        const res = await send(ctx, "/oauth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ client_name: CLIENT_NAME, redirect_uris: [REDIRECT_URI], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
        });
        const doc = res.status === 201 ? jsonOf(res) : undefined;
        return typeof doc?.client_id === "string" ? doc.client_id : null;
      })(),
    );
  }
  return registered.get(ctx);
}

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function s256() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

/** The path and query of an authorization request. */
function authorizePath(ctx, { clientId, redirectUri = REDIRECT_URI, challenge = null }) {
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
    if (doc.issuer !== issuer || !text.includes(`"issuer":${JSON.stringify(issuer)}`)) return fail("issuer is not the configured one");
    const urls = Object.values(doc).filter((v) => typeof v === "string" && /^[a-z][a-z0-9+.-]*:\/\//i.test(v));
    if (urls.some((u) => !u.startsWith("https://"))) return fail("a URL in the metadata is not https");
    const methods = doc.code_challenge_methods_supported;
    if (!Array.isArray(methods) || methods.length !== 1 || methods[0] !== "S256") return fail("PKCE methods are not exactly S256");
    if (doc.client_id_metadata_document_supported !== true) return fail("CIMD is not advertised");
    if (doc.authorization_response_iss_parameter_supported !== true) return fail("iss is not advertised");
    const allowed = new Set([...PUBLIC_SCOPES, "offline_access"]);
    const scopes = doc.scopes_supported;
    if (!Array.isArray(scopes) || scopes.some((s) => !allowed.has(s))) return fail("a scope outside the Public set is listed");
    return pass(`200; issuer, ${urls.length} https URLs, S256, CIMD, iss and Public scopes as configured`);
  }),
};

const unservedPaths = {
  id: "fermata.unserved-paths",
  title: "Given paths under Fermata's routes that it doesn't serve (OpenID discovery, /oauth/, /oauthx, /OAUTH/token), when they are requested, then each is 404 and never a redirect",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  run: guarded(async (ctx) => {
    for (const [i, path] of UNSERVED.entries()) {
      const res = await send(ctx, path);
      if (res.status !== 404 || res.header("location") !== null) return fail(`unserved path ${i + 1} of ${UNSERVED.length} answered ${res.status}`);
    }
    return pass(`${UNSERVED.length} unserved paths answered 404`);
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

export const scenarios = Object.freeze([metadata, unservedPaths, authorizeRefused, signInForm, tokenRefused]);
