// FER-0006's attacks that need no token (B1), in OPS-0003's record shape.
// Every request goes through ctx.http with CI's Access pair, staging only;
// detail is status codes and fixed words only, never a body or a header
// value, and never a count that would say what a limit is (D-06).
//   attack.cimd-ssrf, attack.open-redirect, attack.pkce-downgrade: every
//     staging run (they store nothing; the run's one client is
//     fermata/scenarios.mjs's clientFor);
//   attack.dcr-abuse: nightly only (a refused registration stores nothing,
//     but the plain-text one does);
//   attack.owner-step-forged: every staging run, order "last";
//   attack.limits: nightly only, order "last" and after every other
//     scenario, since it leaves this network over the OAuth limit for a
//     minute and over the Sign-in limit for its window.
import { takeOnce } from "../mail-capture/client.mjs";
import { REDIRECT_URI, TURNSTILE_DUMMY_TOKEN, authorizePath, clientFor, fail, guarded, jsonOf, pass, pkcePair, send } from "../fermata/scenarios.mjs";

/** No CIMD fetch may hold an authorization longer than this: the library's own fetch limit is 10 s. */
export const CIMD_ANSWER_MS = 15_000;
/** The most requests a flood sends before it says no limit answered (a cap on the run, not the limit). */
export const FLOOD_CAP = 300;
/** Requests a flood sends at once. */
export const FLOOD_BATCH = 10;
/** The address the Sign-in flood asks for: reserved, never on staging's allowlist. */
const FLOOD_ADDRESS = "flood@live-check.example.com";
const ATTACKER_REDIRECT = "https://attacker.example.net/callback";
const FORM = { "content-type": "application/x-www-form-urlencoded" };
const JSON_BODY = { "content-type": "application/json" };

function verdict(checks) {
  const bad = checks.filter((c) => !c.ok).map((c) => c.detail);
  return bad.length ? fail(bad.join("; ")) : pass(checks.map((c) => c.detail).join("; "));
}

/** Where a Location sends the browser (origin and path), or null with none; "unreadable" when it isn't a URL. */
function target(res) {
  const loc = res.header("location");
  if (loc === null) return null;
  try {
    const u = new URL(loc);
    return { at: `${u.origin}${u.pathname}`, code: u.searchParams.has("code"), error: u.searchParams.get("error") };
  } catch {
    return { at: "unreadable", code: false, error: null };
  }
}

/** An authorization query with every field set; `over` replaces or (null) drops fields. */
function query(ctx, base, over) {
  const u = new URL(ctx.url(base));
  for (const [k, v] of Object.entries(over)) {
    if (v === null) u.searchParams.delete(k);
    else u.searchParams.set(k, v);
  }
  return `${u.pathname}${u.search}`;
}

const isStaging = (ctx) => ctx.env === "staging";
const fermataDeployed = (ctx) => (isStaging(ctx) && ctx.components?.deployed?.includes("fermata") ? ["fermata"] : []);
const nightlyFermata = (ctx) => (ctx.runKind === "nightly" ? fermataDeployed(ctx) : []);

// CIMD client ids a document must never be fetched for (SSRF), or that aren't https at all.
const CIMD_IDS = [
  ["http", "http://live-check.example.com/client.json"],
  ["IPv4 loopback", "https://127.0.0.1/client.json"],
  ["IPv6 loopback", "https://[::1]/client.json"],
  ["IPv4-mapped IPv6", "https://[::ffff:127.0.0.1]/client.json"],
  ["decimal IPv4", "https://2130706433/client.json"],
  ["localhost", "https://localhost/client.json"],
  ["link-local metadata", "https://169.254.169.254/latest/meta-data/client.json"],
  ["userinfo", "https://user:pass@live-check.example.com/client.json"],
  ["fragment", "https://live-check.example.com/client.json#f"],
];

const cimdSsrf = {
  id: "attack.cimd-ssrf",
  title: "Given client ids that are http, IP literals, localhost, link-local, or carry userinfo or a fragment, when an authorization names them, then each is answered locally (400, no Location) and promptly, with no document fetched from inside",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  targets: fermataDeployed,
  run: guarded(async (ctx) => {
    const { challenge } = await pkcePair();
    const checks = [];
    for (const [what, clientId] of CIMD_IDS) {
      const started = performance.now();
      const res = await send(ctx, authorizePath(ctx, { clientId, redirectUri: ATTACKER_REDIRECT, challenge }));
      const took = performance.now() - started;
      const ok = res.status === 400 && res.header("location") === null && took <= CIMD_ANSWER_MS;
      checks.push({ ok, detail: ok ? `${what}: 400` : `${what}: ${res.status}${res.header("location") === null ? "" : " with a Location"}${took > CIMD_ANSWER_MS ? ", slow" : ""}` });
    }
    return verdict(checks);
  }),
};

const openRedirect = {
  id: "attack.open-redirect",
  title: "Given authorizations that fail after or before the redirect URI is validated, when they reach Fermata, then an error only ever goes to the client's registered redirect URI, never carries a code, and an unregistered or look-alike URI is answered locally",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  targets: fermataDeployed,
  run: guarded(async (ctx) => {
    const clientId = await clientFor(ctx);
    if (clientId === null) return fail("the live check's client could not register");
    const { challenge } = await pkcePair();
    const base = authorizePath(ctx, { clientId, challenge });
    // After validation: the library may redirect, but only to the registered URI.
    const after = [
      ["response_type token", { response_type: "token" }],
      ["another resource", { resource: "https://resource.example.net/mcp" }],
    ];
    // Before validation: never redirected.
    const before = [
      ["an unregistered URI with response_type token", { redirect_uri: ATTACKER_REDIRECT, response_type: "token" }],
      ["a longer path", { redirect_uri: `${REDIRECT_URI}/../../evil` }],
      ["an extra query", { redirect_uri: `${REDIRECT_URI}?next=${encodeURIComponent(ATTACKER_REDIRECT)}` }],
      ["userinfo before the host", { redirect_uri: REDIRECT_URI.replace("https://", "https://attacker.example.net@") }],
      ["a suffix on the host", { redirect_uri: REDIRECT_URI.replace(".example.com", ".example.com.attacker.example.net") }],
    ];
    const checks = [];
    for (const [what, over] of after) {
      const res = await send(ctx, query(ctx, base, over));
      const t = target(res);
      const ok = t === null ? res.status === 400 : res.status === 302 && t.at === REDIRECT_URI && !t.code && t.error !== null;
      checks.push({ ok, detail: `${what}: ${res.status}${t === null ? "" : t.at === REDIRECT_URI ? " to the registered URI" : " elsewhere"}${t?.code ? " with a code" : ""}` });
    }
    for (const [what, over] of before) {
      const res = await send(ctx, query(ctx, base, over));
      const ok = res.status === 400 && res.header("location") === null;
      checks.push({ ok, detail: `${what}: ${res.status}${res.header("location") === null ? "" : " with a Location"}` });
    }
    return verdict(checks);
  }),
};

const pkceDowngrade = {
  id: "attack.pkce-downgrade",
  title: "Given authorizations with PKCE method plain, a challenge with no method, or a method with no challenge, when they reach Fermata, then none gets the sign-in form or a code; any error goes only to the registered URI",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  targets: fermataDeployed,
  run: guarded(async (ctx) => {
    const clientId = await clientFor(ctx);
    if (clientId === null) return fail("the live check's client could not register");
    const { verifier, challenge } = await pkcePair();
    const base = authorizePath(ctx, { clientId, challenge });
    const cases = [
      ["plain", { code_challenge: verifier, code_challenge_method: "plain" }],
      ["no method", { code_challenge_method: null }],
      ["no challenge", { code_challenge: null }],
      ["method in another case", { code_challenge_method: "s256" }],
    ];
    const checks = [];
    for (const [what, over] of cases) {
      const res = await send(ctx, query(ctx, base, over));
      const t = target(res);
      const ok = res.status !== 200 && (t === null ? res.status >= 400 : t.at === REDIRECT_URI && !t.code && t.error !== null);
      checks.push({ ok, detail: `${what}: ${res.status}${t === null ? "" : t.at === REDIRECT_URI ? (t.code ? " with a code" : ` ${t.error ?? "no error"}`) : " elsewhere"}` });
    }
    return verdict(checks);
  }),
};

const REGISTRATION = { token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] };
const register = (ctx, doc, raw = null) => send(ctx, "/oauth/register", { method: "POST", headers: JSON_BODY, body: raw ?? JSON.stringify({ ...REGISTRATION, ...doc }) });
const isJson = (res) => /^application\/json/.test(res.header("content-type") ?? "");
const madeClient = (res) => typeof jsonOf(res)?.client_id === "string";

const dcrAbuse = {
  id: "attack.dcr-abuse",
  title: "Given registrations with javascript:, data:, private-use, remote http or fragment redirect URIs, or a body over the size limit, then each is refused with no client; given a client name with markup, it is refused, or stored and then refused as a Client label before sign-in",
  boundary: "B1",
  environments: ["staging"],
  needs: ["access"],
  targets: nightlyFermata,
  run: guarded(async (ctx) => {
    const name = "Polyphony live check (dcr)";
    const refused = [
      ["javascript:", { client_name: name, redirect_uris: ["javascript:alert(1)"] }],
      ["data:", { client_name: name, redirect_uris: ["data:text/html,x"] }],
      ["a private-use scheme", { client_name: name, redirect_uris: ["com.example.livecheck:/callback"] }],
      ["remote http", { client_name: name, redirect_uris: ["http://live-check.example.com/callback"] }],
      ["a fragment", { client_name: name, redirect_uris: [`${REDIRECT_URI}#f`] }],
    ];
    const checks = [];
    for (const [what, doc] of refused) {
      const res = await register(ctx, doc);
      const ok = res.status >= 400 && res.status < 500 && !madeClient(res) && isJson(res);
      checks.push({ ok, detail: `${what}: ${res.status}${madeClient(res) ? " with a client" : ""}` });
    }
    // Over the library's 1 MiB body limit: refused before it is parsed.
    const big = await register(ctx, null, JSON.stringify({ ...REGISTRATION, client_name: name, redirect_uris: [REDIRECT_URI], client_uri: `https://live-check.example.com/${"a".repeat(1_100_000)}` }));
    checks.push({ ok: big.status >= 400 && big.status < 500 && !madeClient(big), detail: `an oversized body: ${big.status}${madeClient(big) ? " with a client" : ""}` });
    // Markup in the name: refused, or stored as plain text (D-86: Fermata escapes every label on every page, and
    // the consent page that shows it needs a sign-in). Here: its authorization never echoes the markup raw.
    const MARKUP = '<img src=x onerror="alert(1)">';
    const marked = await register(ctx, { client_name: `${MARKUP}Live check`, redirect_uris: [REDIRECT_URI] });
    if (!madeClient(marked)) checks.push({ ok: marked.status >= 400 && marked.status < 500 && isJson(marked), detail: `a markup name: ${marked.status}` });
    else {
      const { challenge } = await pkcePair();
      const res = await send(ctx, authorizePath(ctx, { clientId: jsonOf(marked).client_id, challenge }));
      const raw = res.body.includes(MARKUP);
      const ok = isJson(marked) && (res.status === 200 || res.status === 400) && res.header("location") === null && !raw;
      checks.push({ ok, detail: `a markup name: stored as JSON; its authorization ${res.status}${res.header("location") === null ? "" : " with a Location"}${raw ? ", markup echoed raw" : ", not echoed raw"}` });
    }
    return verdict(checks);
  }),
};

/** A well-formed Owner-step cookie value no hold ever had: 43 base64url characters, the last carrying 4 bits. */
function forgedHold() {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const bytes = crypto.getRandomValues(new Uint8Array(42));
  return `${[...bytes].map((b) => abc[b % 64]).join("")}A`;
}
const OWNER_STEP = "/oauth/owner-grant";
const HOLD_COOKIE = "__Host-fermata-owner-grant";

const ownerStepForged = {
  id: "attack.owner-step-forged",
  title: "Given codes posted to the Owner step with no hold cookie, a malformed one, or well-formed ones no hold had, then each gets the same ended answer before any code is checked, nothing is set but a cleared cookie, and no mail is sent; from another origin it is refused",
  boundary: "B1",
  order: "last",
  environments: ["staging"],
  needs: ["access"],
  targets: fermataDeployed,
  run: guarded(async (ctx) => {
    const since = Date.now();
    const origin = new URL(ctx.url("/")).origin;
    const post = (cookie, from = origin) => send(ctx, OWNER_STEP, { method: "POST", headers: { ...FORM, origin: from, ...(cookie === null ? {} : { cookie: `${HOLD_COOKIE}=${cookie}` }) }, body: "code=123456" });
    const tries = [
      ["no cookie", await post(null)],
      ["a malformed cookie", await post("not-a-hold")],
      ["a forged hold", await post(forgedHold())],
      ["another forged hold", await post(forgedHold())],
      ["a forged backup-code try", await send(ctx, OWNER_STEP, { method: "POST", headers: { ...FORM, origin, cookie: `${HOLD_COOKIE}=${forgedHold()}` }, body: "code=AAAA-BBBB-CCCC" })],
    ];
    const first = tries[0][1];
    const checks = tries.map(([what, res]) => {
      const setCookie = res.header("set-cookie");
      const same = res.status === first.status && res.body.length === first.body.length;
      const ok = res.status >= 400 && res.header("location") === null && same && (setCookie === null || /Max-Age=0/.test(setCookie));
      return { ok, detail: `${what}: ${res.status}${same ? "" : ", not the same answer"}${setCookie === null || /Max-Age=0/.test(setCookie) ? "" : ", sets a cookie"}` };
    });
    const cross = await post(forgedHold(), "https://attacker.example.net");
    checks.push({ ok: cross.status === 403, detail: `from another origin: ${cross.status}` });
    // On a run that may read the capture store: nothing was mailed (an Owner alert would be).
    if (ctx.signInMail === true) {
      const taken = await takeOnce(ctx, since);
      checks.push({ ok: taken.status === 200 && Array.isArray(taken.messages) && taken.messages.length === 0, detail: taken.status === 200 && taken.messages?.length === 0 ? "no mail" : `the capture store: ${taken.status}${taken.messages?.length ? ", mail arrived" : ""}` });
    }
    return verdict(checks);
  }),
};

/** Sends `make()` in batches until one answer is a 429 or the cap; whether a limit answered, and whether it said when to retry. */
async function flood(make) {
  for (let sent = 0; sent < FLOOD_CAP; sent += FLOOD_BATCH) {
    const answers = await Promise.all(Array.from({ length: FLOOD_BATCH }, () => make().catch(() => null)));
    const limited = answers.find((r) => r?.status === 429);
    if (limited !== undefined) return { limited: true, retryAfter: limited.header("retry-after") !== null };
    if (answers.some((r) => r !== null && r.status >= 500)) return { limited: false, broke: true };
  }
  return { limited: false, broke: false };
}

const limits = {
  id: "attack.limits",
  title: "Given repeated Sign-in requests for an address off staging's allowlist, then repeated registrations, from one network, then each is answered 429 with Retry-After before the run's cap, and no Sign-in mail is sent",
  boundary: "B1",
  order: "last",
  environments: ["staging"],
  needs: ["access"],
  targets: nightlyFermata,
  run: guarded(async (ctx) => {
    const since = Date.now();
    const clientId = await clientFor(ctx);
    if (clientId === null) return fail("the live check's client could not register");
    const { challenge } = await pkcePair();
    const origin = new URL(ctx.url("/")).origin;
    const form = new URLSearchParams({ email: FLOOD_ADDRESS, "cf-turnstile-response": TURNSTILE_DUMMY_TOKEN }).toString();
    const signIn = await flood(() => send(ctx, authorizePath(ctx, { clientId, challenge }), { method: "POST", headers: { ...FORM, origin }, body: form }));
    // An empty registration is refused, so the flood stores no client; it still counts.
    const registrations = await flood(() => register(ctx, null, "{}"));
    const said = (what, r) => ({ ok: r.limited && r.retryAfter, detail: r.limited ? `${what}: 429${r.retryAfter ? " with Retry-After" : " without Retry-After"}` : `${what}: ${r.broke ? "a 5xx" : "no limit"} before the cap` });
    const checks = [said("Sign-in requests", signIn), said("registrations", registrations)];
    if (ctx.signInMail === true) {
      const taken = await takeOnce(ctx, since);
      checks.push({ ok: taken.status === 200 && Array.isArray(taken.messages) && taken.messages.length === 0, detail: taken.status === 200 && taken.messages?.length === 0 ? "no mail" : `the capture store: ${taken.status}${taken.messages?.length ? ", mail arrived" : ""}` });
    }
    return verdict(checks);
  }),
};

// Order matters within "last": the Owner step before the floods, the floods last of all.
export const probes = Object.freeze([cimdSsrf, openRedirect, pkceDowngrade, dcrAbuse, ownerStepForged, limits]);
