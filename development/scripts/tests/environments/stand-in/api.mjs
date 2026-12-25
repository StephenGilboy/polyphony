// PLAT-0025: a stand-in for Cloudflare's API on loopback, for the guard's
// output tests. It takes what the pinned Wrangler sends and, when told to
// refuse, repeats the whole request in its error, as the worst answer would.
// It never leaves the machine and holds no real value.
import { createServer } from "node:http";

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
/** A Worker last changed in the dashboard, unlike the repo's config: --strict refuses to deploy over it. */
const SCRIPT = { last_deployed_from: "dash", tag: "t", tags: [], compatibility_date: "2025-01-01" };
const ok = (result) => ({ success: true, errors: [], messages: [], result });

/**
 * standInApi({ refuse, exists, drop }) -> { url, requests, close }.
 * refuse(request) -> { status, errors } or undefined, for each request that
 * writes; exists: the Worker is already there, last changed in the
 * dashboard; drop: every connection is cut, so Cloudflare gives no answer.
 */
export async function standInApi({ refuse = () => undefined, exists = false, drop = false } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    if (drop) return void req.socket.destroy();
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const path = new URL(req.url, "http://stand-in").pathname;
      const request = { method: req.method, path, body: Buffer.concat(chunks).toString("latin1") };
      requests.push(request);
      const refused = refuse(request);
      if (refused !== undefined) return json(res, refused.status ?? 400, { success: false, errors: refused.errors, messages: [], result: null });
      if (req.method === "GET" && !exists && /\/workers\/(scripts|services)\//.test(path)) return json(res, 404, { success: false, errors: [{ code: 10007, message: "This Worker does not exist on your account." }], messages: [], result: null });
      if (/\/assets-upload-session$/.test(path)) return json(res, 200, ok({ jwt: "stand-in", buckets: [] }));
      if (/\/workers\/services\/[^/]+$/.test(path)) return json(res, 200, ok({ default_environment: { environment: "production", script: SCRIPT } }));
      if (/\/environments\/production$/.test(path)) return json(res, 200, ok({ script: SCRIPT }));
      if (/\/environments\/production\/subdomain$/.test(path)) return json(res, 200, ok({ enabled: true, previews_enabled: true }));
      if (/\/schedules$/.test(path)) return json(res, 200, ok({ schedules: [] }));
      if (/\/queues$/.test(path)) return json(res, 200, ok([{ queue_id: "stand-in", queue_name: "polyphony-fugue-staging", producers: [], consumers: [] }]));
      if (/\/zones$/.test(path)) return json(res, 200, ok([{ id: "0123456789abcdef0123456789abcdef", name: "owner-fixture.net" }]));
      if (req.method === "GET" && /\/(routes|secrets|domains|bindings)$/.test(path)) return json(res, 200, ok([]));
      return json(res, 200, ok({ id: "stand-in", deployment_id: "00000000000000000000000000000001", startup_time_ms: 1, enabled: false, previews_enabled: false, subdomain: { enabled: false, previews_enabled: false }, schedules: [], routes: [], items: [], bindings: [] }));
    });
  });
  // Never hang up on a quiet client (Node's default is 5 seconds): on a busy
  // machine Wrangler can be held up for longer between two calls, and its next
  // call then fails on the closed connection (FU-1009).
  server.keepAliveTimeout = 0;
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}/client/v4`, requests, close: () => new Promise((r) => (server.closeAllConnections(), server.close(r))) };
}
