#!/usr/bin/env node
// Keeps staging's Access facts from `tofu output -json` on stdin
// (CAD-0002): access_team_domain and access_aud, and CI's token's client id
// from access_tokens (D-280, INFRA-0007), and the capture address from
// mail_capture_address, each checked against the shapes the guard and the
// Workers accept. Writes {"teamDomain","aud","ciClientId","mailCaptureAddress"} to the
// given file (0600, new) and prints nothing else; a refusal names the
// output, never a value.
//
// With a second file, it also keeps staging's storage ids by component
// (FER-0004, FU-450): the storage output's d1 and kv maps, each id checked
// against the shape the guard fills, written as {"d1":{..},"kv":{..}} for
// the guard's POLYPHONY_STORAGE_IDS.
// Usage: tofu output -json | access-facts.mjs <out-file> [<storage-out-file>]
import { readFileSync, writeFileSync } from "node:fs";
import { ACCESS_AUD_RE, ACCESS_CLIENT_ID_RE, ACCESS_TEAM_RE, MAIL_CAPTURE_LOCAL_RE, STORAGE_ID_RE } from "../../environments/lib/rules.mjs";

/** The facts from tofu's outputs, or the reason they can't be read. */
export function accessFactsFromOutputs(outputs) {
  const value = (name) => (outputs !== null && typeof outputs === "object" ? outputs[name]?.value : undefined);
  const teamDomain = value("access_team_domain");
  const aud = value("access_aud");
  if (typeof teamDomain !== "string" || !ACCESS_TEAM_RE.test(teamDomain)) return { ok: false, reason: "staging's state has no well-formed access_team_domain output" };
  if (typeof aud !== "string" || !ACCESS_AUD_RE.test(aud)) return { ok: false, reason: "staging's state has no well-formed access_aud output" };
  const ciClientId = value("access_tokens")?.ci?.client_id;
  if (typeof ciClientId !== "string" || !ACCESS_CLIENT_ID_RE.test(ciClientId)) return { ok: false, reason: "staging's state has no well-formed CI client id in the access_tokens output" };
  // Staging's capture address (INFRA-0007): one plain word at a host. The
  // guard checks the host is staging's when it fills the placeholder.
  const mailCaptureAddress = value("mail_capture_address");
  const parts = typeof mailCaptureAddress === "string" ? mailCaptureAddress.split("@") : [];
  if (parts.length !== 2 || !MAIL_CAPTURE_LOCAL_RE.test(parts[0]) || !/^[a-z0-9.-]+$/.test(parts[1])) return { ok: false, reason: "staging's state has no well-formed mail_capture_address output" };
  return { ok: true, value: { teamDomain, aud, ciClientId, mailCaptureAddress } };
}

/** An environment's storage ids by component from tofu's outputs (staging's unless named; production's since CAD-0005), or the reason they can't be read. */
export function storageFactsFromOutputs(outputs, env = "staging") {
  const storage = outputs !== null && typeof outputs === "object" ? outputs.storage?.value : undefined;
  if (storage === null || typeof storage !== "object") return { ok: false, reason: `${env}'s state has no storage output` };
  const out = { d1: {}, kv: {} };
  for (const kind of ["d1", "kv"]) {
    const map = storage[kind] ?? {};
    if (map === null || typeof map !== "object" || Array.isArray(map)) return { ok: false, reason: `${env}'s storage output has no ${kind} map` };
    for (const [key, id] of Object.entries(map)) {
      if (!/^[a-z][a-z0-9-]*$/.test(key) || typeof id !== "string" || !STORAGE_ID_RE[kind].test(id)) return { ok: false, reason: `${env}'s storage output has a malformed ${kind} id` };
      out[kind][key] = id;
    }
  }
  return { ok: true, value: out };
}

if (import.meta.main) {
  const out = process.argv[2];
  const storageOut = process.argv[3];
  if (!out || process.argv.length > 4) {
    console.error("usage: tofu output -json | access-facts.mjs <out-file> [<storage-out-file>]");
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
  if (storageOut) {
    const s = storageFactsFromOutputs(outputs);
    if (!s.ok) {
      console.error(`access-facts: ${s.reason}`);
      process.exit(1);
    }
    writeFileSync(storageOut, JSON.stringify(s.value), { flag: "wx", mode: 0o600 });
  }
}
