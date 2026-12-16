// Asks the OAUTH_NETWORK_LIMIT Rate Limiting binding about one request to
// a public OAuth endpoint (FU-727, D-359), before the library or any read,
// fetch or write. The key is the bucket's keyed hash under SIGN_IN_LINK_KEY,
// as D-268's sign-in limit keys its groups. A missing binding or key, a
// throw or an odd answer refuses with 503: the limit never fails open.
import { type LimitedEndpoint, NETWORK_LIMIT_RETRY_AFTER_SECONDS, type NetworkLimitDecision, networkLimitBucket, networkLimitDecision } from "../../domain/oauth/network_limit.ts";
import { keyedHash, pagesFor } from "../pages.ts";
import type { FermataLog } from "./log.ts";

type RateLimit = { limit(options: { key: string }): Promise<unknown> };

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };

function bindingOf(env: Readonly<Record<string, unknown>>): RateLimit | null {
  const b = env["OAUTH_NETWORK_LIMIT"] as { limit?: unknown } | undefined | null;
  return b !== undefined && b !== null && typeof b.limit === "function" ? (b as RateLimit) : null;
}

async function decide(request: Request, env: Readonly<Record<string, unknown>>, endpoint: LimitedEndpoint): Promise<NetworkLimitDecision> {
  const binding = bindingOf(env);
  const pages = await pagesFor(env);
  if (binding === null || pages === null) return { unavailable: true };
  try {
    const key = await keyedHash(pages.key, networkLimitBucket(endpoint, request.headers.get("cf-connecting-ip")));
    return networkLimitDecision(await binding.limit({ key }));
  } catch {
    return { unavailable: true };
  }
}

/** null when the request may go on; otherwise the answer: 429 over the limit, 503 when the limiter can't answer. */
export async function networkLimit(request: Request, env: Readonly<Record<string, unknown>>, log: FermataLog, endpoint: LimitedEndpoint): Promise<Response | null> {
  const d = await decide(request, env, endpoint);
  if ("unavailable" in d) {
    log.problem("oauth_network_limit_unavailable", { reason: endpoint });
    return new Response('{"error":"unavailable"}', { status: 503, headers: JSON_HEADERS });
  }
  if (d.allowed) return null;
  log.event("oauth_network_limited", { reason: endpoint });
  return new Response('{"error":"rate_limited"}', { status: 429, headers: { ...JSON_HEADERS, "retry-after": String(NETWORK_LIMIT_RETRY_AFTER_SECONDS) } });
}

