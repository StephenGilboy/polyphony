// Registry states for Cadence's CAD-0007 tests: a registry object of the
// test's own, put in a state by the real MotifRegistry (probe answers and
// the Owner's switch), reached through a namespace that counts reads and
// can be broken; Motifs as plain objects that count manifest and call asks;
// and Cadence's clock moved ahead. Tests call resetClock() after each test.
import { CONTRACT_VERSION, type ProbeAnswer } from "@polyphony/counterpoint";
import { runInDurableObject } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { MotifRegistry } from "../../src/shell/registry/durable_object.ts";
import { type RegistryNamespace, freshEnv } from "../helpers.ts";
import { TEST_HEALTH_POLICY } from "./fixtures.ts";

const registries = workerEnv.REGISTRY as unknown as RegistryNamespace;
export const FRESH_MS = TEST_HEALTH_POLICY.snapshot_fresh_secs * 1000;
export const MAX_AGE_MS = TEST_HEALTH_POLICY.snapshot_max_age_secs * 1000;

export const tool = (name: string, scope: string) => ({ name, description: "A test Tool.", input_schema: { type: "object", properties: {}, additionalProperties: false }, required_scope: scope });
export const manifestOf = (motif: string, tools: string[]) => JSON.stringify({ motif, contract: CONTRACT_VERSION, tools: tools.map((t) => tool(t, `${motif}:read`)) });
export const answered = (text: string): ProbeAnswer => ({ Answered: { text, latency_ms: 5 } });

/** A Motif as a plain object: a manifest that counts how often it is asked for, and a call that counts too. */
export function countingMotif(text: () => string) {
  const counts = { manifest: 0, call: 0 };
  return {
    counts,
    binding: {
      async manifest() {
        counts.manifest += 1;
        return text();
      },
      async call() {
        counts.call += 1;
        return JSON.stringify({ kind: "ok", content: [{ type: "text", text: "called" }] });
      },
    },
  };
}

export type Step = (r: MotifRegistry) => void;

/** A registry object of the test's own, put through `steps` by the real MotifRegistry with `env` as its bindings, and a namespace that reaches only it, counting snapshot reads. */
export async function registryWith(env: Record<string, unknown>, ...steps: Step[]) {
  const stub = registries.getByName(crypto.randomUUID());
  await runInDurableObject(stub as never, (_i: MotifRegistry, state) => {
    const r = new MotifRegistry(state, env);
    for (const s of steps) s(r);
  });
  const reads = { count: 0 };
  let broken: "throw" | "hang" | "never" | "slow" | null = null;
  const ns: RegistryNamespace = {
    getByName: () => ({
      snapshot: async () => {
        reads.count += 1;
        if (broken === "throw") throw new Error("registry down: internal detail");
        if (broken === "hang") return new Promise((resolve) => setTimeout(resolve, 5_000));
        if (broken === "never") return new Promise(() => {});
        if (broken === "slow") await new Promise((resolve) => setTimeout(resolve, 20));
        return stub.snapshot();
      },
    }),
  };
  return { ns, stub, reads, breakWith: (b: "throw" | "hang" | "never" | "slow" | null) => (broken = b) };
}

export const probe = (answers: Record<string, ProbeAnswer>): Step => (r) => void r.recordProbeRun(answers);
export const disable = (motif: string): Step => (r) => void r.ownerAction(motif, "Disable", "Tool");

/** An env with `motifs` bound and its REGISTRY set later by the test. */
export function envWith(motifs: Record<string, unknown>, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...freshEnv({}, { MOTIF_ECHO: undefined, MOTIF_TONIC: undefined, REGISTRY: null, ...overrides }), ...motifs };
}

export const realNow: () => number = Date.now;
/** Sets Cadence's clock `ms` ahead of the real one (not cumulative). */
export function advance(ms: number): void {
  Date.now = () => realNow() + ms;
}

/** Puts Cadence's clock back. */
export function resetClock(): void {
  Date.now = realNow;
}

/** The 2026-07-28 request _meta. */
export const MODERN_META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };
