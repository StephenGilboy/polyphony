// The public OAuth endpoints' per-network limit (FU-727, D-359). Pure. One
// count per endpoint and network, the network grouped as D-268 groups it
// (IPv4 /24, IPv6 /56); the shell sends only a keyed hash of the bucket.
// The binding's answer, or anything that isn't one, maps to a decision that
// never passes by default. The numbers are deploy config (D-06).
import { ipGroup } from "../sign_in/limits.ts";

/** The endpoints that count: unauthenticated writes (register), fetches (authorize's CIMD) and token work. */
export type LimitedEndpoint = "register" | "token" | "authorize";

/** The `Retry-After` on a 429: the binding's longest period, fixed, so it says nothing about the configured numbers. */
export const NETWORK_LIMIT_RETRY_AFTER_SECONDS = 60;

export type NetworkLimitDecision = { readonly allowed: true } | { readonly allowed: false } | { readonly unavailable: true };

/** Whether a route counts against the per-network limit. */
export function isLimitedEndpoint(route: string): route is LimitedEndpoint {
  return route === "register" || route === "token" || route === "authorize";
}

/** The bucket a request counts in: its endpoint and its network's group (never the address itself). */
export function networkLimitBucket(endpoint: LimitedEndpoint, ip: string | null): string {
  return `oauth-${endpoint}:ip-group:${ipGroup(ip)}`;
}

/** The binding's answer as a decision: only a boolean `success` decides; anything else is unavailable. */
export function networkLimitDecision(answer: unknown): NetworkLimitDecision {
  if (answer === null || typeof answer !== "object" || Array.isArray(answer)) return { unavailable: true };
  const success = (answer as { success?: unknown }).success;
  if (success === true) return { allowed: true };
  if (success === false) return { allowed: false };
  return { unavailable: true };
}
