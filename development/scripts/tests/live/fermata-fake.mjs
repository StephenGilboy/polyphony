// A fake honest Fermata for the live checks' unit tests (FER-0004, FER-0003
// PR 6): what each of Fermata's live scenarios expects from staging's real
// Fermata, behind no Access (the caller puts its own fake Access in front).
// `bad` names one way to misbehave (development/scripts/tests/live/
// fermata.test.mjs lists them); FER-0006 adds what the attack chain
// (development/live/attack/) expects of an honest one. Every body and header carries `mark`, so a
// test can show no scenario's detail repeats one.

const FORM = '<form method="post"><input id="email" name="email" type="email"><div class="cf-turnstile" data-sitekey="k"></div></form>';

// FER-0005: the Grants page's email form (the grants Turnstile action).
const GRANTS_FORM = '<form method="post" action="/oauth/grants"><input id="email" name="email" type="email"><div class="cf-turnstile" data-sitekey="k" data-action="grants"></div></form>';

/** The fake Fermata on `host`: (Request) -> Response. */
export function honestFermata({ host, bad = null, mark = "body-or-header-secret-text", scopes = ["cadence:read", "echo:read", "tonic:read"] }) {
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
  // CAD-0003 PR 3: the access tokens it issued (each to its Grant), for a fake Cadence's TokenAuthority to look up.
  const issued = new Map();
  // FER-0006: each Grant's refresh tokens (current, previous, retired); a retired one presented ends the Grant.
  const grants = [];
  let rotations = 0;
  // FER-0006 (attack.limits): the OAuth endpoints' per-network limit, a number no scenario sees; and the Sign-in mails made.
  const LIMIT = 90;
  const counts = new Map();
  const limited = (endpoint) => {
    counts.set(endpoint, (counts.get(endpoint) ?? 0) + 1);
    return counts.get(endpoint) > LIMIT ? json(429, { error: "rate_limited" }, { "retry-after": "60" }) : null;
  };
  let signInMails = 0;
  const safeRedirect = (u) => {
    if (typeof u !== "string" || u.includes("#")) return false;
    try {
      return new URL(u).protocol === "https:";
    } catch {
      return false;
    }
  };
  const issue = (g) => {
    const n = rotations === 0 ? "" : String(rotations);
    rotations += 1;
    const at = `${SECRET_MARK}:at${n}`;
    const rt = `${SECRET_MARK}:rt${n}`;
    issued.set(at, g);
    if (g.previous !== null) g.retired.add(g.previous);
    g.previous = g.current;
    g.current = rt;
    return { access_token: at, refresh_token: rt, token_type: "bearer", expires_in: 60 };
  };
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
        client_id_metadata_document_supported: bad !== "no-cimd",
        authorization_response_iss_parameter_supported: bad !== "no-iss",
        // Staging offers its deployed Motifs' Public scopes, by default Echo's and Tonic's (D-379), and Cadence's own (D-433); "dormant-scope" offers one of a Motif not deployed.
        scopes_supported: bad === "private-scope" ? [...scopes, "fugue:write", "offline_access"] : bad === "dormant-scope" ? ["antiphon:send", ...scopes, "offline_access"] : [...scopes, "offline_access"],
      };
      return json(200, doc);
    }
    if (p === "/oauth/register" && req.method === "POST") {
      const over = limited("register");
      if (over !== null) return over;
      const raw = await req.text();
      if (raw.length > 1_048_576) return json(413, { error: "invalid_request" });
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return json(400, { error: "invalid_client_metadata" });
      }
      if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0 || !body.redirect_uris.every(safeRedirect)) return json(400, { error: "invalid_redirect_uri" });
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
      // FER-0006 (attack.consent-page): an approve from another origin is refused before anything else.
      const fromOrigin = req.headers.get("origin");
      if (req.method === "POST" && fromOrigin !== null && fromOrigin !== ORIGIN) return new Response("Cross-site requests are refused.\n", { status: 403 });
      const sameBrowser = l !== undefined && (req.headers.get("cookie") ?? "") === l.cookie;
      if (!sameBrowser) return new Response("start again", { status: 404 });
      const consentHeaders = { "content-type": "text/html", "cache-control": "no-store", "content-security-policy": "default-src 'none'; frame-ancestors 'none'" };
      if (req.method === "GET") return new Response(l.used ? "used" : `<p>${new URL(l.query.get("redirect_uri")).host}</p><p>This app chose its own name, and nobody has checked it.</p>${bad === "consent-asks-visitor" ? '<input name="code" autocomplete="one-time-code">' : ""}<button name="decision" value="approve">`, { status: l.used ? 410 : 200, headers: consentHeaders });
      if (l.used && bad !== "replay-reusable") return new Response("used", { status: 410 });
      // FER-0026: an approval says which page it came from, and this Visitor's page asks for no code.
      if (new URLSearchParams(await req.text()).get("page") !== "plain") return new Response("This page has changed.", { status: 409, headers: consentHeaders });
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
    if (p === "/oauth/grants/inbox-code") {
      // FER-0019: signed out, every same-origin post gets the one refusal.
      if (req.method !== "POST") return new Response(null, { status: bad === "inbox-get" ? 200 : 405, headers: { allow: "POST" } });
      if (bad === "inbox-setup") return new Response(`Setup key: <code>${SECRET_MARK}</code>`, { status: 200, headers: { "content-type": "text/html" } });
      if (bad === "inbox-redirect") return new Response(null, { status: 303, headers: { location: "/oauth/grants" } });
      return new Response("<p>That code can't be used any more. Start again.</p>", { status: 400, headers: { "content-type": "text/html", "x-mark": SECRET_MARK } });
    }
    if (p === "/oauth/confirm") {
      // FER-0013: no Owner session is ever live here, so every same-origin request gets the one signed-out page.
      if (bad === "confirm-closed") return json(404, { error: "not_found" });
      if (req.method === "POST" && req.headers.get("origin") !== ORIGIN && bad !== "confirm-cross-site") return new Response("Cross-site requests are refused.\n", { status: 403 });
      const forged = (req.headers.get("cookie") ?? "").includes("__Host-fermata-owner=");
      const field = (bad === "confirm-asks-code" && !forged) || (bad === "confirm-forged" && forged) ? '<input name="code">' : "";
      return new Response(`<p>You are not signed in here.</p><a href="/oauth/grants">Sign in</a>${field}`, { status: req.method === "POST" ? 403 : 200, headers: { "content-type": "text/html; charset=utf-8", "x-mark": SECRET_MARK } });
    }
    if (p === "/oauth/owner-grant") {
      // FER-0006 (attack.owner-step-forged): no hold is ever live here; every same-origin post gets the one ended answer.
      if (req.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });
      if (req.headers.get("origin") !== ORIGIN) return new Response("Cross-site requests are refused.\n", { status: 403 });
      return new Response("Request ended", { status: 410, headers: { "content-type": "text/html", "set-cookie": "__Host-fermata-owner-grant=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/" } });
    }
    if (p === "/oauth/authorize") {
      const over = limited("authorize");
      if (over !== null) return over;
    }
    if (p === "/oauth/authorize" && req.method === "POST") {
      const form = new URLSearchParams(await req.text());
      if (req.headers.get("origin") !== ORIGIN || form.get("cf-turnstile-response") !== "XXXX.DUMMY.TOKEN.XXXX") return new Response("refused", { status: 400 });
      const cookie = `__Host-fermata-sign-in=${tok("K")}`;
      const token = `${tok("L").slice(0, 40)}${SECRET_MARK.length}`.padEnd(43, "x");
      links.set(token, { query: url.searchParams, cookie, used: false });
      if (form.get("email") === `capture@${HOST}` && bad !== "replay-no-mail") {
        signInMails += 1;
        mailbox.push(`${ORIGIN}/oauth/link/${token}`);
      }
      return new Response("Check your inbox", { status: 200, headers: { "set-cookie": `${cookie}; Max-Age=420; Secure; HttpOnly; SameSite=Lax; Path=/` } });
    }
    if (p === "/oauth/authorize") {
      const q = url.searchParams;
      const client = clients.get(q.get("client_id") ?? "");
      const validRedirect = client !== undefined && client.redirect_uris.includes(q.get("redirect_uri"));
      if (bad === "authorize-location" && !validRedirect) return new Response(SECRET_MARK, { status: 302, headers: { location: `https://attacker.example.net/?${SECRET_MARK}` } });
      if (!validRedirect) return new Response("This authorization request can't be completed.\n", { status: 400, headers: { "content-type": "text/plain" } });
      // FER-0006 (attack.open-redirect): errors after the redirect is validated go back to it.
      const after = q.get("response_type") !== "code" ? "unsupported_response_type" : q.get("resource") !== null && q.get("resource") !== `${ORIGIN}/mcp` ? "invalid_target" : null;
      if (after !== null) {
        const back = new URL(q.get("redirect_uri"));
        back.searchParams.set("error", after);
        back.searchParams.set("iss", ISSUER);
        return new Response(null, { status: 302, headers: { location: back.toString() } });
      }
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
      // RFC 7009 revocation (FER-0006's chain ends with one): the Grant ends.
      if (form.get("grant_type") === null && form.get("token") !== null) {
        for (const g of grants) if (g.current === form.get("token")) g.ended = true;
        return new Response(null, { status: 200 });
      }
      if (!clients.has(form.get("client_id") ?? "")) return json(401, { error: "invalid_client", error_description: SECRET_MARK });
      if (bad === "token-accepted") return json(200, { access_token: `${SECRET_MARK}:a:b`, token_type: "bearer", expires_in: 60 });
      const q = codes.get(form.get("code") ?? "");
      if (q !== undefined && bad !== "replay-code-refused") {
        const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(form.get("code_verifier") ?? ""))).toString("base64url");
        if (form.get("grant_type") === "authorization_code" && challenge === q.get("code_challenge") && form.get("redirect_uri") === q.get("redirect_uri")) {
          codes.delete(form.get("code"));
          const g = { current: null, previous: null, retired: new Set(), ended: false };
          grants.push(g);
          return json(200, issue(g));
        }
      }
      if (form.get("grant_type") === "refresh_token") {
        const t = form.get("refresh_token") ?? "";
        const g = grants.find((x) => x.current === t || x.previous === t || x.retired.has(t));
        if (g !== undefined && !g.ended) {
          if (form.get("resource") !== null && form.get("resource") !== `${ORIGIN}/mcp`) return json(400, { error: "invalid_target" });
          if (!g.retired.has(t)) return json(200, issue(g));
          g.ended = true;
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
  handler.signInMails = () => signInMails;
  handler.validates = (token) => issued.has(token) && !issued.get(token).ended;
  return handler;
}
