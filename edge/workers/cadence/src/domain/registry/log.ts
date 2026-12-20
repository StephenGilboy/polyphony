// The registry's log lines (CAD-0006): Motif ids, binding names, state and
// reason codes only, as @polyphony/logging's outcome, motif and reason.
// Never a Motif's answer text, a digest's input, a Subject, a token or the
// Health policy's value (security 4, 5).
import type { Transition } from "@polyphony/counterpoint";
import { POLICY_SETTING, type PolicyProblem } from "./policy.ts";

/**
 * One state change (acceptance 3), in @polyphony/logging's narrow fields:
 * the Motif, and a reason of code words, `<from>:<to>:<reason>`, then
 * `:<via>` when the Owner acted, then `:manifest_changed` when the digest
 * changed (D-305: a line has no free-form fields).
 */
export function transitionLine(motif: string, t: Transition): { readonly outcome: "motif_transition"; readonly motif: string; readonly reason: string } {
  const words: string[] = [t.from, t.to, t.reason];
  if (t.via !== undefined && t.via !== null) words.push(t.via);
  if (t.manifest_changed) words.push("manifest_changed");
  return { outcome: "motif_transition", motif, reason: words.join(":") };
}

/** Why a probe got no answer to judge, as Cadence's own code word. */
export type ProbeProblem = "timed_out" | "threw" | "not_text";

/** A probe that got no usable answer: the binding and a code, never what the Motif said or threw (security 5). */
export function probeFailedLine(binding: string, problem: ProbeProblem): { readonly outcome: "registry_probe_failed"; readonly reason: string } {
  return { outcome: "registry_probe_failed", reason: `${binding}:${problem}` };
}

/** A probe answer the registry didn't apply: its binding's name as the reason, nothing else. */
export function skippedBindingLine(binding: string): { readonly outcome: "registry_binding_skipped"; readonly reason: string } {
  return { outcome: "registry_binding_skipped", reason: binding };
}

/** The Health policy can't be used: the setting's name and the problem, never the value. */
export function policyUnusableLine(problem: PolicyProblem): { readonly outcome: "registry_policy_unusable"; readonly reason: string } {
  return { outcome: "registry_policy_unusable", reason: `${POLICY_SETTING}:${problem}` };
}
