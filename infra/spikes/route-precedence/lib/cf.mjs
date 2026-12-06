// Small Cloudflare API client for the spike scripts. Reads the token and
// account id from the environment only (CLOUDFLARE_API_TOKEN,
// CLOUDFLARE_ACCOUNT_ID); never prints or writes the token.
//
// Usage: node lib/cf.mjs <command> [args]
//   render <host> <zone> <layout> <routeset> <outdir>   write wrangler.jsonc files (no network)
//   preflight <host> <zone>                             read-only inventory
//   guard <host> <zone>                                 read-only: refuse if anything non-spike serves host
//   dns-create <host> <zone>                            proxied AAAA 100:: marked as the spike's
//   teardown <host> <zone> <polyphony|all>              delete spike routes, Workers, domain, DNS
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { POLYPHONY_WORKERS, LAYOUTS, ROUTESETS, routesFor } from "./routes.mjs";
import { conflicts, DNS_MARK, SPIKE_PREFIX } from "./guard.mjs";

const here = dirname(fileURLToPath(import.meta.url));

function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

async function api(method, path, body) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    method,
    headers: { authorization: `Bearer ${env("CLOUDFLARE_API_TOKEN")}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    const errors = (json.errors ?? []).map((e) => `${e.code} ${e.message}`).join("; ");
    return { ok: false, status: res.status, errors, result: null };
  }
  return { ok: true, status: res.status, errors: "", result: json.result };
}

async function must(method, path, body) {
  const r = await api(method, path, body);
  if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status} ${r.errors}`);
  return r.result;
}

async function zoneId(zone) {
  const zones = await must("GET", `/zones?name=${encodeURIComponent(zone)}`);
  if (!zones?.length) throw new Error(`zone ${zone} not found for this token`);
  return zones[0].id;
}

const show = (label, value) => console.log(`${label.padEnd(34)} ${value}`);

function render(host, zone, layout, routeset, outdir) {
  if (!LAYOUTS.includes(layout)) throw new Error(`layout must be one of ${LAYOUTS.join(", ")}`);
  if (!ROUTESETS.includes(routeset)) throw new Error(`routeset must be one of ${ROUTESETS.join(", ")}`);
  for (const worker of [...POLYPHONY_WORKERS, "rest"]) {
    const routes = routesFor(worker, { host, zone, layout, routeset });
    if (!routes) continue;
    const template = readFileSync(join(here, "..", "workers", worker, "wrangler.template.jsonc"), "utf8");
    const dir = join(outdir, worker);
    mkdirSync(dir, { recursive: true });
    const main = JSON.stringify(join(here, "..", "workers", worker, "src", "index.ts"));
    const config = template
      .replace(/"main": "[^"]*"/, `"main": ${main}`)
      .replace(/"routes": __ROUTES__/, `"routes": ${JSON.stringify(routes, null, 2)}`);
    writeFileSync(join(dir, "wrangler.jsonc"), config);
    console.log(`${worker}: ${routes.map((r) => r.pattern + (r.custom_domain ? " (Custom Domain)" : "")).join(", ")}`);
  }
}

async function preflight(host, zone) {
  const zid = await zoneId(zone);
  const account = env("CLOUDFLARE_ACCOUNT_ID");
  console.log(`# Pre-flight inventory for ${host} (zone ${zone}), read-only\n`);

  console.log("## DNS records");
  for (const name of new Set([zone, host, `*.${host.split(".").slice(1).join(".")}`])) {
    const records = await must("GET", `/zones/${zid}/dns_records?name=${encodeURIComponent(name)}`);
    if (!records.length) show(name, "(none)");
    for (const r of records) show(name, `${r.type} ${r.content} proxied=${r.proxied}${r.comment ? ` comment="${r.comment}"` : ""}`);
  }

  console.log("\n## Workers routes in the zone");
  const routes = await must("GET", `/zones/${zid}/workers/routes`);
  if (!routes.length) console.log("(none)");
  for (const r of routes) show(r.pattern, r.script ?? "(no Worker: negates less specific routes)");

  console.log("\n## Workers Custom Domains in the zone");
  const domains = await must("GET", `/accounts/${account}/workers/domains?zone_name=${encodeURIComponent(zone)}`);
  if (!domains.length) console.log("(none)");
  for (const d of domains) show(d.hostname, `${d.service} (${d.environment ?? "production"})`);

  console.log("\n## Rules that can act before or around a route");
  const phases = [
    "http_request_dynamic_redirect",
    "http_request_transform",
    "http_request_late_transform",
    "http_request_origin",
    "http_config_settings",
    "http_request_redirect",
  ];
  for (const phase of phases) {
    const r = await api("GET", `/zones/${zid}/rulesets/phases/${phase}/entrypoint`);
    if (!r.ok) { show(phase, r.status === 404 ? "(no rules)" : `(could not read: HTTP ${r.status})`); continue; }
    const rules = r.result?.rules ?? [];
    if (!rules.length) show(phase, "(no rules)");
    for (const rule of rules) show(phase, `${rule.enabled === false ? "[disabled] " : ""}${rule.action}: ${rule.expression}`);
  }
  const pageRules = await api("GET", `/zones/${zid}/pagerules`);
  if (!pageRules.ok) show("Page Rules", `(could not read: HTTP ${pageRules.status})`);
  else if (!pageRules.result.length) show("Page Rules", "(none)");
  else for (const p of pageRules.result) show("Page Rule", `${p.status} ${p.targets.map((t) => t.constraint.value).join(", ")} -> ${p.actions.map((a) => a.id).join(", ")}`);

  console.log("\n## Zone settings the route table relies on");
  const https = await api("GET", `/zones/${zid}/settings/always_use_https`);
  show("Always Use HTTPS", https.ok ? https.result.value : `(could not read: HTTP ${https.status})`);
  const norm = await api("GET", `/zones/${zid}/url_normalization`);
  show("URL normalization", norm.ok ? `type=${norm.result.type} scope=${norm.result.scope}` : `(could not read: HTTP ${norm.status})`);
}

async function guard(host, zone) {
  const zid = await zoneId(zone);
  const account = env("CLOUDFLARE_ACCOUNT_ID");
  const records = await must("GET", `/zones/${zid}/dns_records?name=${encodeURIComponent(host)}`);
  // A wildcard record one level up (`*.<parent>`) serves the host today if
  // no explicit record exists; a spike record would silently shadow it.
  const wildcard = `*.${host.split(".").slice(1).join(".")}`;
  const wild = (await must("GET", `/zones/${zid}/dns_records?name=${encodeURIComponent(wildcard)}`)).filter((r) => String(r.name).startsWith("*."));
  records.push(...wild);
  const domains = await must("GET", `/accounts/${account}/workers/domains?zone_name=${encodeURIComponent(zone)}`);
  const routes = await must("GET", `/zones/${zid}/workers/routes`);
  const found = conflicts(host, { records, domains, routes });
  if (found.length) {
    throw new Error(`${host} is already served by something the spike did not create; refusing to deploy:\n  ${found.join("\n  ")}`);
  }
  console.log(`${host}: nothing but the spike serves it; safe to deploy`);
}

async function dnsCreate(host, zone) {
  const zid = await zoneId(zone);
  const existing = await must("GET", `/zones/${zid}/dns_records?name=${encodeURIComponent(host)}`);
  if (existing.length && existing.every((r) => r.comment === DNS_MARK)) {
    console.log(`spike DNS record for ${host} already present`);
    return;
  }
  if (existing.length) throw new Error(`${host} already has DNS records that the spike did not create; refusing to touch them`);
  await must("POST", `/zones/${zid}/dns_records`, { type: "AAAA", name: host, content: "100::", proxied: true, ttl: 1, comment: DNS_MARK });
  console.log(`created proxied AAAA 100:: for ${host}`);
}

async function teardown(host, zone, scope) {
  if (scope !== "polyphony" && scope !== "all") throw new Error("scope must be polyphony or all");
  const zid = await zoneId(zone);
  const account = env("CLOUDFLARE_ACCOUNT_ID");
  const names = (scope === "all" ? [...POLYPHONY_WORKERS, "rest"] : POLYPHONY_WORKERS).map((w) => SPIKE_PREFIX + w);

  const routes = await must("GET", `/zones/${zid}/workers/routes`);
  for (const r of routes.filter((r) => names.includes(r.script))) {
    await must("DELETE", `/zones/${zid}/workers/routes/${r.id}`);
    console.log(`deleted route ${r.pattern} -> ${r.script}`);
  }
  if (scope === "all") {
    const domains = await must("GET", `/accounts/${account}/workers/domains?hostname=${encodeURIComponent(host)}`);
    for (const d of domains.filter((d) => names.includes(d.service))) {
      await must("DELETE", `/accounts/${account}/workers/domains/${d.id}`);
      console.log(`deleted Custom Domain ${d.hostname} -> ${d.service}`);
    }
  }
  for (const name of names) {
    const r = await api("DELETE", `/accounts/${account}/workers/scripts/${name}?force=true`);
    if (r.ok) console.log(`deleted Worker ${name}`);
    else if (r.status === 404) console.log(`Worker ${name} not present`);
    else throw new Error(`DELETE Worker ${name}: HTTP ${r.status} ${r.errors}`);
  }
  if (scope === "all") {
    const records = await must("GET", `/zones/${zid}/dns_records?name=${encodeURIComponent(host)}`);
    for (const rec of records.filter((rec) => rec.comment === DNS_MARK)) {
      await must("DELETE", `/zones/${zid}/dns_records/${rec.id}`);
      console.log(`deleted DNS ${rec.type} ${rec.name}`);
    }
  }
  const left = (await must("GET", `/zones/${zid}/workers/routes`)).filter((r) => names.includes(r.script));
  if (left.length) throw new Error(`routes still present: ${left.map((r) => r.pattern).join(", ")}`);
  if (scope === "all") await verifyGone(host, zid, account, names);
}

// After a full teardown: no spike Worker, Custom Domain or DNS record is left.
async function verifyGone(host, zid, account, names) {
  const leftovers = [];
  for (const name of names) {
    const r = await api("GET", `/accounts/${account}/workers/scripts/${name}/settings`);
    if (r.status !== 404) leftovers.push(`Worker ${name} (HTTP ${r.status})`);
  }
  const domains = await must("GET", `/accounts/${account}/workers/domains?hostname=${encodeURIComponent(host)}`);
  for (const d of domains.filter((d) => d.service.startsWith(SPIKE_PREFIX))) leftovers.push(`Custom Domain ${d.hostname} -> ${d.service}`);
  const records = await must("GET", `/zones/${zid}/dns_records?name=${encodeURIComponent(host)}`);
  for (const rec of records.filter((rec) => rec.comment === DNS_MARK)) leftovers.push(`DNS ${rec.type} ${rec.name}`);
  if (leftovers.length) throw new Error(`teardown incomplete, still present:\n  ${leftovers.join("\n  ")}`);
  console.log(`verified: no spike Worker, Custom Domain or DNS record left for ${host}`);
}

const [command, ...args] = process.argv.slice(2);
const commands = {
  render: () => render(...args),
  preflight: () => preflight(...args),
  guard: () => guard(...args),
  "dns-create": () => dnsCreate(...args),
  teardown: () => teardown(...args),
};
if (!commands[command]) {
  console.error("usage: node lib/cf.mjs render|preflight|guard|dns-create|teardown ...");
  process.exit(2);
}
try {
  await commands[command]();
} catch (error) {
  console.error(`error: ${error.message}`);
  process.exit(1);
}
