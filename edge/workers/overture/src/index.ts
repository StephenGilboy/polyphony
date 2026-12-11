// Overture, the public site (OVT-0001): the Home page and its Markdown twin
// at / and /index.md, and the page shell's assets at /connect/assets/.
// Every request reaches the Worker first (run_worker_first), so every
// response carries the one headers module's headers. An exception is a
// fixed 500 and a log line with only its class (OPS-0004).
import { errorHeaders } from "./domain/headers.ts";
import { handle, logFor, type Env } from "./shell/handler.ts";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (e) {
      logFor(env).error(e, { request_id: crypto.randomUUID() });
      return new Response("Something went wrong.\n", { status: 500, headers: errorHeaders(false) });
    }
  },
};
