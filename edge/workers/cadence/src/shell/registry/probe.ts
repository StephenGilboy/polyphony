// The probe run (CAD-0006 PR 2, D-60, D-160): every scheduled run asks each
// MOTIF_* binding for its manifest at once, each within the Health policy's
// probe timeout, and hands the raw answers to the registry in one call. The
// registry judges and folds them with Counterpoint (FU-254); this file only
// reads, waits, measures and logs. It makes no health decision of its own.
//
// A hung Motif is not cancelled here: binding calls take no AbortSignal, so
// the wait is bounded and a late answer ignored. The callee is cancelled when
// the scheduled run's execution context ends. Nothing is retried in a run.
import { type ProbeAnswer, boundProbeAnswer } from "@polyphony/counterpoint";
import { type ProbeProblem, policyUnusableLine, probeFailedLine, transitionLine } from "../../domain/registry/log.ts";
import { POLICY_SETTING, readPolicy } from "../../domain/registry/policy.ts";
import { cadenceLog, logCadence } from "../log.ts";
import type { RunResult } from "./durable_object.ts";

/** What the probe run needs of the registry: the Durable Object's stub, or the object itself in a test. */
export type ProbeRegistry = {
  recordProbeRun(answers: Record<string, ProbeAnswer>): RunResult | Promise<RunResult>;
};

const TIMED_OUT = Symbol("timed out");

type Probed = { answer: ProbeAnswer; problem?: ProbeProblem };

/** Resolves to `p`'s value, or to TIMED_OUT after `ms`; rejects only if `p` does first. */
function within<T>(p: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

function manifestOf(v: unknown): (() => Promise<unknown>) | undefined {
  if (v === null || (typeof v !== "object" && typeof v !== "function")) return undefined;
  const rpc = v as { manifest?: unknown };
  // Called as a method on the binding: a property of an RPC method (such as .call) would itself be remote.
  return typeof rpc.manifest === "function" ? async () => (rpc as { manifest(): unknown }).manifest() : undefined;
}

/** One binding's raw answer. Never rejects: a throw is TransportFailed, and its message is dropped (security 5). */
async function probeOne(manifest: () => Promise<unknown>, timeoutMs: number): Promise<Probed> {
  const started = Date.now();
  let got: unknown;
  try {
    got = await within(manifest(), timeoutMs);
  } catch {
    return { answer: "TransportFailed", problem: "threw" };
  }
  if (got === TIMED_OUT) return { answer: "TimedOut", problem: "timed_out" };
  if (typeof got !== "string") return { answer: "TransportFailed", problem: "not_text" };
  // An oversized or ill-formed text is swapped for Counterpoint's stand-in before it is copied on (security 1).
  return { answer: boundProbeAnswer({ Answered: { text: got, latency_ms: Date.now() - started } }) };
}

/**
 * One probe run into `registry`. Without a usable Health policy it stores
 * nothing and logs the setting's name (fails closed). Returns what the
 * registry recorded, or undefined when it recorded nothing.
 */
export async function probeRun(env: Record<string, unknown>, registry: ProbeRegistry): Promise<RunResult | undefined> {
  const read = readPolicy(env[POLICY_SETTING]);
  if (!read.ok) {
    const l = policyUnusableLine(read.problem);
    logCadence(cadenceLog(env), l.outcome, l.reason);
    return undefined;
  }
  const timeoutMs = read.policy.probe_timeout_ms;
  const bindings = Object.keys(env)
    .filter((k) => k.startsWith("MOTIF_"))
    .sort()
    .flatMap((b) => {
      const m = manifestOf(env[b]);
      return m === undefined ? [] : [[b, m] as const];
    });
  const probed = await Promise.all(bindings.map(async ([b, m]) => [b, await probeOne(m, timeoutMs)] as const));

  const log = cadenceLog(env);
  const answers: Record<string, ProbeAnswer> = {};
  for (const [b, p] of probed) {
    answers[b] = p.answer;
    if (p.problem !== undefined) {
      const l = probeFailedLine(b, p.problem);
      logCadence(log, l.outcome, l.reason);
    }
  }

  let result: RunResult;
  try {
    result = await registry.recordProbeRun(answers);
  } catch (e) {
    logCadence(log, "registry_unavailable", e instanceof Error ? e.constructor.name : "other");
    return undefined;
  }
  if (result.ok) {
    const named = cadenceLog(env, result.transitions.map((t) => t.motif));
    for (const { motif, transition } of result.transitions) {
      const l = transitionLine(motif, transition);
      named.event(l.outcome, { motif: l.motif, reason: l.reason });
    }
  }
  return result;
}
