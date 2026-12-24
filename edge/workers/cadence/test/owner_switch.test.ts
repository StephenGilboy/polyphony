// CAD-0008 PR 3: OwnerSwitch, the entrypoint the Owner's command reaches the
// Motif registry through. Over a real registry object, and once through the
// Worker's own export. Security scenarios first (D-35).
import { env as workerEnv, exports } from "cloudflare:workers";
import type { Registry } from "@polyphony/counterpoint";
import { afterEach, describe, expect, it } from "vitest";
import { type OwnerSwitchCore, createOwnerSwitch } from "../src/shell/owner_switch.ts";
import { REGISTRY_OBJECT, type RunResult } from "../src/shell/registry/durable_object.ts";
import * as worker from "../src/index.ts";
import { harness, logsOf, modernCall, post } from "./helpers.ts";
import { TEST_HEALTH_POLICY } from "./registry/fixtures.ts";
import { FRESH_MS, type Step, advance, answered, countingMotif, envWith, manifestOf, probe, registryWith, resetClock } from "./registry/states.ts";

afterEach(resetClock);

type Env = Record<string, unknown>;
type Switched = { ok: true; motif: string; state: string; changed: boolean; fresh_secs: number; max_age_secs: number };
type Failed = { ok: false; reason: string };
type Line = { motif: string; state: string; detail: { reason: string; history: { to: string; via?: string | null }[] } };

const owner: OwnerSwitchCore = createOwnerSwitch();
const TIMES = { fresh_secs: TEST_HEALTH_POLICY.snapshot_fresh_secs, max_age_secs: TEST_HEALTH_POLICY.snapshot_max_age_secs };
const GOOD = { MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])), MOTIF_VAULT: answered(manifestOf("vault", ["vault.open"])) };
const online: Step[] = [probe(GOOD), probe(GOOD), probe(GOOD)];

const switched = async (env: Env, how: "disable" | "enable", motif: unknown) => JSON.parse(await owner[how](env, motif)) as Switched | Failed;
const statusOf = async (env: Env) => JSON.parse(await owner.status(env)) as { ok: true; status: { motifs: Line[]; note?: string } } | Failed;
const transitions = (records: Record<string, unknown>[]) => records.filter((r) => r.outcome === "motif_transition").map((r) => [r.motif, r.reason]);

type Stub = {
  snapshot(): Promise<{ registry: Registry; manifests: Record<string, string> }>;
  recordProbeRun(answers: Record<string, unknown>): Promise<RunResult>;
};

/** Echo and vault, bound, after `steps`; REGISTRY reaches the test's own object. */
async function world(...steps: Step[]) {
  const echo = countingMotif(() => "");
  const env = envWith({ MOTIF_ECHO: echo.binding, MOTIF_VAULT: countingMotif(() => "").binding });
  const stub = (await registryWith(env, ...steps)).stub as unknown as Stub;
  env.REGISTRY = { getByName: () => stub };
  return { env, echo, reg: { stub } };
}

/** A namespace reaching `stub` with one of its methods replaced. */
function withMethod(stub: object, name: "ownerAction" | "snapshot", fn: (...args: unknown[]) => unknown) {
  const s = stub as { ownerAction(m: unknown, a: unknown, v: unknown): unknown; snapshot(): unknown };
  const base = { ownerAction: (m: unknown, a: unknown, v: unknown) => s.ownerAction(m, a, v), snapshot: () => s.snapshot() };
  return { getByName: () => ({ ...base, [name]: fn }) };
}

describe("security: the Owner's switch", () => {
  it("given cadence, an unknown Motif, a look-alike or anything that isn't a name, then it is refused, nothing changes and the name isn't repeated", async () => {
    const { env, reg } = await world(...online);
    const before = await reg.stub.snapshot();
    for (const name of ["cadence", "site", "zqxmarker", "Echo", "ECHO", "еcho", "echo ", "", "echo'; --", "__proto__", "constructor", null, undefined, 7, { motif: "echo" }, ["echo"]]) {
      for (const how of ["disable", "enable"] as const) {
        const { result, lines } = await logsOf(() => switched(env, how, name));
        expect(result, `${how} ${String(name)}`).toEqual({ ok: false, reason: expect.stringMatching(/^(unknown_motif|refused)$/) });
        expect(lines.join("\n")).not.toContain("zqxmarker");
        expect(lines.join("\n")).not.toContain("motif_transition");
      }
    }
    expect(await reg.stub.snapshot()).toEqual(before);
  });

  it("given the registry can't be written, then it never says done: the state is not known, and no detail of the fault is given", async () => {
    const { env, reg } = await world(...online);
    env.REGISTRY = withMethod(reg.stub, "ownerAction", () => Promise.reject(new Error("storage: internal detail")));
    const { result, lines } = await logsOf(() => switched(env, "disable", "echo"));
    expect(result).toEqual({ ok: false, reason: "state_unknown" });
    expect(lines.join("\n")).not.toContain("internal detail");
    expect(lines.join("\n")).not.toContain("motif_transition");
  });

  it("given the change is made but the state can't be read back, then it says the state is not known, and the change is still logged", async () => {
    const { env, reg } = await world(...online);
    const logged: unknown[] = [];
    for (const broken of [() => Promise.reject(new Error("internal detail")), () => ({ registry: { motifs: {} } }), () => null]) {
      env.REGISTRY = withMethod(reg.stub, "snapshot", broken);
      const { result, records } = await logsOf(() => switched(env, "disable", "echo"));
      expect(result).toEqual({ ok: false, reason: "state_unknown" });
      logged.push(...transitions(records));
    }
    expect(logged).toEqual([["echo", "Online:Disabled:OwnerDisabled:CommandLine"]]);
    const { registry } = await reg.stub.snapshot();
    expect(registry.motifs.echo?.state).toBe("Disabled");
    expect(registry.history.filter((t) => t.transition.to === "Disabled")).toHaveLength(1);
  });

  it("given the change is made and the registry's answer is then lost, then the state is not known, the change is in the log all the same, and nothing is tried again", async () => {
    const { env, reg } = await world(...online);
    const real = reg.stub as unknown as { ownerAction(m: unknown, a: unknown, v: unknown): Promise<unknown> };
    let calls = 0;
    env.REGISTRY = withMethod(reg.stub, "ownerAction", async (m, a, v) => {
      calls += 1;
      await real.ownerAction(m, a, v);
      throw new Error("internal detail");
    });
    const { result, lines, records } = await logsOf(() => switched(env, "disable", "echo"));
    expect(result).toEqual({ ok: false, reason: "state_unknown" });
    expect((await reg.stub.snapshot()).registry.motifs.echo?.state).toBe("Disabled");
    expect(transitions(records)).toEqual([["echo", "Online:Disabled:OwnerDisabled:CommandLine"]]);
    expect(lines.join("\n")).not.toContain("internal detail");
    expect(calls).toBe(1);
  });

  it("given an answer from the registry of another shape, then it is not taken for success", async () => {
    const { env, reg } = await world(...online);
    for (const answer of [undefined, null, true, "ok", {}, { ok: "yes" }, { ok: false }, { ok: false, reason: "zqxmarker" }]) {
      env.REGISTRY = withMethod(reg.stub, "ownerAction", () => Promise.resolve(answer));
      expect(await switched(env, "enable", "echo"), JSON.stringify(answer)).toEqual({ ok: false, reason: "state_unknown" });
    }
  });

  it("given no usable Health policy or no registry, then every method refuses with a code and nothing changes", async () => {
    const { env, reg } = await world(...online);
    const before = await reg.stub.snapshot();
    for (const policy of [undefined, "", "{}"]) {
      const { result, lines } = await logsOf(() => switched({ ...env, CADENCE_HEALTH_POLICY: policy }, "disable", "echo"));
      expect(result).toEqual({ ok: false, reason: "policy_unusable" });
      expect(lines.join("\n")).toContain("registry_policy_unusable");
    }
    for (const REGISTRY of [undefined, null, {}]) {
      expect(await switched({ ...env, REGISTRY }, "disable", "echo")).toEqual({ ok: false, reason: "registry_unavailable" });
      expect(await statusOf({ ...env, REGISTRY })).toEqual({ ok: false, reason: "registry_unavailable" });
    }
    expect(await reg.stub.snapshot()).toEqual(before);
  });

  it("given a caller that sends more than a Motif, then it can't say how the change was made: the history always records the command line", async () => {
    const { env, reg } = await world(...online);
    await (owner.disable as (...args: unknown[]) => Promise<string>)(env, "echo", "Tool", { via: "Tool" });
    expect((await reg.stub.snapshot()).registry.history.at(-1)).toMatchObject({ motif: "echo", transition: { to: "Disabled", via: "CommandLine" } });
  });

  it("given the Worker's default door, then nothing there reaches the switch, and the entrypoint has no fetch of its own", async () => {
    expect(Object.getOwnPropertyNames(worker.OwnerSwitch.prototype).sort()).toEqual(["constructor", "disable", "enable", "status"]);
    const { env, reg } = await world(...online);
    const before = await reg.stub.snapshot();
    const h = await harness(env);
    for (const name of ["cadence.disable_motif", "OwnerSwitch.disable", "disable"]) {
      const c = modernCall(name, { motif: "echo" });
      await post(h, c.body, { ...c.headers, authorization: "Bearer polyphony-testkit-synthetic-claims.owner" });
    }
    expect(await reg.stub.snapshot()).toEqual(before);
  });

  it("given Lockdown is on, then the switch works and never asks Fermata, so it can't lift it", async () => {
    const { env } = await world(...online);
    const asked: string[] = [];
    env.FERMATA = new Proxy({}, { get: (_t, p) => (asked.push(String(p)), () => Promise.resolve("on")) });
    expect(await switched(env, "disable", "echo")).toMatchObject({ ok: true, state: "Disabled" });
    expect(asked).toEqual([]);
  });

  it("given the command is run many times, then each change is logged and the stored history stays bounded", async () => {
    const { env, reg } = await world(...online);
    const { records } = await logsOf(async () => {
      for (let i = 0; i < 80; i += 1) await switched(env, i % 2 === 0 ? "disable" : "enable", "echo");
    });
    expect(transitions(records)).toHaveLength(80);
    expect((await reg.stub.snapshot()).registry.history.length).toBeLessThanOrEqual(64);
  });
});

describe("given the Owner switches a Motif", () => {
  it("then Disable and Enable each give the state read back, whether it changed and how soon calls stop, and a repeat changes nothing", async () => {
    const { env, reg } = await world(...online);
    const { result, records } = await logsOf(async () => [
      await switched(env, "disable", "echo"),
      await switched(env, "disable", "echo"),
      await switched(env, "enable", "echo"),
      await switched(env, "enable", "echo"),
    ]);
    expect(result).toEqual([
      { ok: true, motif: "echo", state: "Disabled", changed: true, ...TIMES },
      { ok: true, motif: "echo", state: "Disabled", changed: false, ...TIMES },
      { ok: true, motif: "echo", state: "Offline", changed: true, ...TIMES },
      { ok: true, motif: "echo", state: "Offline", changed: false, ...TIMES },
    ]);
    expect(transitions(records)).toEqual([
      ["echo", "Online:Disabled:OwnerDisabled:CommandLine"],
      ["echo", "Disabled:Offline:OwnerEnabled:CommandLine"],
    ]);
    expect((await reg.stub.snapshot()).registry.motifs.vault?.state).toBe("Online");
  });

  it("then calls stop within the snapshot's fresh time, accepted probes don't bring it back, and after Enable the next accepted probe does", async () => {
    const { env, echo, reg } = await world(...online);
    const h = await harness(env);
    const say = async () => {
      const c = modernCall("echo.say", {});
      const before = echo.counts.call;
      await (await post(h, c.body, { ...c.headers, authorization: "Bearer polyphony-testkit-synthetic-claims.visitor" })).text();
      return echo.counts.call - before;
    };
    const probed = () => reg.stub.recordProbeRun({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])) });
    expect(await say()).toBe(1);
    await switched(env, "disable", "echo");
    advance(FRESH_MS + 1_000);
    expect(await say()).toBe(0);
    await probed();
    advance(2 * (FRESH_MS + 1_000));
    expect(await say()).toBe(0);
    await switched(env, "enable", "echo");
    advance(3 * (FRESH_MS + 1_000));
    expect(await say()).toBe(0);
    await probed();
    advance(4 * (FRESH_MS + 1_000));
    expect(await say()).toBe(1);
  });
});

describe("given the Owner asks for the status", () => {
  it("then it is every Motif with its detail, read from the registry itself", async () => {
    const { env } = await world(...online);
    await switched(env, "disable", "vault");
    const s = await statusOf(env);
    if (!s.ok) throw new Error(s.reason);
    expect(s.status.motifs.map((m) => [m.motif, m.state])).toEqual([["echo", "Online"], ["vault", "Disabled"]]);
    expect(s.status.motifs[1]?.detail.reason).toBe("OwnerDisabled");
    expect(s.status.motifs[1]?.detail.history.some((t) => t.to === "Disabled" && t.via === "CommandLine")).toBe(true);
  });

  it("then an empty registry gives the Owner's note, and one that can't be read gives a code", async () => {
    const { env, reg } = await world();
    expect(await statusOf(env)).toEqual({ ok: true, status: { motifs: [], note: "No Motif has reported yet. Each one appears after its first probe." } });
    for (const broken of [() => Promise.reject(new Error("internal detail")), () => null, () => ({ registry: { version: 1, motifs: { echo: { state: "Sleeping" } }, history: [] }, manifests: {} })]) {
      env.REGISTRY = withMethod(reg.stub, "snapshot", broken);
      expect(await statusOf(env)).toEqual({ ok: false, reason: "registry_unavailable" });
    }
  });
});

describe("given the deployed entrypoint", () => {
  it("then OwnerSwitch answers over a real binding, and changes the one registry the Gateway reads", async () => {
    const entry = (exports as unknown as { OwnerSwitch: { status(): Promise<string>; disable(m: string): Promise<string>; enable(m: string): Promise<string> } }).OwnerSwitch;
    expect(JSON.parse(await entry.disable("tonic"))).toMatchObject({ ok: true, motif: "tonic", state: "Disabled" });
    expect(JSON.parse(await entry.status())).toMatchObject({ ok: true, status: { motifs: [{ motif: "tonic", state: "Disabled" }] } });
    // Read as the Gateway's snapshot does, by the object's name, not back through the switch.
    const gateways = (workerEnv.REGISTRY as { getByName(name: string): Pick<Stub, "snapshot"> }).getByName(REGISTRY_OBJECT);
    expect((await gateways.snapshot()).registry.motifs.tonic?.state).toBe("Disabled");
    expect(JSON.parse(await entry.enable("tonic"))).toMatchObject({ ok: true, motif: "tonic", state: "Offline" });
    expect(JSON.parse(await entry.disable("cadence"))).toEqual({ ok: false, reason: "unknown_motif" });
  });
});
