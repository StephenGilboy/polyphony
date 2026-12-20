// CAD-0007 PR 2: listing and routing from the isolate's registry snapshot.
// Each test gets a registry object of its own, put in a state through the
// real MotifRegistry (probe answers and the Owner's switch), and an env
// whose REGISTRY reaches only that object, counting reads. No request asks
// any Motif for its manifest: the probe's answers are the only way in.
// Acceptance 1, 4, 5, 7 (listing), the empty-registry and never-accepted
// lines (listing); security 2 (listing) and the stored-text line.
import { CONTRACT_VERSION, type ProbeAnswer } from "@polyphony/counterpoint";
import { runInDurableObject } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { REGISTRY_READ_TIMEOUT_MS } from "../../src/domain/limits.ts";
import { createPublicChat } from "../../src/shell/public_chat.ts";
import { MotifRegistry } from "../../src/shell/registry/durable_object.ts";
import { snapshotFor } from "../../src/shell/registry/snapshot.ts";
import { type RegistryNamespace, type SnapshotStub, freshEnv, harness, logsOf, modernCall, post } from "../helpers.ts";
import { TEST_HEALTH_POLICY } from "./fixtures.ts";

const registries = workerEnv.REGISTRY as unknown as RegistryNamespace;
const FRESH_MS = TEST_HEALTH_POLICY.snapshot_fresh_secs * 1000;
const MAX_AGE_MS = TEST_HEALTH_POLICY.snapshot_max_age_secs * 1000;

const tool = (name: string, scope: string) => ({ name, description: "A test Tool.", input_schema: { type: "object", properties: {}, additionalProperties: false }, required_scope: scope });
const manifestOf = (motif: string, tools: string[]) => JSON.stringify({ motif, contract: CONTRACT_VERSION, tools: tools.map((t) => tool(t, `${motif}:read`)) });
const answered = (text: string): ProbeAnswer => ({ Answered: { text, latency_ms: 5 } });

/** A Motif as a plain object: a manifest that counts how often it is asked for, and a call that counts too. */
function countingMotif(text: () => string) {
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

type Step = (r: MotifRegistry) => void;

/** A registry object of the test's own, put through `steps` by the real MotifRegistry with `env` as its bindings, and a namespace that reaches only it, counting snapshot reads. */
async function registryWith(env: Record<string, unknown>, ...steps: Step[]) {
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

const probe = (answers: Record<string, ProbeAnswer>): Step => (r) => void r.recordProbeRun(answers);
const disable = (motif: string): Step => (r) => void r.ownerAction(motif, "Disable", "Tool");

/** An env with `motifs` bound and its REGISTRY set later by the test. */
function envWith(motifs: Record<string, unknown>, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...freshEnv({}, { MOTIF_ECHO: undefined, MOTIF_TONIC: undefined, REGISTRY: null, ...overrides }), ...motifs };
}

const realNow: () => number = Date.now;
/** Sets Cadence's clock `ms` ahead of the real one (not cumulative). */
function advance(ms: number): void {
  Date.now = () => realNow() + ms;
}
afterEach(() => {
  Date.now = realNow;
});

async function listed(h: Awaited<ReturnType<typeof harness>>, grant = "all"): Promise<{ status: number; names?: string[] }> {
  const r = await post(
    h,
    { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: MODERN_META } },
    { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list", authorization: `Bearer polyphony-testkit-synthetic-claims.${grant}` },
  );
  if (r.status !== 200) return { status: r.status };
  const body = (await r.json()) as { result: { tools: { name: string }[] } };
  return { status: 200, names: body.result.tools.map((t) => t.name) };
}

const MODERN_META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };

const chatList = async (env: Record<string, unknown>) => JSON.parse(await createPublicChat({ motifTimeoutMs: 200 }).listTools(env)) as { tools?: { name: string }[]; error?: string };

describe("given a registry with an Online, an Offline, a Disabled and a never-probed Motif", () => {
  async function fourStates() {
    const motifs = {
      echo: countingMotif(() => manifestOf("echo", ["echo.say"])),
      vault: countingMotif(() => manifestOf("vault", ["vault.open"])),
      inspect: countingMotif(() => manifestOf("inspect", ["inspect.call"])),
      hanging: countingMotif(() => manifestOf("hanging", ["hanging.wait"])),
    };
    const env = envWith({ MOTIF_ECHO: motifs.echo.binding, MOTIF_VAULT: motifs.vault.binding, MOTIF_INSPECT: motifs.inspect.binding, MOTIF_HANGING: motifs.hanging.binding });
    const accepted = { MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])), MOTIF_VAULT: answered(manifestOf("vault", ["vault.open"])), MOTIF_INSPECT: answered(manifestOf("inspect", ["inspect.call"])) };
    const down = { MOTIF_ECHO: accepted.MOTIF_ECHO, MOTIF_VAULT: "TransportFailed" as const, MOTIF_INSPECT: accepted.MOTIF_INSPECT };
    const reg = await registryWith(env, probe(accepted), probe(accepted), probe(accepted), probe(down), probe(down), probe(down), disable("inspect"));
    env.REGISTRY = reg.ns;
    return { env, motifs, reg };
  }

  it("lists only the routable Motif's Tools, for each set of Scopes, on /mcp and in the chat (acceptance 1)", async () => {
    const { env, reg } = await fourStates();
    const { registry } = (await reg.stub.snapshot()) as { registry: { motifs: Record<string, { state: string }> } };
    expect(Object.fromEntries(Object.entries(registry.motifs).map(([m, h]) => [m, h.state]))).toEqual({ echo: "Online", inspect: "Disabled", vault: "Offline" });
    const h = await harness(env);
    expect(await listed(h, "all")).toEqual({ status: 200, names: ["echo.say"] });
    expect(await listed(h, "reader")).toEqual({ status: 200, names: ["echo.say"] });
    expect(await listed(h, "none")).toEqual({ status: 200, names: [] });
    expect((await chatList(env)).tools?.map((t) => t.name)).toEqual(["echo.say"]);
  });

  it("never asks any Motif for its manifest, and reads the registry once per fresh period (acceptance 4)", async () => {
    const { env, motifs, reg } = await fourStates();
    const h = await harness(env);
    for (let i = 0; i < 3; i++) await listed(h);
    await chatList(env);
    for (const m of Object.values(motifs)) expect(m.counts.manifest).toBe(0);
    // One read per env object: /mcp's and the chat's here share one.
    expect(reg.reads.count).toBe(1);
    advance(FRESH_MS);
    await listed(h);
    expect(reg.reads.count).toBe(2);
  });
});

describe("given the Owner disables a listed Motif", () => {
  it("takes effect once the isolate's copy is past its fresh period", async () => {
    const echo = countingMotif(() => manifestOf("echo", ["echo.say"]));
    const env = envWith({ MOTIF_ECHO: echo.binding });
    const reg = await registryWith(env, probe({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])) }));
    env.REGISTRY = reg.ns;
    const h = await harness(env);
    expect((await listed(h)).names).toEqual(["echo.say"]);
    await runInDurableObject(reg.stub as never, (_i: MotifRegistry, state) => void new MotifRegistry(state, env).ownerAction("echo", "Disable", "Tool"));
    expect((await listed(h)).names).toEqual(["echo.say"]);
    advance(FRESH_MS);
    expect((await listed(h)).names).toEqual([]);
  });
});

describe("given the probe accepts a new manifest", () => {
  it("lists and routes by the new manifest on the next read, and keeps no Tool only the old one had (acceptance 5)", async () => {
    const echo = countingMotif(() => "unused");
    const env = envWith({ MOTIF_ECHO: echo.binding });
    const reg = await registryWith(env, probe({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.old", "echo.say"])) }));
    env.REGISTRY = reg.ns;
    const h = await harness(env);
    expect((await listed(h)).names).toEqual(["echo.old", "echo.say"]);
    await runInDurableObject(reg.stub as never, (_i: MotifRegistry, state) => void new MotifRegistry(state, env).recordProbeRun({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.new", "echo.say"])) }));
    advance(FRESH_MS);
    expect((await listed(h)).names).toEqual(["echo.new", "echo.say"]);
    const old = await post(h, modernCall("echo.old").body, { ...modernCall("echo.old").headers, authorization: "Bearer polyphony-testkit-synthetic-claims.all" });
    expect(await old.json()).toEqual({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Unknown tool" } });
    const fresh = await post(h, modernCall("echo.new").body, { ...modernCall("echo.new").headers, authorization: "Bearer polyphony-testkit-synthetic-claims.all" });
    expect(fresh.status).toBe(200);
    expect(echo.counts.call).toBe(1);
    expect(echo.counts.manifest).toBe(0);
  });
});

describe("given one Motif's manifest was refused or failed at the probe", () => {
  it("leaves that Motif's Tools out and lists every other Motif (acceptance 4)", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding, MOTIF_STALE: countingMotif(() => "").binding, MOTIF_FLAKY: countingMotif(() => "").binding });
    const reg = await registryWith(
      env,
      probe({
        MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])),
        MOTIF_STALE: answered(JSON.stringify({ motif: "stale", contract: "99.0.0", tools: [tool("stale.ping", "stale:read")] })),
        MOTIF_FLAKY: "TransportFailed",
      }),
    );
    env.REGISTRY = reg.ns;
    expect((await listed(await harness(env))).names).toEqual(["echo.say"]);
    expect((await chatList(env)).tools?.map((t) => t.name)).toEqual(["echo.say"]);
  });
});

describe("given a readable registry that holds no Motif (first run)", () => {
  it("lists an empty list on /mcp and in the chat, and a Tool call gets the unknown-Tool answer", async () => {
    const echo = countingMotif(() => manifestOf("echo", ["echo.say"]));
    const env = envWith({ MOTIF_ECHO: echo.binding });
    env.REGISTRY = (await registryWith(env)).ns;
    const h = await harness(env);
    expect(await listed(h)).toEqual({ status: 200, names: [] });
    expect(await chatList(env)).toEqual({ tools: [] });
    const r = await post(h, modernCall("echo.say").body, { ...modernCall("echo.say").headers, authorization: "Bearer polyphony-testkit-synthetic-claims.all" });
    expect(await r.json()).toEqual({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Unknown tool" } });
    expect(echo.counts).toEqual({ manifest: 0, call: 0 });
  });
});

describe("security: listing without a usable snapshot (security 2)", () => {
  it("is 503 on /mcp and Unavailable in the chat when the registry can't be read and no copy is held", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    const reg = await registryWith(env, probe({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])) }));
    reg.breakWith("throw");
    env.REGISTRY = reg.ns;
    const { result, records, lines } = await logsOf(async () => listed(await harness(env)));
    expect(result).toEqual({ status: 503 });
    expect(await chatList(env)).toEqual({ error: "Unavailable." });
    expect(records.filter((r) => r.outcome === "registry_read_failed").map((r) => r.reason)).toEqual(["threw"]);
    expect(lines.join("\n")).not.toContain("internal detail");
  });

  it("keeps serving a copy past its fresh period while reads fail, and is 503 once it is past its max age", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    const reg = await registryWith(env, probe({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])) }));
    env.REGISTRY = reg.ns;
    const h = await harness(env);
    expect((await listed(h)).names).toEqual(["echo.say"]);
    reg.breakWith("throw");
    advance(MAX_AGE_MS - 1000);
    expect((await listed(h)).names).toEqual(["echo.say"]);
    expect((await chatList(env)).tools?.map((t) => t.name)).toEqual(["echo.say"]);
    advance(MAX_AGE_MS + 1000);
    expect(await listed(h)).toEqual({ status: 503 });
    expect(await chatList(env)).toEqual({ error: "Unavailable." });
  });

  it("is 503 with no Health policy, for a list and a call, and the chat is Unavailable; the registry isn't read", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding }, { CADENCE_HEALTH_POLICY: undefined });
    const reg = await registryWith(env);
    env.REGISTRY = reg.ns;
    const h = await harness(env);
    const list = await post(h, { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, { "mcp-method": "tools/list" });
    expect(list.status).toBe(503);
    expect(await list.json()).toEqual({ error: "config:health_policy" });
    const call = await post(h, modernCall("echo.say").body, modernCall("echo.say").headers);
    expect(call.status).toBe(503);
    expect(await chatList(env)).toEqual({ error: "Unavailable." });
    expect(JSON.parse(await createPublicChat().callTool(env, "echo.say", "{}", crypto.randomUUID()))).toEqual({ content: [{ type: "text", text: "Unavailable." }], isError: true });
    expect(reg.reads.count).toBe(0);
  });
});

describe("security: stored manifest text the registry's digest doesn't match", () => {
  it("leaves that Motif's Tools out of the routing table, logs its id once, and keeps the others", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding, MOTIF_VAULT: countingMotif(() => "").binding });
    const reg = await registryWith(env, probe({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])), MOTIF_VAULT: answered(manifestOf("vault", ["vault.open"])) }));
    // The same registry, but vault's stored text swapped for one naming a Tool its digest never covered.
    const tampered: RegistryNamespace = {
      getByName: () => ({
        snapshot: async () => {
          const s = (await reg.stub.snapshot()) as { registry: unknown; manifests: Record<string, string> };
          return { ...s, manifests: { ...s.manifests, vault: manifestOf("vault", ["vault.open", "vault.drain"]) } };
        },
      }),
    };
    env.REGISTRY = tampered;
    const h = await harness(env);
    const { records } = await logsOf(async () => {
      expect((await listed(h)).names).toEqual(["echo.say"]);
      expect((await listed(h)).names).toEqual(["echo.say"]);
    });
    expect(records.filter((r) => r.outcome === "motif_left_out").map((r) => r.reason)).toEqual(["vault"]);
    const r = await post(h, modernCall("vault.drain").body, { ...modernCall("vault.drain").headers, authorization: "Bearer polyphony-testkit-synthetic-claims.all" });
    expect(await r.json()).toEqual({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Unknown tool" } });
  });
});

describe("security: stored text that changes under the same digest", () => {
  it("is judged again on the next read and left out", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    const reg = await registryWith(env, probe({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])) }));
    let tamper = false;
    env.REGISTRY = {
      getByName: (): SnapshotStub => ({
        snapshot: async () => {
          const s = (await reg.stub.snapshot()) as { registry: unknown; manifests: Record<string, string> };
          return tamper ? { ...s, manifests: { echo: manifestOf("echo", ["echo.say", "echo.drain"]) } } : s;
        },
      }),
    };
    const h = await harness(env);
    expect((await listed(h)).names).toEqual(["echo.say"]);
    tamper = true;
    advance(FRESH_MS);
    expect((await listed(h)).names).toEqual([]);
  });
});

describe("the isolate's snapshot reads", () => {
  it("give every waiter its own timeout when the shared read never settles", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    const reg = await registryWith(env);
    reg.breakWith("hang");
    env.REGISTRY = reg.ns;
    const now = Date.now();
    const started = realNow();
    const [first, second] = await Promise.all([snapshotFor(env, now, 50), snapshotFor(env, now, 50)]);
    expect(realNow() - started).toBeLessThan(REGISTRY_READ_TIMEOUT_MS);
    for (const v of [first, second]) expect(v).toMatchObject({ ok: true, freshness: "Unusable", snapshot: null });
    // A second later, the dead read is past its timeout and abandoned; no read is due, so none starts.
    expect((await snapshotFor(env, now + 1000, 50)).ok).toBe(true);
    expect(reg.reads.count).toBe(1);
  });

  it("let concurrent first requests in a cold isolate share the first read", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    const reg = await registryWith(env, probe({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])) }));
    reg.breakWith("slow");
    env.REGISTRY = reg.ns;
    const now = Date.now();
    const views = await Promise.all([snapshotFor(env, now), snapshotFor(env, now), snapshotFor(env, now + 5)]);
    for (const v of views) expect(v).toMatchObject({ ok: true, freshness: "Fresh" });
    expect(reg.reads.count).toBe(1);
  });

  it("join a read in flight only within the read timeout from its start", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    const reg = await registryWith(env);
    reg.breakWith("never");
    env.REGISTRY = reg.ns;
    const t0 = Date.now();
    await snapshotFor(env, t0, 200);
    // Inside the bound: joins the dead read and waits its own timeout.
    let started = realNow();
    await snapshotFor(env, t0 + 100, 200);
    expect(realNow() - started).toBeGreaterThanOrEqual(150);
    // Past the bound: the read is abandoned, so the request doesn't wait.
    started = realNow();
    await snapshotFor(env, t0 + 200, 200);
    expect(realNow() - started).toBeLessThan(150);
    expect(reg.reads.count).toBe(1);
  });

  it("never let an abandoned read's late answer replace a copy read after it", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    const older = await registryWith(env, probe({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.old"])) }));
    const newer = await registryWith(env, probe({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.new"])) }));
    let reads = 0;
    let late: Promise<unknown> | undefined;
    env.REGISTRY = {
      getByName: (): SnapshotStub => ({
        snapshot: async () => {
          reads += 1;
          if (reads === 1) {
            late = new Promise((resolve) => setTimeout(resolve, 150)).then(() => older.stub.snapshot());
            return late;
          }
          return newer.stub.snapshot();
        },
      }),
    };
    const t0 = Date.now();
    expect(await snapshotFor(env, t0, 50)).toMatchObject({ snapshot: null });
    const fresh = await snapshotFor(env, t0 + FRESH_MS, 50);
    expect(fresh).toMatchObject({ freshness: "Fresh" });
    await late;
    await new Promise((resolve) => setTimeout(resolve, 10));
    const after = await snapshotFor(env, t0 + FRESH_MS + 1000, 50);
    expect(after.ok && after.routing.motifs.route("echo.new").ok).toBe(true);
    expect(after.ok && after.routing.motifs.route("echo.old").ok).toBe(false);
  });

  it("abandon a shared read that never settles, so a later due request reads again and the isolate recovers", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    const reg = await registryWith(env, probe({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])) }));
    env.REGISTRY = reg.ns;
    const t0 = Date.now();
    expect(await snapshotFor(env, t0, 50)).toMatchObject({ freshness: "Fresh" });
    reg.breakWith("never");
    expect(await snapshotFor(env, t0 + FRESH_MS, 50)).toMatchObject({ freshness: "Stale" });
    // Not due yet, and the dead read is past its timeout: abandoned, no new read, the held copy still serves.
    expect(await snapshotFor(env, t0 + FRESH_MS + 1000, 50)).toMatchObject({ freshness: "Stale" });
    expect(reg.reads.count).toBe(2);
    reg.breakWith(null);
    const later = await snapshotFor(env, t0 + MAX_AGE_MS + 10 * FRESH_MS, 50);
    expect(later).toMatchObject({ ok: true, freshness: "Fresh" });
    expect(reg.reads.count).toBe(3);
  });

  it("don't retry a failed read before a fresh period has passed", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    const reg = await registryWith(env);
    reg.breakWith("throw");
    env.REGISTRY = reg.ns;
    const now = Date.now();
    await logsOf(async () => {
      await snapshotFor(env, now);
      await snapshotFor(env, now + FRESH_MS - 1000);
      expect(reg.reads.count).toBe(1);
      await snapshotFor(env, now + FRESH_MS);
      expect(reg.reads.count).toBe(2);
    });
  });

  it("keep the copy they hold when a later answer isn't a registry", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    const reg = await registryWith(env, probe({ MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])) }));
    let bad = false;
    env.REGISTRY = { getByName: (): SnapshotStub => ({ snapshot: async () => (bad ? { registry: null, manifests: {} } : reg.stub.snapshot()) }) };
    const t0 = Date.now();
    expect(await snapshotFor(env, t0)).toMatchObject({ freshness: "Fresh" });
    bad = true;
    const { result } = await logsOf(() => snapshotFor(env, t0 + FRESH_MS));
    expect(result).toMatchObject({ ok: true, freshness: "Stale", snapshot: { readAt: Math.floor(t0 / 1000) } });
    expect(result.ok && result.routing.manifests.length).toBe(1);
  });

  it("are refused, not trusted, when the answer isn't a registry", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    for (const answer of [null, "registry", { registry: { version: "1", motifs: {}, history: [] }, manifests: {} }, { registry: { version: 1, motifs: {}, history: [] }, manifests: { echo: 7 } }]) {
      env.REGISTRY = { getByName: (): SnapshotStub => ({ snapshot: async () => answer }) };
      const { result, records } = await logsOf(() => snapshotFor({ ...env }, Date.now()));
      expect(result).toMatchObject({ ok: true, snapshot: null, freshness: "Unusable" });
      expect(records.filter((r) => r.outcome === "registry_read_failed").map((r) => r.reason)).toEqual(["shape"]);
    }
  });
});
