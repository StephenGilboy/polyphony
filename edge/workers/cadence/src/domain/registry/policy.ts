// The Health policy as Cadence reads it (CAD-0006): JSON text in one
// setting, from deploy config per environment (D-06, D-60), never the repo.
// This only checks the shape, exactly Counterpoint's eight keys, each a
// whole number; Counterpoint checks the values on first use (no zero, slow
// below the timeout, max age at least fresh). Pure: the caller reads env.
import type { HealthPolicy } from "@polyphony/counterpoint";

/** The setting the Health policy is read from. */
export const POLICY_SETTING = "CADENCE_HEALTH_POLICY";

const KEYS: readonly (keyof HealthPolicy)[] = [
  "close_after_successes",
  "isolate_cool_down_secs",
  "isolate_open_after",
  "open_after_failures",
  "probe_timeout_ms",
  "slow_probe_ms",
  "snapshot_fresh_secs",
  "snapshot_max_age_secs",
];

/** Why the setting can't be used; never its value. */
// "refused": the shape was right but Counterpoint refused the values.
export type PolicyProblem = "missing" | "not_json" | "wrong_keys" | "not_a_count" | "refused";

export type PolicyRead = { ok: true; policy: HealthPolicy } | { ok: false; problem: PolicyProblem };

/** The Health policy in `text`, or why it can't be used. */
export function readPolicy(text: unknown): PolicyRead {
  if (typeof text !== "string" || text === "") return { ok: false, problem: "missing" };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, problem: "not_json" };
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return { ok: false, problem: "wrong_keys" };
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort();
  if (keys.length !== KEYS.length || keys.some((k, i) => k !== KEYS[i])) return { ok: false, problem: "wrong_keys" };
  if (!KEYS.every((k) => Number.isSafeInteger(o[k]) && (o[k] as number) >= 0)) return { ok: false, problem: "not_a_count" };
  return { ok: true, policy: Object.fromEntries(KEYS.map((k) => [k, o[k]])) as unknown as HealthPolicy };
}
