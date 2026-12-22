// An isolate's copy of the registry (CAD-0007, D-60, D-392). Per env object,
// like configFor: the registry and the text of each Motif's last accepted
// manifest, when it was read, and the routing table built from it. No
// request calls a Motif's manifest(): the probe run fetches and judges
// them, and an isolate only reads what the registry stored.
//
// Every timing rule is Counterpoint's (snapshotUse): whether the copy is
// Fresh, Stale or Unusable, and whether a read is due. When one is due, a
// request starts one REGISTRY.snapshot() or joins the one in flight, and
// waits for it at most REGISTRY_READ_TIMEOUT_MS on its own clock, so no
// waiter hangs if the request that started the read ends first; a read in
// flight past that timeout is abandoned, so the next due request starts a
// new one and a late answer never replaces a newer copy. A failed
// read keeps the old copy and its read time, and is logged once
// (registry_read_failed, no detail). A page read (CAD-0011) may stop waiting
// sooner (waitMs), which never shortens the read itself, and takes over a
// read it started (onRead) so the read outlives the page for whoever joined.
//
// The routing table comes from Counterpoint's BoundMotifs.fromSnapshot
// (digest check and acceptance, D-30), rebuilt only when the bound Motifs'
// (motif, digest) pairs or stored texts change (acceptance 5). A Motif it
// leaves out is logged once per rebuild, by Motif id only.
import { BoundMotifs, type HealthPolicy, type Registry, type SnapshotFreshness, motifForBinding, snapshotUse } from "@polyphony/counterpoint";
import { REGISTRY_READ_TIMEOUT_MS } from "../../domain/limits.ts";
import { POLICY_SETTING, readPolicy } from "../../domain/registry/policy.ts";
import { cadenceLog, logCadence } from "../log.ts";
import { within } from "../within.ts";
import { REGISTRY_OBJECT } from "./durable_object.ts";

/** The routing table of one snapshot: Counterpoint's bound Motifs, and how to reach each. */
export type Routing = {
  readonly motifs: BoundMotifs;
  /** Motif id to the binding that serves it, for accepted Motifs only. */
  readonly bindingOf: ReadonlyMap<string, string>;
  /** The accepted manifests' texts, for listing. */
  readonly manifests: readonly string[];
};

/** What a request may use: the policy, how usable the copy is, and the copy itself when there is one. */
export type SnapshotView =
  | { readonly ok: false; readonly reason: "config:health_policy" }
  | {
      readonly ok: true;
      readonly policy: HealthPolicy;
      readonly freshness: SnapshotFreshness;
      /** The registry and when it was read (Unix seconds), or null when none was ever read. */
      readonly snapshot: { readonly registry: Registry; readonly readAt: number } | null;
      readonly routing: Routing;
    };

type Held = {
  registry: Registry | null;
  manifests: Record<string, string>;
  readAt: number | null;
  lastAttemptAt: number | null;
  inFlight: Promise<void> | null;
  /** When the read in flight started (ms): past the read timeout it is abandoned, so a read that never settles can't hold the isolate. */
  inFlightAt: number;
  routing: { key: string; routing: Routing } | null;
};

const EMPTY_ROUTING: Routing = Object.freeze({ motifs: new BoundMotifs(), bindingOf: new Map(), manifests: [] });

const held = new WeakMap<object, Held>();

function heldFor(env: object): Held {
  let h = held.get(env);
  if (h === undefined) {
    h = { registry: null, manifests: {}, readAt: null, lastAttemptAt: null, inFlight: null, inFlightAt: 0, routing: null };
    held.set(env, h);
  }
  return h;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** The snapshot() answer, if it has the registry's shape; Counterpoint judges the rest. */
function shapeOf(v: unknown): { registry: Registry; manifests: Record<string, string> } | undefined {
  if (!isPlainObject(v) || !isPlainObject(v.registry) || !isPlainObject(v.manifests)) return undefined;
  const r = v.registry;
  if (typeof r.version !== "number" || !isPlainObject(r.motifs) || !Array.isArray(r.history)) return undefined;
  const manifests: Record<string, string> = {};
  for (const [m, t] of Object.entries(v.manifests)) {
    if (typeof t !== "string") return undefined;
    manifests[m] = t;
  }
  return { registry: r as unknown as Registry, manifests };
}

/** One read of the environment's registry into `h`. Never rejects. */
async function read(env: Record<string, unknown>, h: Held, now: number): Promise<void> {
  const fail = (reason: string) => logCadence(cadenceLog(env), "registry_read_failed", reason);
  const ns = env["REGISTRY"] as { getByName?: unknown } | null | undefined;
  if (ns === null || ns === undefined || typeof ns.getByName !== "function") return fail("no_binding");
  let got: unknown;
  try {
    // Called as methods on the namespace and the stub: a property of an RPC method would itself be remote.
    const stub = (ns as { getByName(name: string): { snapshot(): Promise<unknown> } }).getByName(REGISTRY_OBJECT);
    got = await stub.snapshot();
  } catch {
    return fail("threw");
  }
  const shaped = shapeOf(got);
  if (shaped === undefined) return fail("shape");
  // An abandoned read that answers late never replaces a copy read after it.
  if (h.readAt !== null && h.readAt > now) return;
  h.registry = shaped.registry;
  h.manifests = shaped.manifests;
  h.readAt = now;
}

/** The env's Motif bindings that are set, by Motif id. A binding name Counterpoint refuses names no Motif. */
function bindings(env: Record<string, unknown>): Map<string, string> {
  const out = new Map<string, string>();
  for (const b of Object.keys(env).sort()) {
    if (!b.startsWith("MOTIF_") || env[b] === undefined || env[b] === null) continue;
    const m = motifForBinding(b);
    if (m.ok && !out.has(m.value)) out.set(m.value, b);
  }
  return out;
}

/** The routing table for the held copy, rebuilt only when what it depends on changed. */
function routingFor(env: Record<string, unknown>, h: Held): Routing {
  const registry = h.registry;
  if (registry === null) return EMPTY_ROUTING;
  const byMotif = bindings(env);
  const bound = [...byMotif.keys()];
  const key = JSON.stringify(bound.map((m) => [m, registry.motifs[m]?.digest ?? null, h.manifests[m] ?? null]));
  if (h.routing !== null && h.routing.key === key) return h.routing.routing;
  const built = BoundMotifs.fromSnapshot(registry, h.manifests, bound);
  if (!built.ok) {
    logCadence(cadenceLog(env), "registry_read_failed", `routing:${built.error.type}`);
    return EMPTY_ROUTING;
  }
  const left = new Set(built.value.leftOut);
  for (const m of built.value.leftOut) logCadence(cadenceLog(env), "motif_left_out", m);
  const bindingOf = new Map<string, string>();
  const manifests: string[] = [];
  for (const [m, b] of byMotif) {
    const text = h.manifests[m];
    if (left.has(m) || typeof registry.motifs[m]?.digest !== "string" || text === undefined) continue;
    bindingOf.set(m, b);
    manifests.push(text);
  }
  const routing: Routing = { motifs: built.value.motifs, bindingOf, manifests };
  h.routing = { key, routing };
  return routing;
}

/** What a door that may end before the read does asks for (CAD-0011). */
export type SnapshotWait = {
  /** The longest this request waits for the read; never longer than the read timeout. The read itself is not shortened. */
  readonly waitMs?: number;
  /** Called with the read at the moment this request starts one, never for one it joined. The promise never rejects. */
  readonly onRead?: (read: Promise<void>) => void;
};

/**
 * This isolate's snapshot for a request at `nowMs`: reads the registry
 * first when Counterpoint says a read is due. Without a usable Health
 * policy, nothing is read and the answer is config:health_policy (fail
 * closed).
 */
export async function snapshotFor(env: Record<string, unknown>, nowMs: number, readTimeoutMs = REGISTRY_READ_TIMEOUT_MS, wait: SnapshotWait = {}): Promise<SnapshotView> {
  const policy = readPolicy(env[POLICY_SETTING]);
  if (!policy.ok) return { ok: false, reason: "config:health_policy" };
  const h = heldFor(env);
  const now = Math.floor(nowMs / 1000);
  const before = snapshotUse(h.readAt, h.lastAttemptAt, now, policy.policy);
  if (!before.ok) return { ok: false, reason: "config:health_policy" };
  // A read in flight longer than the read timeout is abandoned: a hung registry call (or one whose
  // starting request ended) must not hold every later request, and the next due one starts afresh.
  if (h.inFlight !== null && nowMs - h.inFlightAt >= readTimeoutMs) h.inFlight = null;
  // A request joins a read already in flight even when none is due for it, so a cold isolate's
  // concurrent first requests share its first read; each still waits at most its own timeout.
  if (before.value.read_due || h.inFlight !== null) {
    if (h.inFlight === null) {
      h.lastAttemptAt = now;
      h.inFlightAt = nowMs;
      const p = read(env, h, now).finally(() => {
        if (h.inFlight === p) h.inFlight = null;
      });
      h.inFlight = p;
      wait.onRead?.(p);
    }
    try {
      await within(h.inFlight, Math.min(wait.waitMs ?? readTimeoutMs, readTimeoutMs), "registry read");
    } catch {
      // This request stops waiting; the read itself may still finish for a later one.
    }
  }
  const use = snapshotUse(h.readAt, h.lastAttemptAt, now, policy.policy);
  if (!use.ok) return { ok: false, reason: "config:health_policy" };
  const snapshot = h.registry !== null && h.readAt !== null ? { registry: h.registry, readAt: h.readAt } : null;
  return { ok: true, policy: policy.policy, freshness: use.value.freshness, snapshot, routing: routingFor(env, h) };
}
