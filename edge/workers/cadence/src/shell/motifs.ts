// Motif discovery (CAD-0002; FU-141): every env binding named MOTIF_* is a
// Motif. Counterpoint names its Motif (motifForBinding, never lowercased
// here) and accepts its manifest once per isolate (acceptManifest: an
// incompatible Contract, a reserved id such as cadence, a manifest naming
// another Motif or its Tools, or a second binding for one Motif is refused).
// A refused Motif is left out and logged once; a manifest that can't be
// fetched is asked for again after MANIFEST_RETRY_MS, never cached (D-60).
import { BoundMotifs, motifForBinding } from "@polyphony/counterpoint";
import { MANIFEST_RETRY_MS, MANIFEST_TIMEOUT_MS } from "../domain/limits.ts";
import { cadenceLog, logCadence } from "./log.ts";

/** A Motif as Cadence reaches it over a service binding. */
export type MotifRpc = {
  manifest(): Promise<string>;
  call(signedClaims: string, tool: string, argsJson: string): Promise<string>;
};

type Entry = { state: "bound" | "refused" | "failed"; retryAt: number };

export type Motifs = {
  readonly bound: BoundMotifs;
  /** Motif id to the binding that serves it. */
  readonly bindingOf: Map<string, string>;
  readonly entries: Map<string, Entry>;
  queue: Promise<void>;
};

const states = new WeakMap<object, Motifs>();

/** Rejects after `ms` unless `p` settles first. */
export function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

function isMotif(v: unknown): v is MotifRpc {
  if (v === null || (typeof v !== "object" && typeof v !== "function")) return false;
  const r = v as { manifest?: unknown; call?: unknown };
  return typeof r.manifest === "function" && typeof r.call === "function";
}

async function load(env: Record<string, unknown>, m: Motifs, binding: string, now: number): Promise<void> {
  const refuse = (reason: string) => {
    m.entries.set(binding, { state: "refused", retryAt: Number.POSITIVE_INFINITY });
    logCadence(cadenceLog(env), "motif_refused", `${binding}:${reason}`);
  };
  const motif = motifForBinding(binding);
  if (!motif.ok) return refuse(motif.error.type);
  const rpc = env[binding];
  if (!isMotif(rpc)) return refuse("not_a_service_binding");
  let manifest: string;
  try {
    manifest = await within(rpc.manifest(), MANIFEST_TIMEOUT_MS, "manifest");
  } catch {
    m.entries.set(binding, { state: "failed", retryAt: now + MANIFEST_RETRY_MS });
    // Only the binding: a failure's message could hold anything (OPS-0004 PR 4b).
    logCadence(cadenceLog(env), "motif_manifest_failed", binding);
    return;
  }
  if (typeof manifest !== "string") return refuse("manifest_not_text");
  const accepted = m.bound.acceptManifest(binding, manifest);
  if (!accepted.ok) return refuse(accepted.error.type);
  m.entries.set(binding, { state: "bound", retryAt: Number.POSITIVE_INFINITY });
  m.bindingOf.set(motif.value, binding);
}

/**
 * The Motif ids this env binds (each `MOTIF_*` binding that is set, named by
 * Counterpoint's motifForBinding), without reaching any Motif: the Motifs
 * whose Public Scopes Cadence offers (D-379, FU-746). A binding name
 * Counterpoint refuses names no Motif.
 */
export function boundMotifIds(env: Record<string, unknown>): string[] {
  return Object.keys(env)
    .filter((k) => k.startsWith("MOTIF_") && env[k] !== undefined && env[k] !== null)
    .sort()
    .flatMap((k) => {
      const m = motifForBinding(k);
      return m.ok ? [m.value] : [];
    });
}

/** The bound Motifs for this env object, loading any binding not yet tried and retrying failed ones that are due. */
export async function motifsFor(env: Record<string, unknown>, nowMs: number): Promise<Motifs> {
  let m = states.get(env);
  if (m === undefined) {
    m = { bound: new BoundMotifs(), bindingOf: new Map(), entries: new Map(), queue: Promise.resolve() };
    states.set(env, m);
  }
  const state = m;
  const due = Object.keys(env)
    .filter((k) => k.startsWith("MOTIF_"))
    .sort()
    .filter((k) => {
      const e = state.entries.get(k);
      return e === undefined || (e.state === "failed" && nowMs >= e.retryAt);
    });
  if (due.length > 0) {
    // One load at a time per isolate, so a binding is never accepted twice.
    state.queue = state.queue.then(async () => {
      for (const b of due) {
        const e = state.entries.get(b);
        if (e === undefined || (e.state === "failed" && nowMs >= e.retryAt)) await load(env, state, b, nowMs);
      }
    });
  }
  await state.queue;
  return state;
}
