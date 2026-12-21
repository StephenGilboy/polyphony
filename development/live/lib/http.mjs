// The live checks' one way to make a request (OPS-0003). Every request:
//   - is https only, and never follows a redirect (redirect: "manual");
//   - carries CI's Access pair (or, for a refusal check, a made-up one) only when asked, and only when the URL's host
//     is exactly the configured staging host, with no userinfo and the
//     default port: never a suffix or prefix match, never production, a
//     workers.dev or a preview URL;
//   - refuses CF-Access-Client-* headers a caller set itself;
//   - gives up after REQUEST_TIMEOUT_MS.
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

export function createHttp({ fetch: fetchImpl, stagingHost, access, timeoutMs = REQUEST_TIMEOUT_MS }) {
  function stagingOnly(u) {
    return Boolean(stagingHost) && u.hostname === stagingHost && u.username === "" && u.password === "" && u.port === "";
  }
  /**
   * request(url, { method, headers, body, withAccess: true | MADE_UP, timeoutMs }): { status, header(name), body }.
   * timeoutMs (optional) is this request's own bound, at most MAX_REQUEST_TIMEOUT_MS (a model's streamed answer, OVT-0007).
   * The body is read as text; a stream body is sent half-duplex.
   */
  async function request(url, { method = "GET", headers = {}, body, withAccess = false, timeoutMs: own } = {}) {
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
    try {
      text = await res.text();
    } catch {
      text = "";
    }
    // `cookies` lists each Set-Cookie on its own: `header("set-cookie")` joins them (FU-825).
    return { status: res.status, header: (name) => res.headers.get(name), cookies: () => res.headers.getSetCookie(), body: text };
  }
  /** A request whose host is staging's own, with or without the pair. */
  return { request, stagingOnly: (url) => stagingOnly(new URL(url)) };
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
