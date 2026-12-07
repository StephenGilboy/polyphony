// Hello Worker for the route-precedence check (INFRA-0001). Stands in for
// overture and only says who answered. No bindings, no secrets, no state.
const WORKER = "overture";

// SPIKE_DEPLOY is a per-deploy nonce (run.sh passes it with --var) so the
// run can tell this deploy's answers from a previous one's.
interface Env {
  SPIKE_DEPLOY?: string;
}

export default {
  fetch(request: Request, env: Env): Response {
    const url = new URL(request.url);
    const body = JSON.stringify({ worker: WORKER, method: request.method, path: url.pathname + url.search });
    return new Response(body, {
      headers: {
        "content-type": "application/json",
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
        "x-spike-worker": WORKER,
        "x-spike-deploy": env.SPIKE_DEPLOY ?? "",
      },
    });
  },
};
