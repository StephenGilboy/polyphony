// The live checks' one way to make a request (OPS-0003). Every request:
//   - is https only, and never follows a redirect (redirect: "manual");
//   - carries CI's Access pair (or, for a refusal check, a made-up one) only when asked, and only when the URL's host
//     is exactly the configured staging host, with no userinfo and the
//     default port: never a suffix or prefix match, never production, a
//     workers.dev or a preview URL;
//   - refuses CF-Access-Client-* headers a caller set itself;
//   - gives up after REQUEST_TIMEOUT_MS;
//   - when it is a GET to the run's own host that no Worker answered (522 or
//     523), is asked again within the run's one allowance (settle, FU-989).
// Errors are LiveCheckError with fixed words, so the runner can report them
// without carrying a URL or a value.
import { LiveCheckError } from "./scenario.mjs";

/** How long one request may take (a code constant, not a product limit). */
export const REQUEST_TIMEOUT_MS = 15_000;
/** The longest a single request may ask to wait: a chat answer with Tool calls (OVT-0007). */
export const MAX_REQUEST_TIMEOUT_MS = 90_000;

const ACCESS_LOGIN = /(^|\.)cloudflareaccess\.com$/;

/** withAccess: MADE_UP sends a made-up pair of the right shape (Access must refuse it), never CI's. */
export const MADE_UP = "made-up";
const MADE_UP_PAIR = { clientId: `${"0".repeat(32)}.access`, clientSecret: "made-up-not-a-service-token-secret" };

/** Cloudflare's answers when no route took the request and there is no origin behind the host. */
const NO_WORKER = [522, 523];

/**
 * settle (optional): { host, ms, everyMs, now, sleep }. Right after a deploy that added a route, some requests met the origin's
 * 522 and others didn't; most likely the route wasn't on every Cloudflare server yet (FU-989). `ms` is what all requests
 * of the run together may spend asking again, so a route that is really missing still fails, and costs the wait once.
 * stopWaitingAt(time) ends the allowance at that time too, for a caller that spends the rest of it itself (settle.mjs).
 */
export function createHttp({ fetch: fetchImpl, stagingHost, access, timeoutMs = REQUEST_TIMEOUT_MS, settle = null }) {
  const spent = { requests: 0, ms: 0 };
  let stopAt = Infinity;
  const left = () => Math.min(settle.ms - spent.ms, stopAt - settle.now());
  function stagingOnly(u) {
    return Boolean(stagingHost) && u.hostname === stagingHost && u.username === "" && u.password === "" && u.port === "";
  }
  /**
   * request(url, { method, headers, body, withAccess: true | MADE_UP, timeoutMs }): { status, header(name), body }.
   * timeoutMs (optional) is this request's own bound, at most MAX_REQUEST_TIMEOUT_MS (a model's streamed answer, OVT-0007).
   * The body is read as text, or with `bytes: true` as `bytes`, for a file that isn't text (OVT-0016); a stream body is sent half-duplex.
   */
  async function request(url, options = {}) {
    const first = await ask(url, options);
    const unanswered = (res) => NO_WORKER.includes(res.status);
    if (settle === null || !unanswered(first) || (options.method ?? "GET") !== "GET" || new URL(url).host !== settle.host || left() <= 0) return first;
    const before = spent.ms;
    const start = settle.now();
    spent.requests += 1;
    let res = first;
    while (unanswered(res) && left() > 0) {
      await settle.sleep(Math.min(settle.everyMs, left()));
      try {
        res = await ask(url, options);
      } finally {
        // Counted when the repeat throws too (a timeout), or it would escape the run's allowance.
        spent.ms = before + (settle.now() - start);
      }
    }
    return res;
  }
  async function ask(url, { method = "GET", headers = {}, body, withAccess = false, timeoutMs: own, bytes = false } = {}) {
    let u;
    try {
      u = new URL(url);
    } catch {
      throw new LiveCheckError("not a URL");
    }
    if (u.protocol !== "https:") throw new LiveCheckError("only https URLs are requested");
    if (Object.keys(headers).some((h) => /^cf-access-client-/i.test(h))) throw new LiveCheckError("CF-Access-Client headers are set only by http.mjs, from CI's Access pair");
    const h = { ...headers };
    if (withAccess) {
      const pair = withAccess === MADE_UP ? MADE_UP_PAIR : access;
      if (!pair) throw new LiveCheckError("CI's Access pair is not available");
      if (!stagingOnly(u)) throw new LiveCheckError("refusing to send an Access pair to a host other than staging's");
      h["CF-Access-Client-Id"] = pair.clientId;
      h["CF-Access-Client-Secret"] = pair.clientSecret;
    }
    if (own !== undefined && !(Number.isSafeInteger(own) && own > 0 && own <= MAX_REQUEST_TIMEOUT_MS)) throw new LiveCheckError("a request's own timeout must be a whole number of milliseconds up to the maximum");
    const init = { method, headers: h, redirect: "manual", signal: AbortSignal.timeout(own ?? timeoutMs) };
    if (body !== undefined) {
      init.body = body;
      if (typeof body?.getReader === "function") init.duplex = "half";
    }
    const res = await fetchImpl(u.href, init);
    let text = "";
    let file = null;
    try {
      if (bytes) file = new Uint8Array(await res.arrayBuffer());
      else text = await res.text();
    } catch {
      if (bytes) file = new Uint8Array();
    }
    // `cookies` lists each Set-Cookie on its own: `header("set-cookie")` joins them (FU-825).
    return { status: res.status, header: (name) => res.headers.get(name), cookies: () => res.headers.getSetCookie(), body: text, bytes: file };
  }
  /** A request whose host is staging's own, with or without the pair. */
  return { request, stagingOnly: (url) => stagingOnly(new URL(url)), /** What settle spent: how many requests had to be asked again, and for how long in all. */ waited: () => ({ ...spent }), stopWaitingAt: (time) => { stopAt = time; } };
}

/** A Worker's refusal body: JSON whose `error` is a fixed reason word (Cadence's `{ "error": "<reason>" }`, an OAuth error). Null otherwise. */
export function workerReason(res) {
  if (!/^application\/json\b/i.test(res.header("content-type") ?? "")) return null;
  try {
    const v = JSON.parse(res.body);
    return v !== null && typeof v === "object" && typeof v.error === "string" && /^[a-z_:-]{1,64}$/.test(v.error) ? v.error : null;
  } catch {
    return null;
  }
}

/**
 * Who refused (FU-381): "worker" when the body is a Worker's JSON reason;
 * "access" for any other 401 or 403 (Access's own page) or a redirect to the
 * Access team domain (*.cloudflareaccess.com); "other" otherwise.
 */
export function refusedBy(res) {
  if (workerReason(res) !== null) return "worker";
  if (res.status === 401 || res.status === 403) return "access";
  if (res.status >= 300 && res.status < 400) {
    try {
      return ACCESS_LOGIN.test(new URL(res.header("location") ?? "").hostname) ? "access" : "other";
    } catch {
      return "other";
    }
  }
  return "other";
}
