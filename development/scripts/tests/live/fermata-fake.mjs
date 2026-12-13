// A fake honest Fermata for the live checks' unit tests (FER-0004, FER-0003
// PR 6): what each of Fermata's live scenarios expects from staging's real
// Fermata, behind no Access (the caller puts its own fake Access in front).
// `bad` names one way to misbehave (development/scripts/tests/live/
// fermata.test.mjs lists them). Every body and header carries `mark`, so a
// test can show no scenario's detail repeats one.
import { PUBLIC_SCOPES } from "../../../live/fermata/scenarios.mjs";

const FORM = '<form method="post"><input id="email" name="email" type="email"><div class="cf-turnstile" data-sitekey="k"></div></form>';

// FER-0005: the Grants page's email form (the grants Turnstile action).
const GRANTS_FORM = '<form method="post" action="/oauth/grants"><input id="email" name="email" type="email"><div class="cf-turnstile" data-sitekey="k" data-action="grants"></div></form>';

/** The fake Fermata on `host`: (Request) -> Response. */
export function honestFermata({ host, bad = null, mark = "body-or-header-secret-text" }) {
  const ORIGIN = `https://${host}`;
  const ISSUER = `${ORIGIN}/oauth`;
  const HOST = host;
  const SECRET_MARK = mark;
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-mark": SECRET_MARK, ...headers } });
  const clients = new Map();
  // The sign-in replay (FER-0003 PR 5): mailed links, their requests, and issued codes; the take stands in for the capture store.
  const mailbox = [];
  const links = new Map();
  const codes = new Map();
  // CAD-0003 PR 3: the access tokens it issued, for a fake Cadence's TokenAuthority to look up.
  const issued = new Set();
  const tok = (c) => c.repeat(43);
  const handler = async (req) => {
    const url = new URL(req.url);
    const p = url.pathname;
    if (p === "/.well-known/oauth-authorization-server/oauth") {
      const doc = {
        issuer: bad === "issuer" ? `${ORIGIN}/oauth/` : ISSUER,
        authorization_endpoint: `${ORIGIN}/oauth/authorize`,
        token_endpoint: bad === "http-url" ? `http://${HOST}/oauth/token` : `${ORIGIN}/oauth/token`,
        registration_endpoint: `${ORIGIN}/oauth/register`,
        response_types_supported: ["code"],
        code_challenge_methods_supported: bad === "plain" ? ["plain", "S256"] : ["S256"],
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
        scopes_supported: bad === "private-scope" ? [...PUBLIC_SCOPES, "fugue:write", "offline_access"] : [...PUBLIC_SCOPES, "offline_access"],
      };
      return json(200, doc);
    }
    if (p === "/oauth/register" && req.method === "POST") {
      const body = await req.json();
      const id = `client-${clients.size + 1}`;
      clients.set(id, body);
      return json(201, { client_id: id, ...body });
    }
    if (p === "/_mail-capture/take" && req.method === "POST") {
      const messages = mailbox.splice(0).map((l) => ({ links: [l] }));
      return json(200, { messages });
    }
    if (p.startsWith("/oauth/link/")) {
      const l = links.get(p.slice("/oauth/link/".length));
      const sameBrowser = l !== undefined && (req.headers.get("cookie") ?? "") === l.cookie;
      if (!sameBrowser) return new Response("start again", { status: 404 });
      if (req.method === "GET") return new Response(l.used ? "used" : '<button name="decision" value="approve">', { status: l.used ? 410 : 200, headers: { "content-type": "text/html" } });
      if (l.used && bad !== "replay-reusable") return new Response("used", { status: 410 });
      l.used = true;
      const code = `${tok("C")}:${SECRET_MARK}`;
      codes.set(code, l.query);
      const back = new URL(l.query.get("redirect_uri"));
      back.searchParams.set("code", code);
      back.searchParams.set("state", l.query.get("state"));
      back.searchParams.set("iss", ISSUER);
      return new Response(null, { status: 302, headers: { location: back.toString() } });
    }
    if (p === "/oauth/grants") {
      if (bad === "grants-no-form") return new Response("Signing in isn't available.\n", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
      const forged = (req.headers.get("cookie") ?? "").includes("__Host-fermata-grants=");
      const body = bad === "grants-list" && forged ? `${GRANTS_FORM}<form action="/oauth/grants/revoke">` : GRANTS_FORM;
      return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com", "x-mark": SECRET_MARK } });
    }
    if (p === "/oauth/grants/revoke") return new Response(null, { status: bad === "grants-revoke-get" ? 303 : 405, headers: bad === "grants-revoke-get" ? { location: "/oauth/grants" } : { allow: "POST" } });
    if (p === "/oauth/authorize" && req.method === "POST") {
      const form = new URLSearchParams(await req.text());
      if (req.headers.get("origin") !== ORIGIN || form.get("cf-turnstile-response") !== "XXXX.DUMMY.TOKEN.XXXX") return new Response("refused", { status: 400 });
      const cookie = `__Host-fermata-sign-in=${tok("K")}`;
      const token = `${tok("L").slice(0, 40)}${SECRET_MARK.length}`.padEnd(43, "x");
      links.set(token, { query: url.searchParams, cookie, used: false });
      if (form.get("email") === `capture@${HOST}` && bad !== "replay-no-mail") mailbox.push(`${ORIGIN}/oauth/link/${token}`);
      return new Response("Check your inbox", { status: 200, headers: { "set-cookie": `${cookie}; Max-Age=420; Secure; HttpOnly; SameSite=Lax; Path=/` } });
    }
    if (p === "/oauth/authorize") {
      const q = url.searchParams;
      const client = clients.get(q.get("client_id") ?? "");
      const validRedirect = client !== undefined && client.redirect_uris.includes(q.get("redirect_uri"));
      if (bad === "authorize-location" && !validRedirect) return new Response(SECRET_MARK, { status: 302, headers: { location: `https://attacker.example.net/?${SECRET_MARK}` } });
      if (!validRedirect) return new Response("This authorization request can't be completed.\n", { status: 400, headers: { "content-type": "text/plain" } });
      if (q.get("code_challenge_method") !== "S256" || !q.get("code_challenge")) {
        const back = new URL(q.get("redirect_uri"));
        back.searchParams.set("error", "invalid_request");
        if (q.get("state")) back.searchParams.set("state", q.get("state"));
        back.searchParams.set("iss", ISSUER);
        return new Response(null, { status: 302, headers: { location: back.toString() } });
      }
      if (bad === "code-issued") {
        const back = new URL(q.get("redirect_uri"));
        back.searchParams.set("code", `${SECRET_MARK}:g:s`);
        back.searchParams.set("iss", ISSUER);
        return new Response(null, { status: 302, headers: { location: back.toString() } });
      }
      if (bad === "no-form") return new Response("Signing in isn't available.\n", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
      const csp = bad === "no-turnstile-csp" ? "default-src 'none'" : "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com";
      return new Response(FORM, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": csp, "x-mark": SECRET_MARK } });
    }
    if (p === "/oauth/token" && req.method === "POST") {
      const form = new URLSearchParams(await req.text());
      if (!clients.has(form.get("client_id") ?? "")) return json(401, { error: "invalid_client", error_description: SECRET_MARK });
      if (bad === "token-accepted") return json(200, { access_token: `${SECRET_MARK}:a:b`, token_type: "bearer", expires_in: 60 });
      const q = codes.get(form.get("code") ?? "");
      if (q !== undefined && bad !== "replay-code-refused") {
        const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(form.get("code_verifier") ?? ""))).toString("base64url");
        if (form.get("grant_type") === "authorization_code" && challenge === q.get("code_challenge") && form.get("redirect_uri") === q.get("redirect_uri")) {
          codes.delete(form.get("code"));
          issued.add(`${SECRET_MARK}:at`);
          return json(200, { access_token: `${SECRET_MARK}:at`, refresh_token: `${SECRET_MARK}:rt`, token_type: "bearer", expires_in: 60 });
        }
      }
      return json(400, { error: "invalid_grant", error_description: `${SECRET_MARK} not valid` });
    }
    if (bad === "oidc-path" && p === "/.well-known/openid-configuration") return json(200, { issuer: ISSUER });
    if (bad === "case-token" && p === "/OAUTH/token") return json(200, { access_token: `${SECRET_MARK}:a:b`, token_type: "bearer" });
    return json(404, { error: "not_found" });
  };
  // A capture store in front of this Fermata (the fake staging world's) takes the mailed links from here.
  handler.mailed = () => mailbox.splice(0);
  // What validateToken would answer: only a token this Fermata issued, exactly.
  handler.validates = (token) => issued.has(token);
  return handler;
}
