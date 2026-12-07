// What a plan would do, without any value (INFRA-0002). Reads `tofu show
// -json` output and returns resource addresses and actions only, so a log
// never shows an attribute, sensitive or not.
//
// Usage:
//   node plan-summary.mjs <plan.json> [--drift]
//     prints the summary; exit 0 = no changes, 2 = changes (in --drift mode
//     any change or drift is a failure: exit 1, naming each resource)
//   node plan-summary.mjs <plan.json> --apply-check [--allow-destroy <address>]...
//     exit 0 = may apply, 3 = nothing to apply, 1 = refused (a delete or
//     replace not named with --allow-destroy)
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ACTION = (actions) => {
  const a = [...actions].sort().join(",");
  if (a === "no-op" || a === "read") return null;
  if (a === "create,delete") return "replace";
  return actions.join(",");
};

/** { changes: [{address, action}], drift: [{address, action}] } */
export function summarizePlan(plan) {
  const changes = [];
  for (const rc of plan.resource_changes ?? []) {
    if (rc.mode === "data") continue;
    const action = ACTION(rc.change?.actions ?? []);
    if (action) changes.push({ address: rc.address, action });
  }
  const drift = [];
  for (const rd of plan.resource_drift ?? []) {
    if (rd.mode === "data") continue;
    const actions = rd.change?.actions ?? [];
    drift.push({ address: rd.address, action: actions.join(",") || "changed" });
  }
  return { changes, drift };
}

/** Addresses whose change deletes something, unless named in `allow`. */
export function refusedDestroys(summary, allow = []) {
  return summary.changes
    .filter((c) => c.action === "delete" || c.action === "replace" || c.action.includes("delete"))
    .filter((c) => !allow.includes(c.address));
}

export function formatSummary(summary) {
  const lines = [];
  for (const d of summary.drift) lines.push(`  drifted: ${d.address} (${d.action})`);
  for (const c of summary.changes) lines.push(`  ${c.action}: ${c.address}`);
  return lines;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const file = args.shift();
  if (!file) { console.error("usage: plan-summary.mjs <plan.json> [--drift | --apply-check [--allow-destroy <address>]...]"); process.exit(2); }
  let drift = false;
  let applyCheck = false;
  const allow = [];
  while (args.length) {
    const a = args.shift();
    if (a === "--drift") drift = true;
    else if (a === "--apply-check") applyCheck = true;
    else if (a === "--allow-destroy") allow.push(args.shift() ?? "");
    else { console.error(`unknown argument: ${a}`); process.exit(2); }
  }
  let plan;
  try { plan = JSON.parse(readFileSync(file, "utf8")); } catch { console.error("the plan JSON could not be read"); process.exit(1); }
  const s = summarizePlan(plan);
  for (const l of formatSummary(s)) console.log(l);
  if (applyCheck) {
    const refused = refusedDestroys(s, allow);
    if (refused.length) {
      for (const r of refused) console.log(`refused: ${r.address} would be ${r.action === "replace" ? "replaced" : "deleted"}; name it with --allow-destroy ${r.address} to allow it`);
      process.exit(1);
    }
    if (!s.changes.length) { console.log("no changes: nothing to apply"); process.exit(3); }
    process.exit(0);
  }
  if (drift) {
    if (s.drift.length || s.changes.length) {
      console.log(`drift: ${s.drift.length + s.changes.length} resource(s) differ from the repo: ${[...s.drift, ...s.changes].map((x) => x.address).join(", ")}`);
      process.exit(1);
    }
    console.log("no changes: the account matches the repo");
    process.exit(0);
  }
  if (!s.changes.length) { console.log("no changes: the account matches the repo"); process.exit(0); }
  console.log(`${s.changes.length} change(s) planned`);
  process.exit(2);
}
