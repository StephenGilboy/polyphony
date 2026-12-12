// Turnstile's server-side check (FER-0003 PR 3, D-267): one POST to
// siteverify with the secret, the token, the client IP and an idempotency
// key, a 10 s timeout, no redirect followed (workerd refuses "error" without
// a flag, FU-561), and a pass only when turnstilePassed says so. A
// timeout, a network error, a non-2xx or an answer that isn't JSON is a
// failed check (fail closed). Nothing here is logged: the token, the IP and
// the secret never leave this function but to Cloudflare.
import { type TurnstileCheck, turnstilePassed } from "../../../domain/sign_in/turnstile.ts";

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 10_000;

/** How the check reaches siteverify: global fetch in production, a fake in tests. */
export type Fetcher = (request: Request) => Promise<Response>;

export type Verify = (input: { readonly secret: string; readonly token: string; readonly ip: string | null; readonly idempotencyKey: string; readonly check: TurnstileCheck }) => Promise<boolean>;

/** A Verify over `fetcher`. */
export function siteverifyWith(fetcher: Fetcher): Verify {
  return async ({ secret, token, ip, idempotencyKey, check }) => {
    const body = new URLSearchParams({ secret, response: token, idempotency_key: idempotencyKey });
    if (ip !== null) body.set("remoteip", ip);
    try {
      const r = await fetcher(new Request(SITEVERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "manual" }));
      if (!r.ok) return false;
      return turnstilePassed(await r.json(), check);
    } catch {
      return false;
    }
  };
}
