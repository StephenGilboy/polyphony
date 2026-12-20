#!/usr/bin/env node
// Keeps production's deploy facts from `tofu output -json` on stdin
// (CAD-0005): each Worker's Turnstile pair (the <component>_turnstile_sitekey
// and <component>_turnstile_secret outputs: Fermata's, FU-497, and
// Overture's chat, OVT-0007), each checked against the key shape and never a
// public test key (D-267), and production's storage ids by component (the
// storage output, as staging's, FER-0004). A component with neither output
// is left out (its widget isn't made yet: the dry run before the apply asks
// whether this run makes it, and the deploy after the apply refuses it).
// Writes {"<component>":{"sitekey","secret"}} and {"d1":{..},"kv":{..}} to the
// given files (0600, new) and prints nothing else; a refusal names the
// output, never a value.
// Usage: tofu output -json | production-facts.mjs <turnstile-out-file> <storage-out-file>
import { readFileSync, writeFileSync } from "node:fs";
import { turnstileKeyProblem } from "../../environments/lib/rules.mjs";
import { storageFactsFromOutputs } from "./access-facts.mjs";

/** The Workers with a production Turnstile widget, each the component of its outputs' names. */
export const TURNSTILE_COMPONENTS = Object.freeze(["fermata", "overture"]);
/** A component's two output names. */
export const turnstileOutputs = (c) => [`${c}_turnstile_sitekey`, `${c}_turnstile_secret`];

/** Production's Turnstile pairs from tofu's outputs, by component (a component with neither output left out), or the reason one can't be read. */
export function turnstileFactsFromOutputs(outputs) {
  const value = (name) => (outputs !== null && typeof outputs === "object" ? outputs[name]?.value : undefined);
  const pairs = {};
  const seen = new Set();
  for (const c of TURNSTILE_COMPONENTS) {
    const [sitekeyName, secretName] = turnstileOutputs(c);
    const sitekey = value(sitekeyName);
    const secret = value(secretName);
    if (sitekey === undefined && secret === undefined) continue;
    for (const [v, name] of [[sitekey, sitekeyName], [secret, secretName]]) {
      const problem = turnstileKeyProblem(v, `production's ${name} output`);
      if (problem !== null) return { ok: false, reason: problem };
    }
    if (sitekey === secret) return { ok: false, reason: `production's ${c} Turnstile sitekey and secret outputs are the same value` };
    if (seen.has(sitekey) || seen.has(secret)) return { ok: false, reason: `production's ${c} Turnstile outputs repeat another widget's key; each Worker has its own widget (D-46)` };
    seen.add(sitekey).add(secret);
    pairs[c] = { sitekey, secret };
  }
  return { ok: true, value: pairs };
}

if (import.meta.main) {
  const [turnstileOut, storageOut, ...extra] = process.argv.slice(2);
  if (!turnstileOut || !storageOut || extra.length) {
    console.error("usage: tofu output -json | production-facts.mjs <turnstile-out-file> <storage-out-file>");
    process.exit(2);
  }
  let outputs;
  try {
    outputs = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    console.error("production-facts: tofu's outputs are not JSON");
    process.exit(1);
  }
  const t = turnstileFactsFromOutputs(outputs);
  if (!t.ok) {
    console.error(`production-facts: ${t.reason}`);
    process.exit(1);
  }
  const s = storageFactsFromOutputs(outputs, "production");
  if (!s.ok) {
    console.error(`production-facts: ${s.reason}`);
    process.exit(1);
  }
  writeFileSync(turnstileOut, JSON.stringify(t.value), { flag: "wx", mode: 0o600 });
  writeFileSync(storageOut, JSON.stringify(s.value), { flag: "wx", mode: 0o600 });
}
