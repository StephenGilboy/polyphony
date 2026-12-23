// What a plan would do, without any value (INFRA-0002). Reads `tofu show
// -json` output and returns resource addresses and actions, and for an
// update the names of the top-level attributes that change, so a log never
// shows an attribute's value, sensitive or not. The names come from the
// provider's schema; nothing inside an attribute (a map key, a list item)
// is printed. An import counts as a change
// (OpenTofu's JSON plan marks it `no-op` with `change.importing`), and so does
// an output that isn't `no-op`, so neither can hide behind "no changes".
// Whether a change destroys something is decided from tofu's own actions
// (any "delete"), never from the label, so an import that also replaces is
// refused like any other replace.
//
// Usage:
//   node plan-summary.mjs <plan.json> [--tofu-exit <rc>] [--drift [--behind-approval]]
//     prints the summary; exit 0 = no changes, 2 = changes (in --drift mode
//     any change or drift is a failure: exit 1, naming each resource).
//     --behind-approval is for a root only the Owner's approval changes
//     (production, shared): a planned change there is a merge that waits for
//     its deploy, so it is named and passes. What moved in the account
//     fails: a managed resource (tofu's drift), and an output that reads
//     the account, since tofu shows a data source's change only there (FU-912).
//     --tofu-exit is `tofu plan -detailed-exitcode`'s code: 2 means changes
//     even when the summary finds none, so it never says "no changes" then.
//   node plan-summary.mjs <plan.json> --apply-check [--tofu-exit <rc>] [--allow-destroy <address>]...
//     exit 0 = may apply, 3 = nothing to apply, 1 = refused (a delete or
//     replace not named with --allow-destroy, or tofu's exit 2 with nothing
//     the summary can name). A staging service token's replace is allowed
//     when the same plan updates its generation (INFRA-0005). Without --tofu-exit an empty summary says only
//     that nothing it can name changes, never "no changes".
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { declaredQueueUse } from "./queue-use.mjs";

const ACTION = (actions) => {
  const a = [...actions].sort().join(",");
  if (a === "no-op" || a === "read") return null;
  if (a === "create,delete") return "replace";
  return actions.join(",");
};

const unknownSomewhere = (v) => v === true || (v !== null && typeof v === "object" && Object.values(v).some(unknownSomewhere));
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * The top-level attribute names an update changes, sorted: those whose
 * value differs, and those only known after apply (marked so). Empty
 * unless both sides are objects (a create or delete has nothing to compare).
 */
export function changedAttributes(change) {
  const before = change?.before;
  const after = change?.after;
  if (!isObject(before) || !isObject(after)) return [];
  const unknown = isObject(change.after_unknown) ? change.after_unknown : {};
  const names = new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(unknown)]);
  const out = [];
  for (const k of [...names].sort()) {
    if (unknownSomewhere(unknown[k])) out.push(`${k} (known after apply)`);
    else if (JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)) out.push(k);
  }
  return out;
}

// FU-681: attributes the provider computes from use, which change on every
// refresh without anyone touching the resource (a D1 database's size and
// table count, a notification policy's timestamps). Drift in only these,
// by exact name and resource type, is reported as ignored, never as drift.
// A drift that names any other attribute, or none, still fails; planned
// changes are never filtered.
export const COMPUTED_DRIFT = Object.freeze({
  cloudflare_d1_database: Object.freeze(["file_size", "num_tables"]),
  cloudflare_notification_policy: Object.freeze(["created", "modified"]),
});

const resourceType = (rd) => rd.type ?? /(?:^|\.)([a-z0-9_]+)\.[A-Za-z0-9_-]+(?:\[[^\]]*\])?$/.exec(rd.address ?? "")?.[1];

// FU-912: attributes a Worker's own deploy moves on a queue OpenTofu made.
// They are ignored only when every producer and consumer the account now
// shows is one edge/workers declares, and none it declares has gone.
const QUEUE_USE = Object.freeze(["consumers", "consumers_total_count", "modified_on", "producers", "producers_total_count"]);

/** True when a queue's drift is only the repo's own Workers binding it. use: declaredQueueUse(). */
export function onlyDeclaredQueueUse(type, attributes, change, use) {
  if (type !== "cloudflare_queue" || !attributes.length || !attributes.every((a) => QUEUE_USE.includes(a))) return false;
  const name = change.after?.queue_name;
  if (!use || !Object.hasOwn(use, name)) return false;
  const declared = use[name];
  return [["producers", "script"], ["consumers", "script_name"]].every(([kind, key]) => {
    const names = (side) => (side?.[kind] ?? []).map((x) => (x?.type === "worker" ? (x[key] ?? x.script) : undefined));
    const now = names(change.after);
    const total = change.after[`${kind}_total_count`];
    // A consumer that stays keeps its settings: retries, dead letter queue.
    const id = (x) => x?.[key] ?? x?.script;
    const kept = (side) => new Map((side?.[kind] ?? []).map((x) => [id(x), JSON.stringify(x)]));
    const was = kept(change.before);
    for (const [n, text] of kept(change.after)) if (was.has(n) && was.get(n) !== text) return false;
    return now.every((n) => declared[kind].includes(n))
      && names(change.before).every((n) => !declared[kind].includes(n) || now.includes(n))
      && (total === undefined || total === null || total === now.length);
  });
}

/** True when a drift names attributes and every one is computed for its type. */
export function onlyComputedDrift(type, attributes) {
  const computed = Object.hasOwn(COMPUTED_DRIFT, type) ? COMPUTED_DRIFT[type] : [];
  return attributes.length > 0 && attributes.every((a) => computed.includes(a));
}

/** { changes: [{address, action, destroys, attributes?}], drift: [{address, action}], ignoredDrift: [{address, action, attributes, why}], outputs: [{name, action}] } */
export function summarizePlan(plan, { queueUse } = {}) {
  const changes = [];
  for (const rc of plan.resource_changes ?? []) {
    if (rc.mode === "data") continue;
    const actions = rc.change?.actions ?? [];
    let action = ACTION(actions);
    if (rc.change?.importing) action = action ? `import,${action}` : "import";
    if (!action) continue;
    const c = { address: rc.address, action, destroys: actions.includes("delete") };
    const attributes = actions.includes("update") ? changedAttributes(rc.change) : [];
    if (attributes.length) c.attributes = attributes;
    changes.push(c);
  }
  const outputs = [];
  for (const [name, oc] of Object.entries(plan.output_changes ?? {})) {
    const action = ACTION(oc?.actions ?? []);
    if (action) outputs.push({ name, action });
  }
  const drift = [];
  const ignoredDrift = [];
  for (const rd of plan.resource_drift ?? []) {
    if (rd.mode === "data") continue;
    const actions = rd.change?.actions ?? [];
    const d = { address: rd.address, action: actions.join(",") || "changed" };
    const attributes = changedAttributes(rd.change);
    if (attributes.length) d.attributes = attributes;
    if (onlyComputedDrift(resourceType(rd), attributes)) ignoredDrift.push({ ...d, why: "provider-computed" });
    else if (onlyDeclaredQueueUse(resourceType(rd), attributes, rd.change, queueUse)) ignoredDrift.push({ ...d, why: "declared in edge/workers" });
    else drift.push(d);
  }
  return { changes, drift, ignoredDrift, outputs };
}

/** Every change and output change, as one list (outputs as `output.<name>`). */
export const allChanges = (summary) => [...summary.changes, ...(summary.outputs ?? []).map((o) => ({ address: `output.${o.name}`, action: o.action }))];

// INFRA-0005: a staging service token is renewed by replacing it, and the
// reviewed trigger is its generation in terraform.tfvars. So a replace of
// the token is allowed exactly when the same plan updates that token's
// generation; nothing has to carry --allow-destroy from a PR into CI.
const TOKEN_ADDRESS = /^module\.access\.cloudflare_zero_trust_access_service_token\.this\["(\w+)"\]$/;
const generationAddress = (k) => `module.access.terraform_data.generation["${k}"]`;

/** Token replaces that their own generation bump in the same plan allows. */
export function generationRenewals(summary) {
  return summary.changes.filter((c) => {
    const m = TOKEN_ADDRESS.exec(c.address);
    return m && c.action === "replace" && summary.changes.some((g) => g.address === generationAddress(m[1]) && g.action === "update");
  });
}

/**
 * Addresses whose change deletes something, unless named in `allow` or
 * allowed by a generation bump. Outputs delete nothing in the account.
 */
export function refusedDestroys(summary, allow = []) {
  const renewed = new Set(generationRenewals(summary).map((c) => c.address));
  return summary.changes
    .filter((c) => c.destroys)
    .filter((c) => !allow.includes(c.address) && !renewed.has(c.address));
}

// FU-912: the outputs of the roots behind the approval (production, shared)
// that follow only managed resources, so a change to one is a merge waiting
// for its deploy. Any other output, a new one too, counts as reading the
// account until someone checks it and adds it here.
export const WAITING_OUTPUTS = Object.freeze([
  "alert_policies", "fermata_turnstile_secret", "fermata_turnstile_sitekey",
  "overture_turnstile_secret", "overture_turnstile_sitekey", "state_buckets", "storage",
]);

/** The output changes that may come from the account, as `output.<name>`: neither listed above nor removed from the code. */
export function accountOutputs(summary, plan) {
  const code = plan.configuration?.root_module;
  const removed = (o) => o.action === "delete" && isObject(code) && !Object.hasOwn(code.outputs ?? {}, o.name);
  return summary.outputs.filter((o) => !WAITING_OUTPUTS.includes(o.name) && !removed(o)).map((o) => `output.${o.name}`);
}

/** Whether the state the plan started from holds any managed resource. */
export function stateHoldsResources(plan) {
  const has = (m) => (m?.resources ?? []).some((r) => r.mode === "managed") || (m?.child_modules ?? []).some(has);
  return has(plan.prior_state?.values?.root_module);
}

export function formatSummary(summary) {
  const lines = [];
  for (const d of summary.ignoredDrift ?? []) lines.push(`  ignored drift: ${d.address} (${d.why}: ${d.attributes.join(", ")})`);
  for (const d of summary.drift) lines.push(`  drifted: ${d.address} (${d.action}${d.attributes ? `; changes: ${d.attributes.join(", ")}` : ""})`);
  for (const c of summary.changes) lines.push(`  ${c.action}: ${c.address}${c.attributes ? ` (changes: ${c.attributes.join(", ")})` : ""}`);
  for (const o of summary.outputs ?? []) lines.push(`  output ${o.action}: ${o.name}`);
  return lines;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const file = args.shift();
  if (!file) { console.error("usage: plan-summary.mjs <plan.json> [--tofu-exit <rc>] [--drift [--behind-approval] | --apply-check [--allow-destroy <address>]...]"); process.exit(2); }
  let drift = false;
  let behindApproval = false;
  let applyCheck = false;
  let tofuExit = null;
  const allow = [];
  while (args.length) {
    const a = args.shift();
    if (a === "--drift") drift = true;
    else if (a === "--behind-approval") behindApproval = true;
    else if (a === "--apply-check") applyCheck = true;
    else if (a === "--tofu-exit") tofuExit = args.shift() ?? "";
    else if (a === "--allow-destroy") allow.push(args.shift() ?? "");
    else { console.error(`unknown argument: ${a}`); process.exit(2); }
  }
  let plan;
  try { plan = JSON.parse(readFileSync(file, "utf8")); } catch { console.error("the plan JSON could not be read"); process.exit(1); }
  // Without the Worker configs nothing excuses a queue's bindings, so say why.
  let queueUse;
  try { queueUse = declaredQueueUse(fileURLToPath(new URL("../../../..", import.meta.url))); } catch (e) { console.error(`queues: ${e.message}`); }
  const s = summarizePlan(plan, { queueUse });
  for (const l of formatSummary(s)) console.log(l);
  if (applyCheck) {
    for (const r of generationRenewals(s)) console.log(`allowed: ${r.address} is replaced by its generation bump`);
    const refused = refusedDestroys(s, allow);
    if (refused.length) {
      for (const r of refused) console.log(`refused: ${r.address} would be ${r.action.endsWith("replace") ? "replaced" : "deleted"}; name it with --allow-destroy ${r.address} to allow it`);
      process.exit(1);
    }
    if (!allChanges(s).length) {
      if (tofuExit === "2") { console.log("refused: tofu reports changes the summary doesn't name; read tofu's own plan output"); process.exit(1); }
      console.log(tofuExit === "0" ? "no changes: nothing to apply" : "nothing the summary can name changes: nothing to apply");
      process.exit(3);
    }
    process.exit(0);
  }
  const unnamed = tofuExit === "2" && !s.drift.length && !allChanges(s).length;
  if (unnamed) {
    console.log(`${drift ? "drift: " : ""}tofu reports changes the summary doesn't name; read tofu's own plan output${drift ? "" : " before applying"}`);
    process.exit(drift ? 1 : 2);
  }
  if (drift) {
    const planned = allChanges(s).map((x) => x.address);
    let moved = [...s.drift.map((x) => x.address), ...planned];
    if (behindApproval && moved.length) {
      // A lost or emptied state looks like a root nothing was ever deployed to.
      if (!stateHoldsResources(plan)) console.log("the state holds no resource: this root was never deployed, or its state is lost");
      else {
        moved = [...s.drift.map((x) => x.address), ...accountOutputs(s, plan)];
        const waiting = planned.filter((a) => !moved.includes(a));
        const list = `${waiting.length} planned change(s) not applied: ${waiting.join(", ")}`;
        if (!moved.length) {
          console.log(`no drift: no managed resource and no setting the code reads has moved; ${list}`);
          process.exit(0);
        }
        if (waiting.length) console.log(list);
      }
    }
    if (moved.length) {
      console.log(`drift: ${moved.length} resource(s) or output(s) differ from the repo: ${moved.join(", ")}`);
      process.exit(1);
    }
    console.log("no changes: the account matches the repo");
    process.exit(0);
  }
  const n = allChanges(s).length;
  if (!n) { console.log("no changes: the account matches the repo"); process.exit(0); }
  console.log(`${n} change(s) planned`);
  process.exit(2);
}
