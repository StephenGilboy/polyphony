// A fake honest Fermata for the live checks' unit tests (FER-0004, FER-0003
// PR 6): what each of Fermata's live scenarios expects from staging's real
// Fermata, behind no Access (the caller puts its own fake Access in front).
// `bad` names one way to misbehave (development/scripts/tests/live/
// fermata.test.mjs lists them). Every body and header carries `mark`, so a
// test can show no scenario's detail repeats one.
import { PUBLIC_SCOPES } from "../../../live/fermata/scenarios.mjs";

const FORM = '<form method="post"><input id="email" name="email" type="email"><div class="cf-turnstile" data-sitekey="k"></div></form>';

/** The fake Fermata on `host`: (Request) -> Response. */
export function honestFermata({ host, bad = null, mark = "body-or-header-secret-text" }) {
  const ORIGIN = `https://${host}`;
  const ISSUER = `${ORIGIN}/oauth`;
  const HOST = host;
  const SECRET_MARK = mark;
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-mark": SECRET_MARK, ...headers } });
  const clients = new Map();
  return async (req) => {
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
      return json(400, { error: "invalid_grant", error_description: `${SECRET_MARK} not valid` });
    }
    if (bad === "oidc-path" && p === "/.well-known/openid-configuration") return json(200, { issuer: ISSUER });
    return json(404, { error: "not_found" });
  };
}
