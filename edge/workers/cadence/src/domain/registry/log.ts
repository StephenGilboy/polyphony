// The registry's log lines (CAD-0006): Motif ids, binding names, state and
// reason codes only. Never a Motif's answer text, a digest's input, a
// Subject, a token or the Health policy's value (security 4, 5).
import type { Transition } from "@polyphony/counterpoint";
import { POLICY_SETTING, type PolicyProblem } from "./policy.ts";

/** One state change (acceptance 3): Motif, from, to, reason, whether the manifest changed, and how the Owner acted if it was the Owner. */
export function transitionLine(motif: string, t: Transition): Record<string, unknown> {
  const line: Record<string, unknown> = { event: "motif_transition", motif, from: t.from, to: t.to, reason: t.reason, manifest_changed: t.manifest_changed };
  if (t.via !== undefined && t.via !== null) line.via = t.via;
  return line;
}

/** A probe answer the registry didn't apply: its binding's name as the reason, nothing else. */
export function skippedBindingLine(binding: string): { readonly outcome: "registry_binding_skipped"; readonly reason: string } {
  return { outcome: "registry_binding_skipped", reason: binding };
}

/** The Health policy can't be used: the setting's name and the problem, never the value. */
export function policyUnusableLine(problem: PolicyProblem): { readonly outcome: "registry_policy_unusable"; readonly reason: string } {
  return { outcome: "registry_policy_unusable", reason: `${POLICY_SETTING}:${problem}` };
}
