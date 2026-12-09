// Fermata, the authorization server (FER-0001). It checks its configuration
// before answering anything (src/shell/startup.ts): a Fermata whose pepper,
// Owner or lifetimes are missing or wrong answers every request 503 and
// serves nothing. Until FER-0004 adds the OAuth routes, a configured
// Fermata answers 404 on every path; it is held from deploys meanwhile.
import { startup } from "./shell/startup.ts";

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };

export default {
  async fetch(_request: Request, env: Record<string, unknown>): Promise<Response> {
    const s = await startup(env);
    if (!s.ok) return new Response('{"error":"unavailable"}', { status: 503, headers: JSON_HEADERS });
    return new Response('{"error":"not_found"}', { status: 404, headers: JSON_HEADERS });
  },
};
