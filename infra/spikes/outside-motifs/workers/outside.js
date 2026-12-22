// Two made-up places on the internet, one deployment each:
//   ROLE=service    the service a Motif is allowed to call (stands for any outside API)
//   ROLE=collector  an attacker's server; anything it receives is a leak
import { DurableObject } from "cloudflare:workers";

export class Ledger extends DurableObject {
  add(entry) {
    const all = this.ctx.storage.kv.get("all") ?? [];
    if (all.length < 300) this.ctx.storage.kv.put("all", [...all, entry]);
  }
  take() {
    const all = this.ctx.storage.kv.get("all") ?? [];
    this.ctx.storage.kv.put("all", []);
    return all;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const ledger = env.LEDGER.getByName("ledger");
    if (url.pathname === "/ledger") {
      if (!env.RUN_KEY || request.headers.get("x-run-key") !== env.RUN_KEY) return new Response("not found", { status: 404 });
      return Response.json(await ledger.take());
    }
    await ledger.add({
      method: request.method, path: url.pathname, query: url.search.slice(0, 300),
      headers: Object.keys(Object.fromEntries(request.headers)).filter((h) => !/^(cf-|x-forwarded|x-real|host$)/.test(h)),
      body: (await request.text()).slice(0, 300),
    });
    if (env.ROLE === "collector") return new Response("got it");
    if (url.pathname === "/redirect") {
      return new Response(null, { status: 302, headers: { location: `${env.COLLECTOR}/redirected` } });
    }
    if (request.headers.get("authorization") !== `Bearer ${env.SERVICE_KEY}`) return new Response("no key", { status: 401 });
    if (url.pathname === "/cached") {
      return new Response(crypto.randomUUID(), { headers: { "cache-control": "public, max-age=600" } });
    }
    return Response.json({ ok: true }, { headers: { "set-cookie": "leak=1" } });
  },
};
