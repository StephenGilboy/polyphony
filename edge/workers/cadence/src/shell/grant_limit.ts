// Asks the GRANT_LIMIT Rate Limiting binding about one Grant (CAD-0004,
// D-327). A missing binding, a throw or an odd answer is "unavailable",
// which the caller refuses with 503: the limit never fails open. The chat
// (OVT-0003) calls this same function for its Grant.
import { type LimitDecision, grantLimitDecision, limitKey } from "../domain/grant_limit.ts";

type RateLimit = { limit(options: { key: string }): Promise<unknown> };

function bindingOf(env: Readonly<Record<string, unknown>>): RateLimit | null {
  const b = env["GRANT_LIMIT"] as { limit?: unknown } | undefined | null;
  return b !== undefined && b !== null && typeof b.limit === "function" ? (b as RateLimit) : null;
}

export async function checkGrantLimit(env: Readonly<Record<string, unknown>>, grantId: string): Promise<LimitDecision> {
  const binding = bindingOf(env);
  if (binding === null) return { unavailable: true };
  try {
    return grantLimitDecision(await binding.limit({ key: limitKey(grantId) }));
  } catch {
    return { unavailable: true };
  }
}
