// The Motif registry (CAD-0006, D-60, D-160): Cadence's own Durable Object,
// one per environment, reached as env.REGISTRY.getByName(REGISTRY_OBJECT).
// RPC methods only: no fetch(), no alarm, no route (security 3).
//
// State is the registry value plus, per Motif, the text of its last
// accepted manifest (`manifest:<motif>`, CAD-0007, D-392), in the
// SQLite-backed synchronous key-value API. Each method reads, computes the
// new registry in memory and writes inside one transactionSync, with no
// await in between, so a call replaces the registry and its texts together
// or leaves them as they were (security 7, D-392). Every health decision is Counterpoint's: the
// object judges raw probe answers itself (judgeProbe) and folds them
// (registryApply), so a caller can't hand it an outcome or a digest
// (FU-254). Nothing is ever removed: an unbound Motif keeps its last state.
import {
  type HealthEvent,
  type HealthPolicy,
  type ProbeAnswer,
  type Registry,
  type Transition,
  judgeProbe,
  motifForBinding,
  registryApply,
} from "@polyphony/counterpoint";
import { DurableObject } from "cloudflare:workers";
import { policyUnusableLine, skippedBindingLine, transitionLine } from "../../domain/registry/log.ts";
import { POLICY_SETTING, readPolicy } from "../../domain/registry/policy.ts";
import { cadenceLog, logCadence } from "../log.ts";

/** The one registry object's name in each environment's namespace. */
export const REGISTRY_OBJECT = "registry";
const KEY = "registry";
/** The key of a Motif's last accepted manifest text. */
const manifestKey = (motif: string): string => `manifest:${motif}`;
const EMPTY: Registry = { version: 0, motifs: {}, history: [] };
const ACTIONS = new Set(["Disable", "Enable"]);
const VIAS = new Set(["Tool", "CommandLine"]);

export type Refusal = { ok: false; reason: "policy_unusable" | "unknown_motif" | "refused" };
export type RunResult = { ok: true; transitions: { motif: string; transition: Transition }[] } | Refusal;
export type OwnerResult = { ok: true; transition: Transition | null } | Refusal;

const REFUSED: Refusal = { ok: false, reason: "refused" };
const POLICY_UNUSABLE: Refusal = { ok: false, reason: "policy_unusable" };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}

function nowSecs(): number {
  return Math.floor(Date.now() / 1000);
}

export class MotifRegistry extends DurableObject<Record<string, unknown>> {
  /** The whole registry and the text of each Motif's last accepted manifest, in one call (acceptance 5; CAD-0007). */
  snapshot(): { registry: Registry; manifests: Record<string, string> } {
    const registry = this.#read();
    const manifests: Record<string, string> = {};
    for (const motif of Object.keys(registry.motifs).sort()) {
      const text = this.ctx.storage.kv.get(manifestKey(motif));
      if (typeof text === "string") manifests[motif] = text;
    }
    return { registry, manifests };
  }

  /**
   * Judges and applies one probe run's raw answers, keyed by binding name.
   * An answer whose binding isn't a MOTIF_* binding this Worker holds, or
   * that Counterpoint refuses (a reserved Motif, anything that isn't a raw
   * answer), is skipped and logged by binding name only; the rest apply.
   */
  recordProbeRun(answers: unknown): RunResult {
    if (!isPlainObject(answers)) return REFUSED;
    const policy = this.#policy();
    if (policy === undefined) return POLICY_UNUSABLE;
    const now = nowSecs();
    const before = this.#read();
    let registry = before;
    const transitions: { motif: string; transition: Transition }[] = [];
    // Texts to store: only those Counterpoint just accepted whose digest is new, or whose text is missing (D-392).
    const texts = new Map<string, string>();
    for (const binding of Object.keys(answers).sort()) {
      const motif = this.#boundMotif(binding);
      const answer = answers[binding] as ProbeAnswer;
      const outcome = motif === undefined ? undefined : judgeProbe(motif, answer, policy);
      if (outcome !== undefined && !outcome.ok && outcome.error.type === "InvalidHealthPolicy") return this.#policyRefused();
      const applied = motif !== undefined && outcome?.ok ? registryApply(registry, motif, { Probe: outcome.value }, now, policy) : undefined;
      if (applied === undefined || !applied.ok) {
        this.#line(skippedBindingLine(binding));
        continue;
      }
      const m = motif as string;
      const accepted = outcome?.ok && typeof outcome.value === "object" && "Accepted" in outcome.value;
      const text = accepted && typeof answer === "object" && answer !== null && "Answered" in answer ? answer.Answered.text : undefined;
      if (text !== undefined && (registry.motifs[m]?.digest !== applied.value.registry.motifs[m]?.digest || this.ctx.storage.kv.get(manifestKey(m)) === undefined)) texts.set(m, text);
      registry = applied.value.registry;
      if (applied.value.transition !== null) transitions.push({ motif: m, transition: applied.value.transition });
    }
    if (registry.version !== before.version || texts.size > 0) {
      this.ctx.storage.transactionSync(() => {
        if (registry.version !== before.version) this.#write(registry);
        for (const [m, text] of texts) this.ctx.storage.kv.put(manifestKey(m), text);
      });
    }
    return { ok: true, transitions };
  }

  /**
   * The Owner's Disable or Enable (D-61, D-433; reached through OwnerSwitch
   * only), for a Motif that is bound or already in the registry. The change
   * is logged here, where it is made, so an answer lost on its way back
   * can't lose the line. The line comes after the write, but before
   * Cloudflare confirms it: rarely it can name a change that was then
   * lost. The status, not the log, says what the registry holds.
   */
  ownerAction(motif: unknown, action: unknown, via: unknown): OwnerResult {
    if (typeof motif !== "string" || typeof action !== "string" || typeof via !== "string" || !ACTIONS.has(action) || !VIAS.has(via)) return REFUSED;
    const policy = this.#policy();
    if (policy === undefined) return POLICY_UNUSABLE;
    const before = this.#read();
    if (!Object.hasOwn(before.motifs, motif) && !this.#boundMotifs().has(motif)) return { ok: false, reason: "unknown_motif" };
    const event = { Owner: { action, via } } as HealthEvent;
    const applied = registryApply(before, motif, event, nowSecs(), policy);
    if (!applied.ok) return applied.error.type === "InvalidHealthPolicy" ? this.#policyRefused() : REFUSED;
    if (applied.value.registry.version !== before.version) this.#write(applied.value.registry);
    const { transition } = applied.value;
    if (transition !== null) {
      const l = transitionLine(motif, transition);
      cadenceLog(this.env, [motif]).event(l.outcome, { motif: l.motif, reason: l.reason });
    }
    return { ok: true, transition };
  }

  #read(): Registry {
    const v = this.ctx.storage.kv.get(KEY);
    return v === undefined ? EMPTY : (v as Registry);
  }

  #write(registry: Registry): void {
    this.ctx.storage.kv.put(KEY, registry);
  }

  #line(l: { readonly outcome: "registry_binding_skipped" | "registry_policy_unusable"; readonly reason: string }): void {
    logCadence(cadenceLog(this.env), l.outcome, l.reason);
  }

  #policy(): HealthPolicy | undefined {
    const read = readPolicy(this.env[POLICY_SETTING]);
    if (read.ok) return read.policy;
    this.#line(policyUnusableLine(read.problem));
    return undefined;
  }

  #policyRefused(): Refusal {
    this.#line(policyUnusableLine("refused"));
    return POLICY_UNUSABLE;
  }

  /** The Motif a MOTIF_* binding this Worker holds serves, or undefined. */
  #boundMotif(binding: string): string | undefined {
    if (!binding.startsWith("MOTIF_") || !Object.hasOwn(this.env, binding)) return undefined;
    const motif = motifForBinding(binding);
    return motif.ok ? motif.value : undefined;
  }

  #boundMotifs(): Set<string> {
    const out = new Set<string>();
    for (const binding of Object.keys(this.env)) {
      const motif = this.#boundMotif(binding);
      if (motif !== undefined) out.add(motif);
    }
    return out;
  }
}
