// Overture, the public site (OVT-0001): the Home page and its Markdown twin
// at / and /index.md, the page shell's assets at /connect/assets/, and the
// chat's routes under /chat/ (OVT-0005).
// Every request reaches the Worker first (run_worker_first), so every
// response carries the one headers module's headers. An exception is a
// fixed 500 and a log line with only its class (OPS-0004).
import { errorHeaders } from "./domain/headers.ts";
import { LIVE_CHAT_DEPS, handle, logFor, type Env } from "./shell/handler.ts";

/** The chat's Durable Object (OVT-0005): redeemed Turnstile tokens, then the limits and the daily cap. */
export { ChatGuard } from "./shell/chat/guard.ts";

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    try {
      return await handle(request, env, { ...LIVE_CHAT_DEPS, waitUntil: (p) => ctx.waitUntil(p) });
    } catch (e) {
      logFor(env).error(e, { request_id: crypto.randomUUID() });
      return new Response("Something went wrong.\n", { status: 500, headers: errorHeaders(false) });
    }
  },
};
