// Read-only checks before the probe deploys or runs (INFRA-0005): no real
// Polyphony Worker may already hold D-44's staging routes (FU-153 runs
// before CAD-0002's first staging deploy), and the canary must not have
// expired (step 4 proves revocation, not expiry).
//
// Usage: node lib/guard.mjs <host>
// Environment: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_ZONE_ID;
// CLOUDFLARE_API_BASE (tests only). Prints names, never a secret.
import { pathToFileURL } from "node:url";

export const PROBE_WORKER = "polyphony-accessprobe-staging";
export const CANARY = "polyphony-canary-staging";
// D-44's Cadence and Fermata patterns, the host their only variable.
export const PATTERNS = ["/mcp*", "/.well-known/oauth-protected-resource/mcp*", "/oauth*", "/.well-known/oauth-authorization-server*", "/.well-known/openid-configuration*"];
export const routesFor = (host) => PATTERNS.map((p) => `${host}${p}`);

/** Routes on the host's probe paths held by something other than the probe. */
export function holders(routes, host) {
  const ours = new Set(routesFor(host));
  return routes.filter((r) => ours.has(r.pattern) && r.script !== PROBE_WORKER).map((r) => `${r.pattern} -> ${r.script ?? "(no Worker)"}`);
}

/** Findings about the canary token: missing, or expired or expiring within a day. */
export function canaryProblems(tokens, now = Date.now()) {
  const c = tokens.filter((t) => t.name === CANARY);
  if (!c.length) return [`${CANARY} is not on the account; INFRA-0004's first staging apply creates it`];
  return c.filter((t) => !t.expires_at || Date.parse(t.expires_at) - now < 86400000).map(() => `${CANARY} has expired or expires within a day: renew it first (development/scripts/infra/access-rotate.sh canary --renew, through a PR), so step 4 proves revocation, not expiry`);
}

async function api(path) {
  const base = process.env.CLOUDFLARE_API_BASE || "https://api.cloudflare.com/client/v4";
  const res = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` }, redirect: "error" });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.success) throw new Error(`${path.replace(/[0-9a-f]{32}/g, "<id>")} is unreadable (HTTP ${res.status})`);
  return body.result;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const host = process.argv[2];
  for (const v of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_ZONE_ID"]) if (!process.env[v]) { console.error(`error: ${v} is not set`); process.exit(2); }
  try {
    const routes = await api(`/zones/${process.env.CLOUDFLARE_ZONE_ID}/workers/routes`);
    const tokens = await api(`/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/access/service_tokens?name=${CANARY}`);
    const problems = [...holders(routes, host).map((h) => `a real Worker holds ${h}: the probe runs only before CAD-0002's first staging deploy (FU-153)`), ...canaryProblems(tokens)];
    for (const p of problems) console.log(`refused: ${p}`);
    if (problems.length) process.exit(1);
    console.log(`preflight: ${host}'s probe paths are free and the canary is current`);
  } catch (e) {
    console.log(`refused: ${e.message}`);
    process.exit(1);
  }
}
