// Who may read the capture store, and how (INFRA-0007, D-280; security 1,
// 2 and 5). Pure. The shell validates the request first (fixed answers that
// reveal nothing), then checks the Access assertion, then `admit`, then
// takes. Only CI's own service token reads: the Owner, the owner token and
// any other token (the agents' included, FU-541) are refused alike.
import type { AccessIdentity } from "@polyphony/counterpoint";
import { MAX_CLOCK_SKEW_MS, MAX_TAKE_BODY_BYTES, RETENTION_MS } from "./limits.ts";

export const TAKE_PATH = "/_mail-capture/take";

/** Staging's Access facts and CI's client id, all deploy config (D-104). */
export interface ReaderConfig {
  readonly teamDomain: string;
  readonly aud: string;
  readonly ciClientId: string;
}

const TEAM_RE = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const AUD_RE = /^[A-Za-z0-9._-]{1,128}$/;
const CLIENT_ID_RE = /^[A-Za-z0-9-]{1,64}\.access$/;

/** The reader's config, or null when any part is missing or malformed: then nobody reads. */
export function readerConfig(vars: Readonly<Record<string, unknown>>): ReaderConfig | null {
  const teamDomain = vars["ACCESS_TEAM_DOMAIN"];
  const aud = vars["ACCESS_AUD"];
  const ciClientId = vars["ACCESS_CI_CLIENT_ID"];
  if (typeof teamDomain !== "string" || !TEAM_RE.test(teamDomain)) return null;
  if (typeof aud !== "string" || !AUD_RE.test(aud)) return null;
  if (typeof ciClientId !== "string" || !CLIENT_ID_RE.test(ciClientId)) return null;
  return { teamDomain, aud, ciClientId };
}

export type Refused = { readonly ok: false; readonly status: 400 | 404 | 405 | 413 | 415; readonly error: string };
export type TakeRequest = { readonly ok: true; readonly since: number } | Refused;

/** What the shell knows of a request before reading its body. */
export interface RequestHead {
  readonly method: string;
  readonly path: string;
  readonly contentType: string | null;
  readonly contentLength: string | null;
}

/** The checks that need no body: path, method, media type, declared size. */
export function takeHead(head: RequestHead): Refused | null {
  if (head.path !== TAKE_PATH) return { ok: false, status: 404, error: "not_found" };
  if (head.method !== "POST") return { ok: false, status: 405, error: "method_not_allowed" };
  if (head.contentType === null || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(head.contentType.trim())) {
    return { ok: false, status: 415, error: "unsupported_media_type" };
  }
  if (head.contentLength !== null && !(/^[0-9]{1,6}$/.test(head.contentLength) && Number(head.contentLength) <= MAX_TAKE_BODY_BYTES)) {
    return { ok: false, status: 413, error: "too_large" };
  }
  return null;
}

/** The body: exactly `{"since": <ms>}`, with `since` within retention and not ahead of now. */
export function takeBody(body: string, now: number): TakeRequest {
  const bad: Refused = { ok: false, status: 400, error: "bad_request" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return bad;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return bad;
  const keys = Object.keys(parsed);
  if (keys.length !== 1 || keys[0] !== "since") return bad;
  const since = (parsed as { since: unknown }).since;
  if (typeof since !== "number" || !Number.isSafeInteger(since)) return bad;
  return takeSince(since, now);
}

/** Refuses a `since` ahead of now (beyond clock skew) or older than retention: nothing can be there. */
export function takeSince(since: number, now: number): TakeRequest {
  if (since > now + MAX_CLOCK_SKEW_MS || since < now - RETENTION_MS) return { ok: false, status: 400, error: "since_out_of_range" };
  return { ok: true, since };
}

/** Only CI's own service token reads the store. */
export function admit(identity: AccessIdentity, ciClientId: string): boolean {
  return identity.kind === "ServiceToken" && identity.client_id === ciClientId;
}
