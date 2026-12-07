// Reads the zone facts from a plan (the zone-facts module's output), adds the
// Page Rules through the API (no data source lists them), and runs the zone
// check (zone-assert.mjs). Read only: one GET, with the token infra-plan.sh
// was given. Prints the report and any finding; exit 1 on a finding.
//
// Usage: node zone-facts.mjs <plan.json>
// Environment: CLOUDFLARE_API_TOKEN; CLOUDFLARE_API_BASE (tests only).
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { assertZone } from "./zone-assert.mjs";

export function factsFromPlan(plan) {
  const outputs = plan?.planned_values?.outputs ?? {};
  const facts = outputs.zone_facts?.value;
  const zoneId = outputs.zone_id?.value;
  if (!facts || typeof facts !== "object") return null;
  return { facts, zoneId };
}

export async function readPageRules(zoneId, token, base, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(`${base}/zones/${encodeURIComponent(zoneId)}/pagerules`, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      redirect: "error",
    });
  } catch {
    return { unreadable: "network" };
  }
  if (!res.ok) return { unreadable: res.status };
  const body = await res.json().catch(() => null);
  if (!body || body.success !== true || !Array.isArray(body.result)) return { unreadable: res.status };
  return body.result.map((r) => ({ id: r.id, status: r.status, targets: r.targets }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const file = process.argv[2];
  if (!file) { console.error("usage: zone-facts.mjs <plan.json>"); process.exit(2); }
  let plan;
  try { plan = JSON.parse(readFileSync(file, "utf8")); } catch { console.error("zone: the plan JSON could not be read"); process.exit(1); }
  const got = factsFromPlan(plan);
  if (!got) { console.log("zone: the plan has no zone_facts output; this root reads no zone"); process.exit(1); }
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const base = process.env.CLOUDFLARE_API_BASE || "https://api.cloudflare.com/client/v4";
  const pageRules = token && got.zoneId ? await readPageRules(got.zoneId, token, base) : { unreadable: "no token" };
  const { findings, report } = assertZone({ ...got.facts, pageRules });
  for (const r of report) console.log(`zone: ${r}`);
  for (const f of findings) console.log(`zone: FAIL: ${f}`);
  if (findings.length) process.exit(1);
  console.log(`zone: nothing touches Polyphony's paths on ${got.facts.host}`);
}
