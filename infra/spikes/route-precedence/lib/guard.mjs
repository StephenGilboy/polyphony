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
  for (const r of records) {
    if (r.comment !== DNS_MARK) found.push(`DNS ${r.type} ${r.name} (not created by the spike)`);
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
