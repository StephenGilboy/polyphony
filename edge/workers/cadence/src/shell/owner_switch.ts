// OwnerSwitch (CAD-0008 PR 3, D-433): the entrypoint the Owner's command
// reaches the Motif registry through, to read every Motif's status and to
// Disable or Enable one. It has no fetch and no route, and no Worker in the
// repo may bind it (the environments checker's owner-switch rule): the way
// in is Wrangler's remote binding, with a login that can edit Workers here.
//
// Each method answers JSON text. A Disable or Enable goes through the
// registry's ownerAction, always as CommandLine, and is "ok" only with the
// state read back after it. When the registry's answer is lost, or the state
// can't be read back, the reason is state_unknown, never a success and never
// "nothing changed". It takes no Scopes and no Subject, asks Fermata nothing
// (so it neither needs nor lifts Lockdown) and never retries.
import { WorkerEntrypoint } from "cloudflare:workers";
import { type HealthPolicy, type Registry, motifStatusFor } from "@polyphony/counterpoint";
import { statusAnswer } from "../domain/own_tools/status.ts";
import { policyUnusableLine, transitionLine } from "../domain/registry/log.ts";
import { POLICY_SETTING, readPolicy } from "../domain/registry/policy.ts";
import { cadenceLog, logCadence } from "./log.ts";
import { type OwnerResult, REGISTRY_OBJECT, type Refusal } from "./registry/durable_object.ts";

/** The Owner's Scopes for the status answer: every Motif, with detail (D-160). */
const OWNER_SCOPES = "cadence:read cadence:read_private";

export type SwitchRefusal = Refusal["reason"] | "registry_unavailable" | "state_unknown";

/** OwnerSwitch's methods over an explicit env (the entrypoint passes its own). */
export type OwnerSwitchCore = {
  status(env: Record<string, unknown>): Promise<string>;
  disable(env: Record<string, unknown>, motif: unknown): Promise<string>;
  enable(env: Record<string, unknown>, motif: unknown): Promise<string>;
};

type RegistryStub = { ownerAction(motif: unknown, action: string, via: string): Promise<unknown>; snapshot(): Promise<unknown> };
type Snapshot = { readonly registry: Registry; readonly manifests: string[] };

const refused = (reason: SwitchRefusal): string => JSON.stringify({ ok: false, reason });
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

function registryOf(env: Record<string, unknown>): RegistryStub | undefined {
  const ns = env["REGISTRY"] as { getByName?: unknown } | null | undefined;
  if (ns === null || ns === undefined || typeof ns.getByName !== "function") return undefined;
  return (ns as { getByName(name: string): RegistryStub }).getByName(REGISTRY_OBJECT);
}

/** The registry as it is now, not an isolate's copy; undefined when it can't be read. */
async function readNow(stub: RegistryStub): Promise<Snapshot | undefined> {
  try {
    const got = await stub.snapshot();
    if (!isObject(got) || !isObject(got.registry) || !isObject(got.registry.motifs) || !isObject(got.manifests)) return undefined;
    return { registry: got.registry as unknown as Registry, manifests: Object.values(got.manifests) as string[] };
  } catch {
    return undefined;
  }
}

/** The registry's answer, if it is one it gives; anything else tells nothing about what happened. */
function resultOf(v: unknown): OwnerResult | undefined {
  if (!isObject(v)) return undefined;
  if (v.ok === true && (v.transition === null || isObject(v.transition))) return v as unknown as OwnerResult;
  if (v.ok === false && (v.reason === "policy_unusable" || v.reason === "unknown_motif" || v.reason === "refused")) return { ok: false, reason: v.reason };
  return undefined;
}

function policyOf(env: Record<string, unknown>): HealthPolicy | undefined {
  const read = readPolicy(env[POLICY_SETTING]);
  if (read.ok) return read.policy;
  const l = policyUnusableLine(read.problem);
  logCadence(cadenceLog(env), l.outcome, l.reason);
  return undefined;
}

async function act(env: Record<string, unknown>, motif: unknown, action: "Disable" | "Enable"): Promise<string> {
  const policy = policyOf(env);
  if (policy === undefined) return refused("policy_unusable");
  const stub = registryOf(env);
  if (stub === undefined) return refused("registry_unavailable");
  let result: OwnerResult | undefined;
  try {
    result = resultOf(await stub.ownerAction(motif, action, "CommandLine"));
  } catch {
    // The write may or may not have happened: the message is dropped, and nobody is told either way.
  }
  if (result === undefined) return refused("state_unknown");
  if (!result.ok) return refused(result.reason);
  const name = motif as string; // the registry accepts only the name of a Motif it holds or Cadence binds
  if (result.transition !== null) {
    const l = transitionLine(name, result.transition);
    cadenceLog(env, [name]).event(l.outcome, { motif: l.motif, reason: l.reason });
  }
  const state = (await readNow(stub))?.registry.motifs[name]?.state;
  if (state === undefined) return refused("state_unknown");
  return JSON.stringify({ ok: true, motif: name, state, changed: result.transition !== null, fresh_secs: policy.snapshot_fresh_secs, max_age_secs: policy.snapshot_max_age_secs });
}

export function createOwnerSwitch(): OwnerSwitchCore {
  return {
    async status(env) {
      const stub = registryOf(env);
      const now = stub === undefined ? undefined : await readNow(stub);
      const list = now === undefined ? undefined : motifStatusFor(now.registry, now.manifests, OWNER_SCOPES);
      if (list === undefined || !list.ok) return refused("registry_unavailable");
      return `{"ok":true,"status":${statusAnswer(list.value, OWNER_SCOPES)}}`;
    },
    disable: (env, motif) => act(env, motif, "Disable"),
    enable: (env, motif) => act(env, motif, "Enable"),
  };
}

const core = createOwnerSwitch();

/** The entrypoint itself. No Worker binds it (development/scripts/environments, owner-switch). */
export class OwnerSwitch extends WorkerEntrypoint<Record<string, unknown>> {
  async status(): Promise<string> {
    return core.status(this.env);
  }
  async disable(motif: string): Promise<string> {
    return core.disable(this.env, motif);
  }
  async enable(motif: string): Promise<string> {
    return core.enable(this.env, motif);
  }
}
