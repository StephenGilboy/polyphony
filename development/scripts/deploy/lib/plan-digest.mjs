// The production plan's digest and summary (INFRA-0004, D-171). The digest is
// HMAC-SHA256 over the plan's changes in canonical JSON, keyed by an HKDF of
// production's state passphrase, so it binds values without showing them and
// can't be precomputed by someone without the passphrase. It covers resource
// changes that aren't no-op or read (address, actions, after, after_unknown)
// and output changes that aren't no-op; refresh-only drift, prior state and
// the timestamp are left out, so a refresh alone doesn't refuse an approval.
import { createHmac, hkdfSync } from "node:crypto";

export const DIGEST_LABEL = "polyphony/production/plan-digest/v1";

export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v !== null && typeof v === "object") {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v === undefined ? null : v);
}

const changing = (actions) => Array.isArray(actions) && !actions.every((a) => a === "no-op" || a === "read");

export function digestInput(plan) {
  const resources = (plan.resource_changes ?? [])
    .filter((r) => changing(r.change?.actions) || r.change?.importing)
    .map((r) => ({ address: r.address, actions: r.change.actions, after: r.change.after ?? null, after_unknown: r.change.after_unknown ?? null, importing: r.change.importing ?? null }))
    .sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
  const outputs = Object.entries(plan.output_changes ?? {})
    .filter(([, c]) => changing(c.actions))
    .map(([name, c]) => ({ name, actions: c.actions, after: c.after ?? null }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  return { resources, outputs };
}

export function planDigest(plans, passphrase) {
  if (typeof passphrase !== "string" || passphrase === "") throw new Error("the plan digest needs production's state passphrase");
  const key = Buffer.from(hkdfSync("sha256", passphrase, Buffer.alloc(0), DIGEST_LABEL, 32));
  const body = Object.fromEntries(Object.entries(plans).map(([root, p]) => [root, digestInput(p)]));
  return createHmac("sha256", key).update(canonicalJson(body)).digest("hex");
}

/** Addresses and actions only, never a value. */
export function summaryLines(root, plan) {
  const d = digestInput(plan);
  const lines = [
    ...d.resources.map((r) => `${root}: ${r.importing && !changing(r.actions) ? "import" : r.actions.join(",")} ${r.address}`),
    ...d.outputs.map((o) => `${root}: output ${o.actions.join(",")} ${o.name}`),
  ];
  return lines.length ? lines : [`${root}: no changes`];
}
