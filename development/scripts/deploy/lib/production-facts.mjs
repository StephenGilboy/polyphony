#!/usr/bin/env node
// Keeps production's deploy facts from `tofu output -json` on stdin
// (CAD-0005): Fermata's Turnstile pair (the fermata_turnstile_sitekey and
// fermata_turnstile_secret outputs, FU-497), each checked against Fermata's
// key shape and never a public test key (D-267), and production's storage ids
// by component (the storage output, as staging's, FER-0004). Writes
// {"sitekey","secret"} and {"d1":{..},"kv":{..}} to the given files (0600,
// new) and prints nothing else; a refusal names the output, never a value.
// Usage: tofu output -json | production-facts.mjs <turnstile-out-file> <storage-out-file>
import { readFileSync, writeFileSync } from "node:fs";
import { turnstileKeyProblem } from "../../environments/lib/rules.mjs";
import { storageFactsFromOutputs } from "./access-facts.mjs";

/** Production's Turnstile pair from tofu's outputs, or the reason it can't be read. */
export function turnstileFactsFromOutputs(outputs) {
  const value = (name) => (outputs !== null && typeof outputs === "object" ? outputs[name]?.value : undefined);
  const sitekey = value("fermata_turnstile_sitekey");
  const secret = value("fermata_turnstile_secret");
  for (const [v, name] of [[sitekey, "fermata_turnstile_sitekey"], [secret, "fermata_turnstile_secret"]]) {
    const problem = turnstileKeyProblem(v, `production's ${name} output`);
    if (problem !== null) return { ok: false, reason: problem };
  }
  if (sitekey === secret) return { ok: false, reason: "production's Turnstile sitekey and secret outputs are the same value" };
  return { ok: true, value: { sitekey, secret } };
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
