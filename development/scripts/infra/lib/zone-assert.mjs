// The zone check (D-44, D-47; INFRA-0002): nothing the repo doesn't own may
// rewrite, redirect or re-route a request for one of Polyphony's paths on its
// host. Pure: it takes facts already read (the zone-facts module's output and
// the Page Rules) and returns findings. A rule counts as safe only if the
// check can prove it never matches Polyphony's paths on the host; anything it
// can't prove fails, naming the rule.

// D-44's route table, with the host as its only variable. Overture's
// catch-all, "/" (D-425), makes every path on the host Polyphony's, so only a
// pin to another host proves a rule safe. The named paths stay for the day
// something else serves the rest of the host and that row goes.
export const ROUTE_PREFIXES = ["/", "/mcp", "/.well-known/oauth-protected-resource/mcp", "/oauth", "/.well-known/oauth-authorization-server", "/.well-known/openid-configuration", "/connect", "/chat", "/pages", "/draft"];
// D-260: /index.md is the Home page's Markdown twin. FU-909: a rule on
// /robots.txt could turn every crawler away.
export const ROUTE_EXACT = ["/", "/index.md", "/llms.txt", "/.well-known/ai-catalog.json", "/privacy", "/privacy.md", "/terms", "/terms.md", "/robots.txt"];

// The read permission each fact needs, named when a read is refused.
export const PERMISSIONS = {
  always_use_https: "Zone Settings Read",
  // GET /zones/{id}/url_normalization accepts only Sanitize Read or Write.
  url_normalization: "Sanitize Read",
  zone_rulesets: "Zone Transform Rules Read, Dynamic URL Redirects Read and Origin Read",
  account_rulesets: "Mass URL Redirects Read",
  page_rules: "Zone Page Rules Read",
};

// The data source behind each fact in the zone-facts module, so a refused
// read in `tofu plan` can be named too.
export const DATA_SOURCES = {
  "data.cloudflare_zone_setting.always_use_https": "always_use_https",
  "data.cloudflare_url_normalization_settings.this": "url_normalization",
  "data.cloudflare_rulesets.zone": "zone_rulesets",
  "data.cloudflare_ruleset.zone": "zone_rulesets",
  "data.cloudflare_rulesets.account": "account_rulesets",
  "data.cloudflare_ruleset.account": "account_rulesets",
};

/** For tofu's error text: which permissions the token lacks, if any. */
export function permissionsFromTofuError(text) {
  const out = new Set();
  for (const [addr, fact] of Object.entries(DATA_SOURCES)) {
    if (text.includes(addr) && /\b(403|400|forbidden|unauthori[sz]ed|authentication error)\b/i.test(text)) out.add(`${fact}: ${PERMISSIONS[fact]}`);
  }
  return [...out];
}

/** Does a path that equals `p` reach one of Polyphony's routes? */
export function exactPathTouches(p) {
  return ROUTE_EXACT.includes(p) || ROUTE_PREFIXES.some((r) => p.startsWith(r));
}

/** Can a path that starts with `p` reach one of Polyphony's routes? */
export function prefixTouches(p) {
  return ROUTE_EXACT.some((e) => e.startsWith(p)) || ROUTE_PREFIXES.some((r) => r.startsWith(p) || p.startsWith(r));
}

/** Splits an expression into top-level `and` clauses, or null if it can't. */
export function conjuncts(expr) {
  const parts = [];
  let depth = 0;
  let inString = false;
  let cur = "";
  const s = expr.trim();
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      cur += c;
      if (c === "\\") { cur += s[++i] ?? ""; continue; }
      if (c === '"') inString = false;
      continue;
    }
    if (c === '"') { inString = true; cur += c; continue; }
    if (c === "(" || c === "{" || c === "[") depth++;
    if (c === ")" || c === "}" || c === "]") depth--;
    if (depth < 0) return null;
    if (depth === 0) {
      const rest = s.slice(i);
      const m = /^(\s+and\s+|\s*&&\s*)/.exec(rest);
      if (m) { parts.push(cur.trim()); cur = ""; i += m[0].length - 1; continue; }
    }
    cur += c;
  }
  if (inString || depth !== 0) return null;
  parts.push(cur.trim());
  return parts.map(unwrap);
}

function unwrap(clause) {
  let c = clause.trim();
  while (c.startsWith("(") && c.endsWith(")") && balanced(c.slice(1, -1))) c = c.slice(1, -1).trim();
  return c;
}

function balanced(s) {
  let d = 0;
  let inString = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inString) { if (c === "\\") i++; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true;
    else if (c === "(") d++;
    else if (c === ")") { d--; if (d < 0) return false; }
  }
  return d === 0;
}

const STR = '"((?:[^"\\\\]|\\\\.)*)"';

/** What one clause pins, if anything: {hosts} or {path} or {prefix}. */
export function pinOf(clause) {
  if (/\b(or|not)\b|\|\||!/.test(clause.replace(new RegExp(STR, "g"), '""'))) return null;
  let m = new RegExp(`^http\\.host\\s+(?:eq|==)\\s+${STR}$`).exec(clause);
  if (m) return { hosts: [m[1]] };
  m = new RegExp(`^http\\.host\\s+in\\s+\\{((?:\\s*${STR})+)\\s*\\}$`).exec(clause);
  if (m) return { hosts: [...m[1].matchAll(new RegExp(STR, "g"))].map((x) => x[1]) };
  m = new RegExp(`^http\\.request\\.uri\\.path\\s+(?:eq|==)\\s+${STR}$`).exec(clause);
  if (m) return { path: m[1] };
  m = new RegExp(`^starts_with\\(\\s*http\\.request\\.uri\\.path\\s*,\\s*${STR}\\s*\\)$`).exec(clause);
  if (m) return { prefix: m[1] };
  return null;
}

/** Why a rule expression can't touch `host`'s routes, or null if unproven. */
export function provenSafe(expr, host) {
  const parts = conjuncts(expr ?? "");
  if (!parts) return null;
  for (const p of parts) {
    const pin = pinOf(p);
    if (!pin) continue;
    if (pin.hosts && !pin.hosts.map((h) => h.toLowerCase()).includes(host.toLowerCase())) return `pinned to ${pin.hosts.join(", ")}`;
    if (pin.path !== undefined && !exactPathTouches(pin.path)) return `pinned to path ${pin.path}`;
    if (pin.prefix !== undefined && pin.prefix !== "" && !prefixTouches(pin.prefix)) return `pinned to paths under ${pin.prefix}`;
  }
  return null;
}

/** A Page Rule target ("[scheme://]host/path", * wildcards) vs our routes. */
export function pageRuleTouches(target, host) {
  const t = target.replace(/^(\*|https?):\/\//, "");
  const slash = t.indexOf("/");
  const hostPart = slash < 0 ? t : t.slice(0, slash);
  const pathPart = slash < 0 ? "/*" : t.slice(slash);
  const hostRe = new RegExp(`^${hostPart.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i");
  if (!hostRe.test(host)) return false;
  const star = pathPart.indexOf("*");
  if (star < 0) return exactPathTouches(pathPart.replace(/\?.*$/, ""));
  return prefixTouches(pathPart.slice(0, star));
}

/**
 * facts: the zone-facts module's output, plus
 *   pageRules: [{id, status, targets: [{constraint: {value}}]}] or
 *   { unreadable: <http status> }
 *   unreadable: [fact names whose read was refused]
 * Returns { findings: [string], report: [string] }.
 */
export function assertZone(facts, host = facts.host) {
  const findings = [];
  const report = [];
  for (const u of facts.unreadable ?? []) findings.push(`${u} is unreadable; the token needs ${PERMISSIONS[u] ?? "a read permission for it"}`);
  if (facts.always_use_https === undefined || facts.always_use_https === null) {
    if (!(facts.unreadable ?? []).includes("always_use_https")) findings.push(`always_use_https is unreadable; the token needs ${PERMISSIONS.always_use_https}`);
  } else report.push(`Always Use HTTPS: ${typeof facts.always_use_https === "string" ? facts.always_use_https : JSON.stringify(facts.always_use_https)} (reported, not asserted, D-44)`);
  if (!facts.url_normalization || facts.url_normalization.type == null) {
    if (!(facts.unreadable ?? []).includes("url_normalization")) findings.push(`url_normalization is unreadable; the token needs ${PERMISSIONS.url_normalization}`);
  } else report.push(`URL normalization: type ${facts.url_normalization.type}, scope ${facts.url_normalization.scope} (reported, not asserted, D-44)`);

  if (!Array.isArray(facts.rulesets)) findings.push(`zone_rulesets is unreadable; the token needs ${PERMISSIONS.zone_rulesets}`);
  for (const rs of facts.rulesets ?? []) {
    for (const r of rs.rules ?? []) {
      if (r.enabled === false) continue;
      const why = provenSafe(r.expression, host);
      const name = `${rs.scope} ruleset ${rs.id} (${rs.phase}) rule ${r.id}${r.description ? ` "${r.description}"` : ""}`;
      if (why) report.push(`${name}: safe, ${why}`);
      else findings.push(`${name} may ${r.action ?? "act"} on a Polyphony path on ${host}: its expression can't be shown to stay off ${host}'s routes (pin http.host to another host; every path on ${host} is Polyphony's, D-425)`);
    }
  }

  const pr = facts.pageRules;
  if (!pr || pr.unreadable !== undefined) findings.push(`page_rules is unreadable${pr?.unreadable ? ` (HTTP ${pr.unreadable})` : ""}; the token needs ${PERMISSIONS.page_rules}`);
  else {
    for (const rule of pr) {
      if (rule.status !== "active") continue;
      for (const t of rule.targets ?? []) {
        const v = t?.constraint?.value ?? "";
        if (pageRuleTouches(v, host)) findings.push(`Page Rule ${rule.id} (${v}) matches a Polyphony path on ${host}`);
      }
    }
    report.push(`Page Rules: ${pr.length} read`);
  }
  return { findings, report };
}
