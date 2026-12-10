// The Access check (INFRA-0005): no other Access application on the account
// may admit Polyphony's staging service tokens or cover Polyphony's hosts,
// and the CI, owner and agents' tokens must not be about to expire (the
// agents' token, D-285, has its own, shorter window, and when switched off
// through `disabled` it is reported, never failed, so a revoked agents'
// token left off doesn't turn the drift check red). Pure: it takes
// facts already read (the access module's `facts` output) and returns
// findings, warnings and report lines; the CLI reads them from a plan.
//
// The expiry guard fails only under --drift (the scheduled check). On a PR
// or apply plan it warns, and a token whose generation or secret version the
// same plan changes is reported as being renewed or rotated, so the guard
// never blocks the PR that fixes it.
//
// Usage: node access-assert.mjs <plan.json> [--drift]
// Prints "access: ..." lines; exit 1 on a finding.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DAY = 86400000;
const LIVE = ["ci", "owner", "agent"];

// The read permission each fact needs, named when a read is refused.
export const PERMISSIONS = {
  organization: "Access: Organizations, Identity Providers, and Groups Read",
  applications: "Access: Apps and Policies Read",
  policies: "Access: Apps and Policies Read",
  groups: "Access: Organizations, Identity Providers, and Groups Read",
  service_tokens: "Access: Service Tokens Read",
};
export const DATA_SOURCES = {
  "data.cloudflare_zero_trust_organization.this": "organization",
  "data.cloudflare_zero_trust_access_applications.all": "applications",
  "data.cloudflare_zero_trust_access_policies.all": "policies",
  "data.cloudflare_zero_trust_access_groups.all": "groups",
  "data.cloudflare_zero_trust_access_service_tokens.all": "service_tokens",
};

/** For tofu's error text: which Access permissions the token lacks, if any. */
export function permissionsFromTofuError(text) {
  const out = new Set();
  if (!/\b(403|400|forbidden|unauthori[sz]ed|authentication error)\b/i.test(text)) return [];
  for (const [addr, fact] of Object.entries(DATA_SOURCES)) if (text.includes(addr)) out.add(`${fact}: ${PERMISSIONS[fact]}`);
  return [...out];
}

/** Does an application domain ("host[/path]", maybe with a scheme or `*`) cover `host`? */
export function hostCovers(domain, host) {
  const h = String(domain ?? "").replace(/^[a-z]+:\/\//i, "").split("/")[0].toLowerCase();
  if (!h) return false;
  const re = new RegExp(`^${h.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^.]+")}$`);
  return re.test(host.toLowerCase());
}

/** Token keys (ci, owner, agent, canary) whose generation or token resource the plan changes. */
export function renewalsFromPlan(plan) {
  const out = new Set();
  for (const rc of plan?.resource_changes ?? []) {
    const actions = rc.change?.actions ?? [];
    if (!actions.length || actions.every((a) => a === "no-op" || a === "read")) continue;
    const m = /^module\.access\.(?:terraform_data\.generation|cloudflare_zero_trust_access_service_token\.this)\["(\w+)"\]$/.exec(rc.address ?? "");
    if (m) out.add(m[1]);
  }
  return out;
}

/**
 * facts: the access module's `facts` output. opts: { now, drift, renewing }.
 * Returns { findings: [string], warnings: [string], report: [string] }.
 */
export function assertAccess(facts, { now = Date.now(), drift = false, renewing = new Set() } = {}) {
  const findings = [];
  const warnings = [];
  const report = [];
  const names = facts.names ?? {};
  const tag = facts.tag ?? { key: "environment", value: "staging" };
  const tokens = facts.tokens ?? [];
  const ourTokenNames = new Map(Object.entries(names.tokens ?? {}).map(([k, n]) => [n, k]));
  const ourIds = new Map(tokens.filter((t) => ourTokenNames.has(t.name)).map((t) => [t.id, t.name]));
  const reusable = new Map((facts.policies ?? []).map((p) => [p.id, p]));
  const groups = new Map((facts.groups ?? []).map((g) => [g.id, g]));

  // What in one include rule can admit a staging token, as words.
  const admits = (r, seen = new Set()) => {
    const why = [];
    if (r.any_valid_service_token) why.push("any valid service token");
    if (r.service_token && ourIds.has(r.service_token)) why.push(`staging token ${ourIds.get(r.service_token)}`);
    if (r.service_token_tag && r.service_token_tag.key === tag.key && r.service_token_tag.value === tag.value) why.push(`tag ${tag.key}=${tag.value}`);
    if (r.group && !seen.has(r.group)) {
      seen.add(r.group);
      const g = groups.get(r.group);
      if (!g) why.push(`group ${r.group}, which is unreadable`);
      else for (const w of (g.include ?? []).flatMap((x) => admits(x, seen))) why.push(`group ${g.name} (${w})`);
    }
    return why;
  };

  const host = facts.host;
  const prod = facts.production_host;
  const isOurs = (a) => a.name === names.application && (a.domains ?? []).some((d) => hostCovers(d, host));
  const ours = (facts.applications ?? []).filter(isOurs);
  if (ours.length > 1) findings.push(`more than one application is named ${names.application} on ${host}: ${ours.map((a) => a.id).join(", ")}; only one can be Polyphony's`);
  const oursId = ours.length === 1 ? ours[0].id : null;

  // Non-failing lines give counts only: the plan's log is public (D-06), so
  // another application's or token's name or id appears only on a FAIL line.
  let partlyRead = 0;
  for (const a of facts.applications ?? []) {
    if (a.id === oursId) continue;
    const label = `application ${a.name} (${a.id})`;
    for (const d of a.domains ?? []) {
      for (const h of [host, prod].filter(Boolean)) if (hostCovers(d, h)) findings.push(`${label} covers ${h} (${d}); only Polyphony's own application may cover the staging host, and none the production host`);
    }
    let inline = false;
    for (const p of a.policies ?? []) {
      const full = reusable.get(p.id);
      if (!full) inline = true;
      const why = [...new Set((full ?? p).include?.flatMap((r) => admits(r)) ?? [])];
      if (why.length && p.decision !== "deny") findings.push(`${label} policy ${p.name ?? p.id} admits ${why.join(", ")}: Polyphony's staging tokens must grant nothing outside its own application`);
    }
    if (inline) partlyRead++;
  }
  if (partlyRead) report.push(`${partlyRead} other application${partlyRead === 1 ? " has" : "s have"} application-only policies; their tag selectors aren't readable through the provider (FU-159)`);

  const tagged = tokens.filter((t) => !ourTokenNames.has(t.name) && t.tags?.[tag.key] === tag.value).length;
  if (tagged) report.push(`${tagged} other service token${tagged === 1 ? " is" : "s are"} tagged ${tag.key}=${tag.value} but not admitted: Polyphony's policy includes its own tokens by id`);

  const disabled = new Set(facts.disabled ?? []);
  for (const key of LIVE) {
    const days = Number(key === "agent" ? facts.agent_expiry_warning_days : facts.expiry_warning_days);
    const name = names.tokens?.[key];
    const found = tokens.filter((t) => t.name === name);
    if (renewing.has(key)) { report.push(`${name} is renewed or rotated in this plan; its expiry is checked again after the apply`); continue; }
    // Only the agents' token: staging's deploys need CI's, so a switched-off
    // CI or owner token still fails as before.
    if (key === "agent" && disabled.has(key)) { report.push(`${name} is switched off; renew it with development/scripts/infra/access-rotate.sh agent --renew before turning it on`); continue; }
    if (!found.length) {
      const msg = `${name} is not on the account; the next staging apply creates it`;
      (drift ? findings : warnings).push(msg);
      continue;
    }
    for (const t of found) {
      const left = (Date.parse(t.expires_at) - now) / DAY;
      if (!Number.isFinite(left)) { (drift ? findings : warnings).push(`${name} has no readable expiry`); continue; }
      if (left < days) {
        const msg = `${name} ${left < 0 ? "expired" : "expires"} ${t.expires_at}, within ${days} days: renew it with development/scripts/infra/access-rotate.sh ${key} --renew through a PR`;
        (drift ? findings : warnings).push(msg);
      } else report.push(`${name} expires ${t.expires_at} (${Math.floor(left)} days)`);
    }
  }

  report.push(`strict service token authentication: ${facts.strict_service_token_auth ? "on" : "off"} (account-wide; reported, not required)`);
  return { findings, warnings, report };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const file = args.shift();
  const drift = args.includes("--drift");
  if (!file) { console.error("usage: access-assert.mjs <plan.json> [--drift]"); process.exit(2); }
  let plan;
  try { plan = JSON.parse(readFileSync(file, "utf8")); } catch { console.error("access: the plan JSON could not be read"); process.exit(1); }
  const facts = plan?.planned_values?.outputs?.access_facts?.value;
  if (!facts || typeof facts !== "object") { console.log("access: FAIL: the plan has no access_facts output; the staging root must call the access module"); process.exit(1); }
  const { findings, warnings, report } = assertAccess(facts, { drift, renewing: renewalsFromPlan(plan) });
  for (const r of report) console.log(`access: ${r}`);
  for (const w of warnings) console.log(`access: WARN: ${w}`);
  for (const f of findings) console.log(`access: FAIL: ${f}`);
  if (findings.length) process.exit(1);
  console.log(`access: no other application admits Polyphony's staging tokens or covers ${facts.host} or ${facts.production_host}`);
}
