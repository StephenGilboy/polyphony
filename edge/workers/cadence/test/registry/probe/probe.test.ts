// CAD-0006 PR 2: the probe run. The `registry` project runs Cadence under
// staging's config with test MOTIF_* bindings beside the real Echo and
// Tonic (vitest.config.ts), and a probe timeout short enough for a hanging
// Motif. Each test probes into a registry object of its own; one checks that
// scheduled() writes the environment's one object. Acceptance 1, 2, 3 and
// the unknown-binding line; security 1, 2, 5, 8 and the policy line.
import type { ProbeAnswer, Registry } from "@polyphony/counterpoint";
import { SELF, createExecutionContext, createScheduledController, runInDurableObject } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import worker from "../../../src/index.ts";
import { MotifRegistry, REGISTRY_OBJECT, type RunResult } from "../../../src/shell/registry/durable_object.ts";
import { probeRun } from "../../../src/shell/registry/probe.ts";
import { logsOf } from "../../helpers.ts";
import { TEST_PROBE_HEALTH_POLICY } from "../fixtures.ts";

type Stub = {
  snapshot(): Promise<{ registry: Registry }>;
  recordProbeRun(answers: Record<string, ProbeAnswer>): Promise<RunResult>;
};

const env = workerEnv as Record<string, unknown>;
const namespace = env.REGISTRY as { getByName(name: string): Stub };

/** Every Motif the project binds: Echo and Tonic from staging's config, the rest test Motifs. MOTIF_CADENCE is bound too, and refused. */
const BOUND = ["broken", "deep", "echo", "fugue", "hanging", "huge", "nottext", "repertoire", "throwing", "tonic"];
// Fugue is bound beside Echo and Tonic since FUG-0011 PR 4, Repertoire since REP-0007 PR 3; their real manifests probe healthy.
const HEALTHY = ["echo", "fugue", "repertoire", "tonic"];
const SECRETS = ["internal detail", "10.0.0.7", "hunter2", "ppppppppppppppppppppppppppppppp"];

function fresh(): Stub {
  return namespace.getByName(crypto.randomUUID());
}

function without(...bindings: string[]): Record<string, unknown> {
  const out = { ...env };
  for (const b of bindings) delete out[b];
  return out;
}

async function run(registry: Stub, e: Record<string, unknown> = env) {
  return logsOf(() => probeRun(e, registry));
}

describe("a probe run", () => {
  it("fetches each bound Motif's manifest on its own, has Counterpoint judge and fold it, and stores the result", async () => {
    const r = fresh();
    await run(r);
    const { registry } = await r.snapshot();
    for (const m of HEALTHY) {
      expect(registry.motifs[m], m).toMatchObject({ state: "Degraded", reason: "ProbeRecovered", failures: 0 });
      expect(typeof registry.motifs[m]?.digest, m).toBe("string");
    }
    await run(r);
    await run(r);
    const later = (await r.snapshot()).registry;
    for (const m of HEALTHY) expect(later.motifs[m], m).toMatchObject({ state: "Online", reason: "ProbeRecovered" });
  });

  it("still stores every other Motif when one times out, and ends at the probe timeout", async () => {
    const r = fresh();
    const started = Date.now();
    await run(r);
    const elapsed = Date.now() - started;
    const { registry } = await r.snapshot();
    expect(registry.motifs.hanging).toMatchObject({ state: "Offline", reason: "ProbeTimeout", failures: 1 });
    for (const m of HEALTHY) expect(registry.motifs[m]?.state, m).toBe("Degraded");
    expect(elapsed).toBeGreaterThanOrEqual(TEST_PROBE_HEALTH_POLICY.probe_timeout_ms - 50);
    expect(elapsed).toBeLessThan(TEST_PROBE_HEALTH_POLICY.probe_timeout_ms + 3000);
  });

  it("writes each state change as one structured line with the Motif, from, to and reason", async () => {
    const r = fresh();
    const { result, records } = await run(r);
    if (result === undefined || !result.ok) throw new Error("the run should have been recorded");
    const lines = records.filter((l) => l.outcome === "motif_transition");
    expect(lines).toHaveLength(result.transitions.length);
    expect(result.transitions.length).toBeGreaterThan(0);
    for (const { motif, transition } of result.transitions) {
      expect(lines).toContainEqual(expect.objectContaining({ motif, reason: `${transition.from}:${transition.to}:${transition.reason}` }));
    }
    expect(lines).toContainEqual(expect.objectContaining({ motif: "echo", reason: "Offline:Degraded:ProbeRecovered" }));
  });

  it("adds a binding the registry doesn't know at the next run, and never removes an entry", async () => {
    const r = fresh();
    await run(r, without("MOTIF_TONIC"));
    expect(Object.hasOwn((await r.snapshot()).registry.motifs, "tonic")).toBe(false);
    await run(r);
    const withTonic = (await r.snapshot()).registry;
    expect(withTonic.motifs.tonic?.state).toBe("Degraded");
    await run(r, without("MOTIF_ECHO"));
    const after = (await r.snapshot()).registry;
    expect(after.motifs.echo).toEqual(withTonic.motifs.echo);
    expect(Object.keys(after.motifs).sort()).toEqual(BOUND);
  });

  it("probes only MOTIF_* bindings: FERMATA, REGISTRY and the project's TEST_* bindings are never asked", async () => {
    const r = fresh();
    expect(Object.keys(env).some((k) => k.startsWith("TEST_"))).toBe(true);
    expect(Object.hasOwn(env, "FERMATA")).toBe(true);
    let sent: Record<string, ProbeAnswer> = {};
    const spy = {
      recordProbeRun: (answers: Record<string, ProbeAnswer>) => {
        sent = answers;
        return r.recordProbeRun(answers);
      },
    };
    await logsOf(() => probeRun(env, spy));
    // What the probe asked, not only what the registry kept (the registry drops other answers on its own).
    expect(Object.keys(sent).sort()).toEqual(["MOTIF_BROKEN", "MOTIF_CADENCE", "MOTIF_DEEP", "MOTIF_ECHO", "MOTIF_FUGUE", "MOTIF_HANGING", "MOTIF_HUGE", "MOTIF_NOTTEXT", "MOTIF_REPERTOIRE", "MOTIF_THROWING", "MOTIF_TONIC"]);
    expect(Object.keys((await r.snapshot()).registry.motifs).sort()).toEqual(BOUND);
  });

  it("never calls manifest() on a binding outside MOTIF_*, even one that has it, and logs no failure for one", async () => {
    // Code review r3 note: probing every binding and sending only MOTIF_* answers on must fail here.
    const called: string[] = [];
    const spyBinding = (name: string, answer: () => Promise<unknown>) => ({
      manifest: () => {
        called.push(name);
        return answer();
      },
    });
    const e = {
      ...without(...Object.keys(env).filter((k) => k.startsWith("MOTIF_") && k !== "MOTIF_ECHO")),
      NOT_A_MOTIF: spyBinding("NOT_A_MOTIF", () => Promise.reject(new Error("internal detail"))),
      MOTIFS_LIST: spyBinding("MOTIFS_LIST", () => Promise.resolve(42)),
      motif_lower: spyBinding("motif_lower", () => new Promise(() => {})),
      MOTIF_SPY: spyBinding("MOTIF_SPY", () => Promise.resolve(42)),
    };
    const r = fresh();
    let sent: Record<string, ProbeAnswer> = {};
    const spy = {
      recordProbeRun: (answers: Record<string, ProbeAnswer>) => {
        sent = answers;
        return r.recordProbeRun(answers);
      },
    };
    const { records } = await logsOf(() => probeRun(e, spy));
    expect(called).toEqual(["MOTIF_SPY"]);
    expect(Object.keys(sent).sort()).toEqual(["MOTIF_ECHO", "MOTIF_SPY"]);
    const failed = records.filter((x) => x.outcome === "registry_probe_failed").map((x) => String(x.reason));
    expect(failed).toEqual(["MOTIF_SPY:not_text"]);
  });

  it("sends no answer, not even a stand-in, for a MOTIF_* value that has no manifest()", async () => {
    // Code review r3 note: a MOTIF_* binding without manifest() is not a Motif the probe can ask, so it is left out, not failed.
    const e = { ...without(...Object.keys(env).filter((k) => k.startsWith("MOTIF_") && k !== "MOTIF_ECHO")), MOTIF_PLAIN: {}, MOTIF_TEXT: "not a binding", MOTIF_NULL: null };
    const r = fresh();
    let sent: Record<string, ProbeAnswer> = {};
    const spy = {
      recordProbeRun: (answers: Record<string, ProbeAnswer>) => {
        sent = answers;
        return r.recordProbeRun(answers);
      },
    };
    const { records } = await logsOf(() => probeRun(e, spy));
    expect(Object.keys(sent)).toEqual(["MOTIF_ECHO"]);
    expect(records.some((x) => x.outcome === "registry_probe_failed")).toBe(false);
    expect(Object.keys((await r.snapshot()).registry.motifs)).toEqual(["echo"]);
  });

  it("runs from scheduled() against the environment's one registry", async () => {
    const one = namespace.getByName(REGISTRY_OBJECT);
    const before = (await one.snapshot()).registry.version;
    await logsOf(() => worker.scheduled(createScheduledController({ cron: "* * * * *" }), env, createExecutionContext()));
    const after = (await one.snapshot()).registry;
    expect(after.version).toBeGreaterThan(before);
    expect(Object.keys(after.motifs).sort()).toEqual(BOUND);
  });
});

describe("security: what a Motif can send the probe", () => {
  it("counts a huge manifest as a failed probe, and sends the registry only a bounded copy", async () => {
    const r = fresh();
    let sent: Record<string, ProbeAnswer> = {};
    const spy = {
      recordProbeRun: (answers: Record<string, ProbeAnswer>) => {
        sent = answers;
        return r.recordProbeRun(answers);
      },
    };
    await logsOf(() => probeRun(env, spy));
    expect((await r.snapshot()).registry.motifs.huge).toMatchObject({ state: "Offline", reason: "ManifestTooLarge", failures: 1 });
    expect(JSON.stringify(sent.MOTIF_HUGE).length).toBeLessThan(65 * 1024 + 100);
  });

  it("counts a deeply nested manifest as a failed probe", async () => {
    const r = fresh();
    await run(r);
    expect((await r.snapshot()).registry.motifs.deep).toMatchObject({ state: "Offline", reason: "ManifestMalformed", failures: 1 });
  });

  it("counts text that isn't well-formed as a failed probe, never a skipped binding", async () => {
    const r = fresh();
    const { records } = await run(r);
    expect((await r.snapshot()).registry.motifs.broken).toMatchObject({ state: "Offline", reason: "ManifestMalformed", failures: 1 });
    expect(records).not.toContainEqual(expect.objectContaining({ outcome: "registry_binding_skipped", reason: "MOTIF_BROKEN" }));
  });

  it("counts an answer that isn't text, and a thrown error, as transport failures", async () => {
    const r = fresh();
    const { records } = await run(r);
    const { registry } = await r.snapshot();
    expect(registry.motifs.nottext).toMatchObject({ state: "Offline", reason: "ProbeTransport", failures: 1 });
    expect(registry.motifs.throwing).toMatchObject({ state: "Offline", reason: "ProbeTransport", failures: 1 });
    expect(records).toContainEqual(expect.objectContaining({ outcome: "registry_probe_failed", reason: "MOTIF_THROWING:threw" }));
    expect(records).toContainEqual(expect.objectContaining({ outcome: "registry_probe_failed", reason: "MOTIF_NOTTEXT:not_text" }));
    expect(records).toContainEqual(expect.objectContaining({ outcome: "registry_probe_failed", reason: "MOTIF_HANGING:timed_out" }));
  });

  it("keeps a Motif's words out of storage and the log: only codes, ids and digests", async () => {
    const r = fresh();
    const { lines } = await run(r);
    const stored = JSON.stringify(await r.snapshot());
    for (const s of SECRETS) {
      expect(stored).not.toContain(s);
      expect(lines.join("\n")).not.toContain(s);
    }
  });

  it("refuses a MOTIF_CADENCE binding by name and still stores every other Motif", async () => {
    const r = fresh();
    const { records } = await run(r);
    expect(Object.hasOwn((await r.snapshot()).registry.motifs, "cadence")).toBe(false);
    expect(records).toContainEqual(expect.objectContaining({ outcome: "registry_binding_skipped", reason: "MOTIF_CADENCE" }));
  });
});

describe("security: the probe run fails closed", () => {
  it("stores nothing without a usable Health policy, and logs the setting's name, never its value", async () => {
    for (const [text, problem] of [
      [undefined, "missing"],
      ["{VALUE-MARKER", "not_json"],
    ] as const) {
      const r = fresh();
      const { records, lines } = await run(r, { ...env, CADENCE_HEALTH_POLICY: text });
      expect((await r.snapshot()).registry.version).toBe(0);
      expect(records).toContainEqual(expect.objectContaining({ outcome: "registry_policy_unusable", reason: `CADENCE_HEALTH_POLICY:${problem}` }));
      expect(lines.join("\n")).not.toContain("VALUE-MARKER");
    }
  });

  it("stores nothing when Counterpoint refuses the policy's values", async () => {
    const zero = JSON.stringify({ ...TEST_PROBE_HEALTH_POLICY, open_after_failures: 0 });
    const e = { ...env, CADENCE_HEALTH_POLICY: zero };
    const out = await runInDurableObject(fresh(), async (_i: MotifRegistry, state) => {
      const r = new MotifRegistry(state, e);
      const { records } = await logsOf(() => probeRun(e, r));
      return { records, registry: r.snapshot().registry };
    });
    expect(out.registry.version).toBe(0);
    expect(out.records).toContainEqual(expect.objectContaining({ outcome: "registry_policy_unusable", reason: "CADENCE_HEALTH_POLICY:refused" }));
  });

  it("ends the run, logging it, when the registry errors, and never throws out of the handler", async () => {
    const broken = {
      recordProbeRun: () => {
        throw new Error("injected registry failure");
      },
    };
    const { records } = await logsOf(() => probeRun(env, broken));
    expect(records).toContainEqual(expect.objectContaining({ outcome: "registry_unavailable" }));
    const { records: noBinding } = await logsOf(() => worker.scheduled(createScheduledController(), without("REGISTRY"), createExecutionContext()));
    expect(noBinding).toContainEqual(expect.objectContaining({ outcome: "registry_unavailable" }));
  });

  it("runs nothing when the scheduled handler's test routes are asked for over HTTP", async () => {
    const one = namespace.getByName(REGISTRY_OBJECT);
    const before = (await one.snapshot()).registry.version;
    for (const path of ["/__scheduled", "/__scheduled?cron=*+*+*+*+*", "/cdn-cgi/local/scheduled", "/cdn-cgi/handler/scheduled"]) {
      expect((await SELF.fetch(`https://polyphony.test${path}`)).status, path).toBe(404);
    }
    expect((await one.snapshot()).registry.version).toBe(before);
  });
});
