// Asks Cadence's Rate Limiting bindings: GRANT_LIMIT about one Grant
// (CAD-0004, D-327), PAGE_LIMIT about the pages Overture composes (FU-852).
// A missing binding, a throw or an odd answer is "unavailable", which the
// caller refuses: a limit never fails open. The chat (OVT-0003) asks about
// its Grant like any other.
import { type LimitDecision, grantLimitDecision, limitKey } from "../domain/grant_limit.ts";
import type { PageCount } from "../domain/page_read.ts";

type Env = Readonly<Record<string, unknown>>;
type RateLimit = { limit(options: { key: string }): Promise<unknown> };

function bindingOf(env: Env, name: string): RateLimit | null {
  const b = env[name] as { limit?: unknown } | undefined | null;
  return b !== undefined && b !== null && typeof b.limit === "function" ? (b as RateLimit) : null;
}

export const checkGrantLimit = (env: Env, grantId: string): Promise<LimitDecision> => check(env, "GRANT_LIMIT", limitKey(grantId));

export const checkPageLimit = (env: Env, count: PageCount): Promise<LimitDecision> => check(env, "PAGE_LIMIT", count);

async function check(env: Env, name: string, key: string): Promise<LimitDecision> {
  const binding = bindingOf(env, name);
  if (binding === null) return { unavailable: true };
  try {
    return grantLimitDecision(await binding.limit({ key }));
  } catch {
    return { unavailable: true };
  }
}
