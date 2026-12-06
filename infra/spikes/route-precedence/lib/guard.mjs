// Pure check (INFRA-0001): is anything other than the spike already serving
// HOST? deploy.sh refuses to change anything if this returns a conflict, so
// the spike can never take over a host that is in use (the apex included).

export const SPIKE_PREFIX = "route-spike-";
export const DNS_MARK = "INFRA-0001 route-precedence spike";

// True when a Workers route pattern can match requests to `host`.
// Patterns are "<host glob>/<path glob>"; only `*` is a wildcard and the
// host part is not case-sensitive (Cloudflare Routes docs).
export function routeCoversHost(pattern, host) {
  const hostPart = pattern.replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
  const re = new RegExp(`^${hostPart.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
  return re.test(host.toLowerCase());
}

// Returns one line per thing on `host` that the spike did not create.
export function conflicts(host, { records, domains, routes }) {
  const found = [];
  // A Workers Custom Domain creates its own DNS record. If the Custom Domain
  // on this host belongs to a spike Worker, that record is the spike's too.
  const spikeDomainHosts = new Set(
    domains.filter((d) => String(d.service).startsWith(SPIKE_PREFIX)).map((d) => d.hostname.toLowerCase()),
  );
  for (const r of records) {
    if (r.comment !== DNS_MARK && !spikeDomainHosts.has(String(r.name).toLowerCase())) found.push(`DNS ${r.type} ${r.name} (not created by the spike)`);
  }
  for (const d of domains) {
    if (d.hostname.toLowerCase() === host.toLowerCase() && !String(d.service).startsWith(SPIKE_PREFIX)) {
      found.push(`Custom Domain ${d.hostname} -> ${d.service}`);
    }
  }
  for (const r of routes) {
    if (routeCoversHost(r.pattern, host) && !String(r.script ?? "").startsWith(SPIKE_PREFIX)) {
      found.push(`Workers route ${r.pattern} -> ${r.script ?? "(no Worker)"}`);
    }
  }
  return found;
}

// Everything on `host` at all, spike-made or not: DNS records (the wildcard
// one level up included), Custom Domains and covering Workers routes. Used
// to wait until a host is empty between layouts, counting what the guard
// counts. Workers that aren't the spike's are shown as <worker>, because
// CI prints this into a public log.
export function presence(host, { records, domains, routes }) {
  const found = [];
  const mask = (name) => (String(name ?? "").startsWith(SPIKE_PREFIX) ? name : name ? "<worker>" : "(no Worker)");
  for (const r of records) found.push(`DNS ${r.type} ${r.name}${r.comment === DNS_MARK ? " (spike)" : ""}`);
  for (const d of domains) if (d.hostname.toLowerCase() === host.toLowerCase()) found.push(`Custom Domain ${d.hostname} -> ${mask(d.service)}`);
  for (const r of routes) if (routeCoversHost(r.pattern, host)) found.push(`Workers route ${r.pattern} -> ${mask(r.script)}`);
  return found;
}
