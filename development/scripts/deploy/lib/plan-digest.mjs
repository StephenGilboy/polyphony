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

/** An HMAC key from production's state passphrase, one label per use (the plan digest, the config fingerprint of D-373). */
export function hkdfKey(passphrase, label, what) {
  if (typeof passphrase !== "string" || passphrase === "") throw new Error(`${what} needs production's state passphrase`);
  return Buffer.from(hkdfSync("sha256", passphrase, Buffer.alloc(0), label, 32));
}

const digestKey = (passphrase) => hkdfKey(passphrase, DIGEST_LABEL, "the plan digest");

export function planDigest(plans, passphrase) {
  const key = digestKey(passphrase);
  const body = Object.fromEntries(Object.entries(plans).map(([root, p]) => [root, digestInput(p)]));
  return createHmac("sha256", key).update(canonicalJson(body)).digest("hex");
}

// GitHub drops a job output that contains any secret's value, whole. A short
// numeric secret (the budget alert limit) turns up inside a hex digest in
// about one run in five, so the production job got no digest and refused
// (FU-638). The job output, and the summary that shows it, carry the digest
// with each hex digit moved to g..v: no digit and no hex letter, so no numeric
// or hex secret (account and zone ids) can ever appear in it.
const HEX = "0123456789abcdef";
const OUTPUT_ALPHABET = "ghijklmnopqrstuv";

export function jobOutputDigest(hex) {
  if (typeof hex !== "string" || !/^[0-9a-f]{64}$/.test(hex)) throw new Error("not a plan digest");
  return toOutput(hex);
}
const toOutput = (hex) => [...hex].map((c) => OUTPUT_ALPHABET[HEX.indexOf(c)]).join("");

/** The copies production-plan named, { component: set } (or OUTSIDE for one to look for at Backblaze), as a job output: in the same letters, for the same reason, and readable back. */
export const copiesOutput = (named) => toOutput(Buffer.from(JSON.stringify(Object.fromEntries(named.map((r) => [r.component, r.set])))).toString("hex"));

/** What copiesOutput wrote. Throws for anything else, a missing one included: then nobody can tell what was approved. */
export function approvedCopies(text) {
  try {
    if (!/^([g-v]{2})+$/.test(text)) throw new Error("other letters");
    const found = JSON.parse(Buffer.from([...text].map((c) => HEX[OUTPUT_ALPHABET.indexOf(c)]).join(""), "hex").toString());
    if (Object.values(found).every((set) => typeof set === "string")) return found;
  } catch {
    // Said below.
  }
  throw new Error("no list from production-plan of the copies it named");
}

// FU-665: the digest in parts, for when production's re-plan doesn't match the
// one Stephen approved. Both jobs print the same lines: a key check (the HMAC
// key, so one passphrase copy differing from the other shows on its own line)
// and each change's address with a 12-letter keyed fingerprint of what the
// digest covers for it. Comparing the two jobs' lines names what differs;
// nothing here can be read back to a value.
export const keyedPart = (key, v) => jobOutputDigest(createHmac("sha256", key).update(canonicalJson(v)).digest("hex")).slice(0, 12);
const PART = keyedPart;

export function digestParts(plans, passphrase) {
  const key = digestKey(passphrase);
  const lines = [`key check: ${PART(key, "polyphony/production/plan-digest/key-check")}`];
  for (const [root, p] of Object.entries(plans).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const d = digestInput(p);
    for (const r of d.resources) lines.push(`${root}: ${r.address} ${PART(key, r)}`);
    for (const o of d.outputs) lines.push(`${root}: output ${o.name} ${PART(key, o)}`);
  }
  return lines;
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
