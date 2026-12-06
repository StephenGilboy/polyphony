// The printed inventory (INFRA-0001 CI run). CI logs of this repository are
// public (D-06), so the run never prints raw Cloudflare data: it prints this
// allowlisted projection of what the finding needs, and compares full
// inventories inside the runner. Pure apart from the CLI at the bottom.
//
// Printed: DNS record type and proxy status for the apex, the spike host and
// the wildcard above it (content only for the spike's own record); Workers
// routes and Custom Domains that cover those names (any Worker that isn't
// the spike's shown as <worker>); per rule phase, each rule's action,
// whether it is enabled, which hosts it applies to and whether it mentions
// a spike path (never the expression); Page Rules the same way; the zone
// settings the route table relies on. Never: record contents, comments,
// other hostnames, other Workers' names, rule expressions or literals.
//
// Usage: node lib/project.mjs print <inventory.json>
//        node lib/project.mjs diff <before.json> <after.json>   exit 1 if they differ

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DNS_MARK, SPIKE_PREFIX, routeCoversHost } from "./guard.mjs";

const SPIKE_PATHS = /\/(mcp|oauth|connect|chat|\.well-known)/i;
const worker = (name) => (name === undefined || name === null ? "(no Worker)" : String(name).startsWith(SPIKE_PREFIX) ? name : "<worker>");
const quoted = (s, name) => s.toLowerCase().includes(`"${name.toLowerCase()}"`);

// Which hosts a rule expression applies to, without printing it.
function ruleScope(expression, inv) {
  const e = String(expression ?? "");
  const scopes = [];
  if (quoted(e, inv.host)) scopes.push("spike host");
  if (quoted(e, inv.zone)) scopes.push("apex");
  if (scopes.length === 0) scopes.push(/http\.host|http\.request\.full_uri|http\.request\.uri\b(?!\.)|http\.x_forwarded_host/.test(e) ? "other hosts" : "all hosts");
  return scopes.join(" and ");
}

// Which hosts a Page Rule target covers: the target's host part as a route-style glob.
function targetScope(value, inv) {
  const v = String(value ?? "").replace(/^https?:\/\//, "");
  if (v.split("/")[0] === "*" || routeCoversHost(v, `anything-else.${inv.zone}`)) return "all hosts";
  const scopes = [];
  if (routeCoversHost(v, inv.host)) scopes.push("spike host");
  if (routeCoversHost(v, inv.zone)) scopes.push("apex");
  return scopes.join(" and ");
}

export function project(inv) {
  const names = [inv.zone, inv.host, inv.wildcard];
  const covers = (pattern) => routeCoversHost(pattern, inv.zone) || routeCoversHost(pattern, inv.host);
  const lines = [];
  for (const name of names) {
    const recs = inv.dns?.[name] ?? [];
    if (!recs.length) lines.push(`DNS ${name} (none)`);
    for (const r of recs) {
      const own = r.comment === DNS_MARK ? ` ${r.content} (spike)` : "";
      lines.push(`DNS ${name} ${r.type} proxied=${r.proxied === true}${own}`);
    }
  }
  const routes = (inv.routes ?? []).filter((r) => covers(r.pattern));
  if (!routes.length) lines.push("Workers routes covering these names: (none)");
  for (const r of routes) lines.push(`Workers route ${r.pattern} -> ${worker(r.script)}`);
  const domains = (inv.domains ?? []).filter((d) => [inv.zone, inv.host].includes(String(d.hostname).toLowerCase()));
  if (!domains.length) lines.push("Custom Domains on these names: (none)");
  for (const d of domains) lines.push(`Custom Domain ${d.hostname} -> ${worker(d.service)}`);
  for (const [phase, r] of Object.entries(inv.rules ?? {})) {
    if (r.status === 404) { lines.push(`${phase}: (no rules)`); continue; }
    if (r.status !== 200) { lines.push(`${phase}: (could not read: HTTP ${r.status})`); continue; }
    if (!r.rules?.length) lines.push(`${phase}: (no rules)`);
    for (const rule of r.rules ?? []) {
      const scope = ruleScope(rule.expression, inv);
      const paths = SPIKE_PATHS.test(String(rule.expression ?? "")) ? ", mentions a spike path" : "";
      lines.push(`${phase}: ${/^[a-z_]+$/.test(rule.action) ? rule.action : "<action>"} enabled=${rule.enabled !== false} applies to ${scope}${paths}`);
    }
  }
  const pr = inv.pageRules ?? { status: 404 };
  if (pr.status !== 200) lines.push(`Page Rules: (could not read: HTTP ${pr.status})`);
  else {
    const relevant = (pr.list ?? []).map((p) => ({ p, scope: (p.targets ?? []).map((t) => targetScope(t.constraint?.value, inv)).filter(Boolean).join(", ") })).filter((x) => x.scope);
    if (!relevant.length) lines.push("Page Rules covering these names: (none)");
    for (const { p, scope } of relevant) lines.push(`Page Rule ${/^[a-z_]+$/.test(p.status) ? p.status : "<status>"} applies to ${scope}`);
  }
  const s = inv.settings ?? {};
  const word = (v) => (/^[a-z_]+$/i.test(String(v)) ? v : "<value>");
  const https = s.always_use_https ?? {};
  lines.push(`Always Use HTTPS: ${https.status === 200 ? word(https.value) : `(could not read: HTTP ${https.status})`}`);
  const norm = s.url_normalization ?? {};
  lines.push(`URL normalization: ${norm.status === 200 ? `type=${word(norm.type)} scope=${word(norm.scope)}` : `(could not read: HTTP ${norm.status})`}`);
  return lines;
}

const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));

// Compares full inventories; prints only projected differences, and for a
// section that differs only in unprinted fields, its name and a count.
export function diff(before, after) {
  const a = project(before), b = project(after);
  const lines = [...a.filter((l) => !b.includes(l)).map((l) => `- ${l}`), ...b.filter((l) => !a.includes(l)).map((l) => `+ ${l}`)];
  const sections = ["dns", "routes", "domains", "rules", "pageRules", "settings"];
  for (const s of sections) {
    if (stable(before[s]) === stable(after[s]) || projectedSectionDiffers(s, a, b)) continue;
    lines.push(`differs in unprinted fields: ${s} (${countDiff(before[s], after[s])})`);
  }
  if (!lines.length) return { same: true, lines: ["Inventory before and after: identical"] };
  return { same: false, lines: ["Inventory before and after: DIFFERENT", ...lines] };
}

function countDiff(x, y) {
  if (Array.isArray(x) && Array.isArray(y)) {
    const sx = x.map(stable), sy = y.map(stable);
    return Math.max(sx.filter((v) => !sy.includes(v)).length, sy.filter((v) => !sx.includes(v)).length);
  }
  if (x && y && typeof x === "object" && typeof y === "object") {
    let n = 0;
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (stable(x[k]) !== stable(y[k])) n += Math.max(1, countDiff(x[k], y[k]));
    return n;
  }
  return stable(x) === stable(y) ? 0 : 1;
}

const PREFIX = { dns: /^DNS /, routes: /^Workers route/, domains: /^Custom Domain/, rules: /^http_/, pageRules: /^Page Rule/, settings: /^(Always|URL)/ };
function projectedSectionDiffers(section, a, b) {
  const pa = a.filter((l) => PREFIX[section].test(l)), pb = b.filter((l) => PREFIX[section].test(l));
  return stable(pa) !== stable(pb);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [cmd, f1, f2] = process.argv.slice(2);
  const read = (f) => JSON.parse(readFileSync(f, "utf8"));
  if (cmd === "print" && f1) console.log(project(read(f1)).join("\n"));
  else if (cmd === "diff" && f1 && f2) {
    const r = diff(read(f1), read(f2));
    console.log(r.lines.join("\n"));
    process.exit(r.same ? 0 : 1);
  } else {
    console.error("usage: node lib/project.mjs print <inv.json> | diff <before.json> <after.json>");
    process.exit(2);
  }
}
