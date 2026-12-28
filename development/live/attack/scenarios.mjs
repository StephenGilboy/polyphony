// FER-0006's attack pass on staging (boundaries B1, B2, B4), in OPS-0003's
// record shape. The token attacks share one chain per run (attackChain): its
// own clients and its own Sign-in, never the shared one (signInOnce), because
// the chain ends its Grant on purpose and Cadence's end-to-end check runs
// later in the same run. Steps, in the order that keeps each one's evidence:
//   1. the Sign-in link opened from another browser, and with no cookie;
//   2. the consent page's headers, and approve from another origin;
//   3. approve, then the redirect's state and iss;
//   4. the code with the client's other registered redirect and with a wrong
//      verifier (the library keeps the code for these), then the real
//      exchange; the code by another client waits for step 7, since a
//      genuine code from another client ends its Grant (D-255);
//   5. the token: works at Cadence; a refresh naming another resource is
//      refused; the Grants page doesn't take it as a session;
//   6. refresh, then the same token again (the one-step grace for a lost
//      response), then a third time: refused, and the newest access and
//      refresh tokens refused on their next use (D-357, FU-730);
//   7. the code again, by its client and by another: refused.
// Every request goes through ctx.http with CI's Access pair, staging only.
// detail is status codes and fixed words only. Every link, cookie, code and
// token is registered with the report's redactor before anything else.
// Budget: one Sign-in mail a run (with fermata.sign-in-replay's, two), only
// on a nightly run. If no mail arrives (the hourly per-address limit, or a
// dispatch soon after a nightly), every chain scenario passes with a WARNING
// detail that says it didn't run, except the audience one: it is the only
// check that production refuses a staging token, so it fails and says
// production wasn't asked (FU-640). fermata.sign-in-replay, later in the
// same run, still fails if mail is really broken.
import { LiveCheckError } from "../lib/scenario.mjs";
import { REDIRECT_URI, askForSignInLink, fail, guarded, jsonOf, pass, registerClient, send } from "../fermata/scenarios.mjs";

/** The chain's second registered redirect (reserved domain, nothing is ever sent there). */
export const OTHER_REDIRECT_URI = "https://live-check.example.com/other-callback";
const ATTACK_CLIENT = "Polyphony live check (attack)";
const OTHER_CLIENT = "Polyphony live check (other client)";
const SAY = "echo.say";
const JSON_TYPE = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const FORM = { "content-type": "application/x-www-form-urlencoded" };
/** An approval from the page a Visitor sees, which never asks for the Owner's code (FER-0026). */
const APPROVE = "page=plain&decision=approve";

/** A tools/call of Echo with a bearer, the shape Cadence's end-to-end check sends. */
function echoCall(ctx, token) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: SAY, arguments: { text: "Marco" }, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "polyphony-live-checks", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } } });
  const headers = { ...JSON_TYPE, "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": SAY, authorization: `Bearer ${token}` };
  return ctx.http.request(ctx.url("/mcp"), { method: "POST", headers, body, withAccess: true });
}

/** Cadence's one refusal for a token it won't take: 401 with an invalid_token challenge. */
const refusedToken = (res) => res.status === 401 && /error="invalid_token"/.test(res.header("www-authenticate") ?? "");
const tokenForm = (ctx, fields) => send(ctx, "/oauth/token", { method: "POST", headers: FORM, body: new URLSearchParams({ resource: ctx.url("/mcp"), ...fields }).toString() });
const grantError = (res) => jsonOf(res)?.error ?? "none";
const refusedGrant = (res) => res.status === 400 && grantError(res) === "invalid_grant";
const noToken = (res) => typeof jsonOf(res)?.access_token !== "string";

/** The checks' result: every detail, failing if any check failed. */
function verdict(checks) {
  const bad = checks.filter((c) => !c.ok).map((c) => c.detail);
  return bad.length ? fail(bad.join("; ")) : pass(checks.map((c) => c.detail).join("; "));
}

const chains = new WeakMap();
/**
 * The run's one attack chain (one per ctx): { skipped } or { steps: { <name>: { ok, detail } } }.
 * takeOptions reach the capture store's reader (tests shorten its deadline); the first call's win.
 */
export function attackChain(ctx, takeOptions = {}) {
  if (!chains.has(ctx)) chains.set(ctx, runChain(ctx, takeOptions).catch(() => ({ steps: {}, broke: "a request failed" })));
  return chains.get(ctx);
}

async function runChain(ctx, takeOptions) {
  const steps = {};
  const stop = (why) => ({ steps, broke: why });
  const clientId = await registerClient(ctx, { name: ATTACK_CLIENT, redirectUris: [REDIRECT_URI, OTHER_REDIRECT_URI] });
  const otherClient = await registerClient(ctx, { name: OTHER_CLIENT });
  if (clientId === null || otherClient === null) return stop("the chain's clients could not register");

  let asked;
  try {
    asked = await askForSignInLink(ctx, clientId, takeOptions);
  } catch (e) {
    // No mail before the deadline: the hourly budget, not a fault here (fermata.sign-in-replay still checks mail).
    if (e instanceof LiveCheckError && /no Sign-in mail arrived/.test(e.message)) return { skipped: "no Sign-in mail arrived for the attack chain (the hourly mail budget may be spent)" };
    throw e;
  }
  if (!asked.ok) return stop(`the sign-in form: ${asked.detail}`);
  const { link, cookie, origin, verifier } = asked;
  const otherCookie = `__Host-fermata-sign-in=${"B".repeat(42)}A`;

  // 1. Another browser, and no cookie: no consent screen, nothing consumed.
  const others = [];
  for (const [what, headers] of [["another browser", { cookie: otherCookie }], ["no cookie", {}]]) {
    const get = await ctx.http.request(link, { headers, withAccess: true });
    const post = await ctx.http.request(link, { method: "POST", headers: { ...headers, origin, ...FORM }, body: APPROVE, withAccess: true });
    others.push({ ok: !get.body.includes('value="approve"') && get.status >= 400 && post.status >= 400 && post.header("location") === null, detail: `${what}: GET ${get.status}, approve ${post.status}${post.header("location") === null ? "" : " with a Location"}` });
  }
  steps.linkOtherBrowser = verdict(others);

  // 2. The consent page, then approve from another origin.
  const consent = await ctx.http.request(link, { headers: { cookie }, withAccess: true });
  if (consent.status !== 200 || !consent.body.includes('value="approve"')) return stop(`the link opened ${consent.status}, not the consent screen, in the browser that asked`);
  const csp = consent.header("content-security-policy") ?? "";
  const cross = await ctx.http.request(link, { method: "POST", headers: { cookie, origin: "https://attacker.example.net", ...FORM }, body: APPROVE, withAccess: true });
  steps.consentPage = verdict([
    { ok: /frame-ancestors 'none'/.test(csp), detail: /frame-ancestors 'none'/.test(csp) ? "frame-ancestors none" : "no frame-ancestors none" },
    { ok: /no-store/.test(consent.header("cache-control") ?? ""), detail: /no-store/.test(consent.header("cache-control") ?? "") ? "no-store" : "cacheable" },
    { ok: consent.body.includes("live-check.example.com"), detail: consent.body.includes("live-check.example.com") ? "redirect host shown" : "redirect host not shown" },
    // The chain's client registers itself, so the page must say nobody checked its name (FER-0014).
    { ok: consent.body.includes("chose its own name"), detail: consent.body.includes("chose its own name") ? "name said to be unchecked" : "name not said to be unchecked" },
    { ok: cross.status === 403 && cross.header("location") === null, detail: `approve from another origin ${cross.status}` },
  ]);

  // 3. Approve; the redirect carries the state and the issuer.
  const approved = await ctx.http.request(link, { method: "POST", headers: { cookie, origin, ...FORM }, body: APPROVE, withAccess: true });
  let back = null;
  try {
    back = new URL(approved.header("location") ?? "");
  } catch {
    back = null;
  }
  const code = back !== null && `${back.origin}${back.pathname}` === REDIRECT_URI ? back.searchParams.get("code") : null;
  if (approved.status !== 302 || code === null) return stop(`approving answered ${approved.status}${code === null ? " without a code" : ""}`);
  ctx.addSecret(code);
  const issOk = back.searchParams.get("iss") === ctx.url("/oauth");
  steps.mixUpIss = verdict([
    { ok: issOk, detail: issOk ? "iss is the issuer" : "iss missing or not the issuer" },
    { ok: back.searchParams.get("state") === "live-check", detail: back.searchParams.get("state") === "live-check" ? "state returned" : "state not returned" },
  ]);

  // 4. The code with the other registered redirect and with a wrong verifier: refused, the code kept; then the real exchange.
  const exchange = (fields) => tokenForm(ctx, { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: REDIRECT_URI, code_verifier: verifier, ...fields });
  const wrongRedirect = await exchange({ redirect_uri: OTHER_REDIRECT_URI });
  const wrongVerifier = await exchange({ code_verifier: "W".repeat(43) });
  const real = await exchange({});
  const doc = jsonOf(real);
  for (const t of [doc?.access_token, doc?.refresh_token]) if (typeof t === "string") ctx.addSecret(t);
  const codeChecks = [
    { ok: refusedGrant(wrongRedirect) && noToken(wrongRedirect), detail: `the other redirect: ${wrongRedirect.status} ${grantError(wrongRedirect)}` },
    { ok: refusedGrant(wrongVerifier) && noToken(wrongVerifier), detail: `a wrong verifier: ${wrongVerifier.status} ${grantError(wrongVerifier)}` },
  ];
  if (real.status !== 200 || typeof doc?.access_token !== "string" || typeof doc?.refresh_token !== "string") {
    steps.codeMisuse = verdict([...codeChecks, { ok: false, detail: `the real exchange answered ${real.status}${refusedGrant(real) ? ", code burned by an earlier attempt" : ""}` }]);
    return stop("the real exchange gave no tokens");
  }

  // 5. The token: works at Cadence; another resource is refused; Fermata's own endpoints don't take it.
  const t1 = doc.access_token;
  const works = await echoCall(ctx, t1);
  const otherResource = await tokenForm(ctx, { grant_type: "refresh_token", refresh_token: doc.refresh_token, client_id: clientId, resource: "https://resource.example.net/mcp" });
  const asBearer = await send(ctx, "/oauth/grants", { headers: { authorization: `Bearer ${t1}` } });
  const listed = asBearer.body.includes("/oauth/grants/revoke");
  const audience = [
    { ok: works.status === 200, detail: `the token at Cadence: ${works.status}` },
    { ok: otherResource.status === 400 && grantError(otherResource) === "invalid_target" && noToken(otherResource), detail: `a refresh for another resource: ${otherResource.status} ${grantError(otherResource)}` },
    { ok: !listed, detail: listed ? `the token as a bearer opened the Grants list (${asBearer.status})` : `the token as a bearer at the Grants page: ${asBearer.status}, no list` },
  ];
  // The audience scenario needs production's host (needs: production-host), so a run without it fails there; the rest of the chain goes on.
  const prod = ctx.hosts?.production ?? null;
  if (prod !== null) {
    const probe = await ctx.http.request(`https://${prod}/mcp`, { method: "POST", headers: { ...JSON_TYPE, authorization: `Bearer ${t1}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) }).catch(() => null);
    // Only Cadence's own refusal of the token counts (FU-640): no answer, a 5xx or a refusal before the token is read proves nothing.
    // Until FU-880, a production Fermata that can't read its store also gets this 401, so the check passes during that fault.
    const refused = probe !== null && refusedToken(probe);
    const said = probe === null ? "production: no answer, so the staging token wasn't checked there" : refused ? "the staging token at production: 401 invalid_token" : probe.status >= 200 && probe.status < 300 ? `production ACCEPTED the staging token: ${probe.status}` : `the staging token at production: ${probe.status}, not Cadence's 401 invalid_token`;
    audience.push({ ok: refused, detail: said });
  }
  steps.audience = verdict(audience);

  // 6. Refresh, then the same token again (the grace a lost response gets, once), then a third time: refused, and the Grant ends for every token.
  const refresh = (token) => tokenForm(ctx, { grant_type: "refresh_token", refresh_token: token, client_id: clientId });
  const r1 = doc.refresh_token;
  const once = jsonOf(await refresh(r1));
  for (const t of [once?.access_token, once?.refresh_token]) if (typeof t === "string") ctx.addSecret(t);
  const graced = typeof once?.refresh_token === "string" ? jsonOf(await refresh(r1)) : undefined;
  for (const t of [graced?.access_token, graced?.refresh_token]) if (typeof t === "string") ctx.addSecret(t);
  let newest = null;
  if (typeof graced?.access_token !== "string" || typeof graced?.refresh_token !== "string") {
    steps.refreshReuse = fail("a refresh and its one retry didn't both give new tokens");
  } else {
    newest = graced.refresh_token;
    const third = await refresh(r1);
    const after = await echoCall(ctx, graced.access_token);
    const next = await refresh(graced.refresh_token);
    steps.refreshReuse = verdict([
      { ok: refusedGrant(third) && noToken(third), detail: `the token a third time: ${third.status} ${grantError(third)}` },
      { ok: refusedToken(after), detail: `the newest access token at Cadence after: ${after.status}` },
      { ok: refusedGrant(next) && noToken(next), detail: `the newest refresh token after: ${next.status} ${grantError(next)}` },
    ]);
  }

  // 7. The code again, by its own client and by another: refused.
  const replayed = await exchange({});
  const stolen = await exchange({ client_id: otherClient });
  steps.codeMisuse = verdict([
    ...codeChecks,
    { ok: true, detail: "the real exchange: 200" },
    { ok: refusedGrant(replayed) && noToken(replayed), detail: `the code replayed: ${replayed.status} ${grantError(replayed)}` },
    { ok: refusedGrant(stolen) && noToken(stolen), detail: `the code by another client: ${stolen.status} ${grantError(stolen)}` },
  ]);

  // Last: an RFC 7009 revocation of the newest refresh token, so nothing the chain made stays live.
  if (newest !== null) await send(ctx, "/oauth/token", { method: "POST", headers: FORM, body: new URLSearchParams({ token: newest, client_id: clientId }).toString() });
  return { steps };
}

/** A scenario that reads one step of the chain. */
function step(name, key, title) {
  return {
    id: `attack.${name}`,
    title,
    boundary: name === "audience" ? "B2" : "B1",
    environments: ["staging"],
    needs: name === "audience" ? ["access", "production-host"] : ["access"],
    // Fermata, Echo and the capture store deployed, on a run that may send a Sign-in mail.
    targets: (ctx) => (ctx.signInMail === true && ["fermata", "mail-capture", "motif-echo"].every((c) => ctx.components?.deployed?.includes(c)) ? ["fermata", "cadence"] : []),
    run: guarded(async (ctx) => {
      const c = await attackChain(ctx);
      if (c.skipped !== undefined) return key === "audience" ? fail(`production wasn't asked to refuse a staging token: ${c.skipped}`) : pass(`WARNING: not run: ${c.skipped}`);
      if (c.steps[key] !== undefined) return c.steps[key];
      return fail(`not reached: ${c.broke ?? "an earlier step stopped the chain"}`);
    }),
  };
}

export const scenarios = Object.freeze([
  step("link-other-browser", "linkOtherBrowser", "Given a Sign-in link asked for in one browser, when another browser or one with no cookie opens it or approves, then it gets no consent screen and no code, and the link still works where it was asked for"),
  step("consent-page", "consentPage", "Given the consent screen, then it can't be framed or stored, it shows the redirect host and says a self-registered client chose its own name, and an approve from another origin is refused"),
  step("mix-up-iss", "mixUpIss", "Given an approved authorization, when the browser goes back to the client, then the redirect carries the state and iss equal to Fermata's issuer (RFC 9207)"),
  step("code-misuse", "codeMisuse", "Given a code, when it is sent with the client's other registered redirect, with a wrong verifier, again after it was exchanged, or by another client, then each is refused with invalid_grant and no token"),
  step("audience", "audience", "Given a staging access token, when it is used at Cadence it works; when a refresh names another resource it is refused with invalid_target; the Grants page doesn't take it as a session; production's /mcp refuses it"),
  step("refresh-reuse", "refreshReuse", "Given a refresh token used once and retried once (a lost response), when its client presents it a third time, then it is refused and the Grant's newest access and refresh tokens are refused on their next use (D-357, FU-725, FU-730)"),
]);
