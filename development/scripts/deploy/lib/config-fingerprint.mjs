// The config fingerprint (PLAT-0021, D-373): production-plan runs the
// release dry run with its mirror of production's variables, and production
// deploys only if its own variables give the same fingerprint. HMAC-SHA256
// over every mirrored name (an absent one as null), keyed by an HKDF of
// production's state passphrase with its own label, in the g..v job-output
// form (FU-638). The parts name a variable with a keyed 12-letter part, so
// comparing the two jobs' lines names what differs and no value can be read
// back or confirmed by guessing.
import { createHmac } from "node:crypto";
import { canonicalJson, hkdfKey, jobOutputDigest, keyedPart } from "./plan-digest.mjs";

export const FINGERPRINT_LABEL = "polyphony/production/config-fingerprint/v1";
const G_TO_V = /^[g-v]{64}$/;

function input(names, env) {
  if (!Array.isArray(names) || names.length === 0) throw new Error("the config fingerprint needs the mirrored names");
  return Object.fromEntries([...names].sort().map((n) => [n, typeof env[n] === "string" && env[n] !== "" ? env[n] : null]));
}

const key = (passphrase) => hkdfKey(passphrase, FINGERPRINT_LABEL, "the config fingerprint");

/** -> the fingerprint in g..v (64 letters). */
export function configFingerprint(names, env, passphrase) {
  return jobOutputDigest(createHmac("sha256", key(passphrase)).update(canonicalJson(input(names, env))).digest("hex"));
}

/** A key check and one keyed part per name: `<NAME> <12 letters>`. */
export function fingerprintParts(names, env, passphrase) {
  const k = key(passphrase);
  const vals = input(names, env);
  return [`key check: ${keyedPart(k, "polyphony/production/config-fingerprint/key-check")}`, ...Object.entries(vals).map(([n, v]) => `${n} ${keyedPart(k, { name: n, value: v })}`)];
}

/** null when it matches; otherwise the refusal lines, naming each variable whose part differs from the approved run's. */
export function fingerprintProblem({ names, env, passphrase, approved, approvedParts = [] }) {
  if (typeof approved !== "string" || !G_TO_V.test(approved)) return ["production-plan's config fingerprint is missing or not in the job-output form; start a fresh deploy"];
  if (configFingerprint(names, env, passphrase) === approved) return null;
  const mine = fingerprintParts(names, env, passphrase);
  const theirs = new Set(approvedParts);
  const differ = mine.filter((l) => !l.startsWith("key check:") && approvedParts.length && !theirs.has(l)).map((l) => l.split(" ")[0]);
  return [
    `production's variables differ from the ones production-plan checked before the approval${differ.length ? `: ${differ.join(", ")}` : ""}`,
    "run the bootstrap (it copies production's variables to production-plan), then start a fresh deploy",
    ...mine.map((l) => `config part: ${l}`),
  ];
}
