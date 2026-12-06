// Hello Worker for the route-precedence check (INFRA-0001). Stands in for
// whatever serves the rest of the host. No bindings, no secrets, no state.
const WORKER = "rest";

export default {
  fetch(request: Request): Response {
    const url = new URL(request.url);
    const body = JSON.stringify({ worker: WORKER, method: request.method, path: url.pathname + url.search });
    return new Response(body, {
      headers: {
        "content-type": "application/json",
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
        "x-spike-worker": WORKER,
      },
    });
  },
};
