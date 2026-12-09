#!/usr/bin/env node
// Keeps staging's two Access facts from `tofu output -json` on stdin
// (CAD-0002): access_team_domain and access_aud, each checked against the
// shapes the guard and Cadence accept. Writes {"teamDomain","aud"} to the
// given file (0600, new) and prints nothing else; a refusal names the
// output, never a value.
// Usage: tofu output -json | access-facts.mjs <out-file>
import { readFileSync, writeFileSync } from "node:fs";
import { ACCESS_AUD_RE, ACCESS_TEAM_RE } from "../../environments/lib/rules.mjs";

/** The facts from tofu's outputs, or the reason they can't be read. */
export function accessFactsFromOutputs(outputs) {
  const value = (name) => (outputs !== null && typeof outputs === "object" ? outputs[name]?.value : undefined);
  const teamDomain = value("access_team_domain");
  const aud = value("access_aud");
  if (typeof teamDomain !== "string" || !ACCESS_TEAM_RE.test(teamDomain)) return { ok: false, reason: "staging's state has no well-formed access_team_domain output" };
  if (typeof aud !== "string" || !ACCESS_AUD_RE.test(aud)) return { ok: false, reason: "staging's state has no well-formed access_aud output" };
  return { ok: true, value: { teamDomain, aud } };
}

if (import.meta.main) {
  const out = process.argv[2];
  if (!out || process.argv.length !== 3) {
    console.error("usage: tofu output -json | access-facts.mjs <out-file>");
    process.exit(2);
  }
  let outputs;
  try {
    outputs = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    console.error("access-facts: tofu's outputs are not JSON");
    process.exit(1);
  }
  const r = accessFactsFromOutputs(outputs);
  if (!r.ok) {
    console.error(`access-facts: ${r.reason}`);
    process.exit(1);
  }
  writeFileSync(out, JSON.stringify(r.value), { flag: "wx", mode: 0o600 });
}
