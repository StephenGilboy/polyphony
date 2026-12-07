// Test stub (INFRA-0001 CI run): a small stateful fake of the Cloudflare API
// endpoints lib/cf.mjs uses, so run.sh can be exercised end to end with no
// network. Loaded only by tests, via NODE_OPTIONS=--import. The fake edge
// (tests/stub-edge/curl) and fake wrangler (tests/stub-edge/wrangler) share
// its state file, so a deploy, a request and a teardown all see one world.
//
// State: $STUB_STATE/cf.json
//   { zone, records: [{id,type,name,content,proxied,comment}],
//     workers: { <name>: { routes: [{pattern, custom_domain?}], nonce } },
//     lag: { <hostname>: <reads left> },  // Custom Domain DNS removed late
//     foreign: { domains: [...], routes: [...] } }
// Every request is appended to $STUB_STATE/api.log as "METHOD /path".
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.STUB_STATE;
const file = join(dir, "cf.json");
const load = () => JSON.parse(readFileSync(file, "utf8"));
const save = (s) => writeFileSync(file, JSON.stringify(s, null, 2));
const ok = (result) => ({ status: 200, body: { success: true, result } });
const missing = () => ({ status: 404, body: { success: false, errors: [{ code: 10007, message: "not found" }] } });

function customDomains(s) {
  const out = [];
  for (const [name, w] of Object.entries(s.workers)) {
    for (const r of w.routes) if (r.custom_domain) out.push({ id: `cd-${name}`, hostname: r.pattern, service: name, environment: "production" });
  }
  return out.concat(s.foreign?.domains ?? []);
}

function routes(s) {
  const out = [];
  for (const [name, w] of Object.entries(s.workers)) {
    w.routes.forEach((r, i) => { if (!r.custom_domain) out.push({ id: `rt-${name}-${i}`, pattern: r.pattern, script: name }); });
  }
  return out.concat(s.foreign?.routes ?? []);
}

// A Custom Domain brings its own DNS record (no comment). After the domain
// is deleted, the record lingers for lag[hostname] reads, as Cloudflare's does.
function records(s, name) {
  const own = s.records.filter((r) => r.name === name);
  const cd = customDomains(s).some((d) => d.hostname === name);
  if (cd || (s.lag?.[name] ?? 0) > 0) {
    if (!cd) s.lag[name] -= 1;
    own.push({ id: `cdrec-${name}`, type: "AAAA", name, content: "100::", proxied: true });
  }
  return own;
}

function handle(method, path, body) {
  const s = load();
  const url = new URL(`https://x${path}`);
  const p = url.pathname;
  let m;
  try {
    if (method === "GET" && p === "/zones") return ok([{ id: "z1", name: s.zone, account: { id: "stub-account" } }]);
    if (method === "GET" && p === "/zones/z1/dns_records") return ok(records(s, url.searchParams.get("name")));
    if (method === "POST" && p === "/zones/z1/dns_records") {
      s.records.push({ id: `rec-${s.records.length + 1}-${Date.now()}`, ...body });
      return ok({});
    }
    if (method === "DELETE" && (m = p.match(/^\/zones\/z1\/dns_records\/(.+)$/))) {
      s.records = s.records.filter((r) => r.id !== m[1]);
      return ok({});
    }
    if (method === "GET" && p === "/zones/z1/workers/routes") return ok(routes(s));
    if (method === "DELETE" && (m = p.match(/^\/zones\/z1\/workers\/routes\/rt-(.+)-(\d+)$/))) {
      const w = s.workers[m[1]];
      if (!w) return missing();
      w.routes = w.routes.filter((r, i) => r.custom_domain || i !== Number(m[2]));
      return ok({});
    }
    if (method === "GET" && p === "/accounts/stub-account/workers/domains") {
      const host = url.searchParams.get("hostname");
      return ok(customDomains(s).filter((d) => !host || d.hostname === host));
    }
    if (method === "DELETE" && (m = p.match(/^\/accounts\/stub-account\/workers\/domains\/cd-(.+)$/))) {
      const w = s.workers[m[1]];
      if (!w) return missing();
      for (const r of w.routes.filter((r) => r.custom_domain)) s.lag[r.pattern] = Number(process.env.STUB_DNS_LAG ?? 0);
      w.routes = w.routes.filter((r) => !r.custom_domain);
      return ok({});
    }
    if ((m = p.match(/^\/accounts\/stub-account\/workers\/scripts\/([^/]+)(\/settings)?$/))) {
      if (!s.workers[m[1]]) return missing();
      if (method === "DELETE") {
        for (const r of s.workers[m[1]].routes.filter((r) => r.custom_domain)) s.lag[r.pattern] = Number(process.env.STUB_DNS_LAG ?? 0);
        delete s.workers[m[1]];
      }
      return ok({});
    }
    if (method === "GET" && p.startsWith("/zones/z1/rulesets/phases/")) return s.rules?.[p.split("/")[5]] ? ok({ rules: s.rules[p.split("/")[5]] }) : missing();
    if (method === "GET" && p === "/zones/z1/pagerules") return ok(s.pageRules ?? []);
    if (method === "GET" && p === "/zones/z1/settings/always_use_https") return ok({ value: "on" });
    if (method === "GET" && p === "/zones/z1/url_normalization") return ok({ type: "cloudflare", scope: "incoming" });
    return { status: 404, body: { success: false, errors: [{ code: 0, message: "no stub" }] } };
  } finally {
    save(s);
  }
}

globalThis.fetch = async (input, init = {}) => {
  const method = init.method ?? "GET";
  const u = new URL(input);
  const path = u.pathname.replace(/^\/client\/v4/, "") + u.search;
  appendFileSync(join(dir, "api.log"), `${method} ${path}\n`);
  const { status, body } = handle(method, path, init.body ? JSON.parse(init.body) : undefined);
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
};
