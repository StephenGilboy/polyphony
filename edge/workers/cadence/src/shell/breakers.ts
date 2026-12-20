// This isolate's breakers (CAD-0007, D-60): per env object, never written
// anywhere shared. After each Motif call, Counterpoint's breakerStep folds
// its outcome: a timeout or a thrown call counts, any answer (a Tool error
// or a malformed one included) closes the breaker, so a caller can't open a
// Motif's circuit by making its own calls fail. Whether a call may go
// through is Counterpoint's too (checkCall's gate holds these breakers).
// An opening is logged once, naming the Motif only (motif_breaker_open).
import { type CallFailure, type HealthPolicy, type IsolateBreakers, breakerStep } from "@polyphony/counterpoint";
import { cadenceLog, logCadence } from "./log.ts";

const EMPTY: IsolateBreakers = Object.freeze({}) as IsolateBreakers;
const held = new WeakMap<object, { breakers: IsolateBreakers }>();

/** This isolate's breakers for `env`. */
export function breakersFor(env: object): IsolateBreakers {
  return held.get(env)?.breakers ?? EMPTY;
}

/** Folds one call's outcome for `motif` (null: it answered) at `now` (Unix seconds), under the snapshot version the call was allowed by. */
export function recordCall(env: Record<string, unknown>, motif: string, failure: CallFailure | null, now: number, snapshotVersion: number, policy: HealthPolicy): void {
  let h = held.get(env);
  if (h === undefined) {
    h = { breakers: EMPTY };
    held.set(env, h);
  }
  const wasOpen = h.breakers[motif]?.open != null;
  const next = breakerStep(h.breakers, motif, failure, now, snapshotVersion, policy);
  if (!next.ok) {
    logCadence(cadenceLog(env), "internal", `breaker:${next.error.type}`);
    return;
  }
  h.breakers = next.value;
  if (!wasOpen && next.value[motif]?.open != null) cadenceLog(env, [motif]).problem("motif_breaker_open", { motif });
}
