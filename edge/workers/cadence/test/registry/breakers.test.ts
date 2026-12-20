// CAD-0007 PR 4: the isolate breaker. Each env object stands for one
// isolate (Cadence keeps its per-isolate state per env object). Calls that
// time out or throw open that isolate's breaker for that Motif after the
// Health policy's isolate_open_after; any answer, a Tool error included,
// closes it. Acceptance 6; security 3, 4, 5, 7 and the thrown-call line.
import { afterEach, describe, expect, it } from "vitest";
import { createPublicChat } from "../../src/shell/public_chat.ts";
import { harness, logsOf, modernCall, post } from "../helpers.ts";
import { TEST_HEALTH_POLICY } from "./fixtures.ts";
import { FRESH_MS, advance, answered, disable, envWith, manifestOf, probe, registryWith, resetClock } from "./states.ts";

afterEach(resetClock);

const OPEN_AFTER = TEST_HEALTH_POLICY.isolate_open_after;
const COOL_DOWN_MS = TEST_HEALTH_POLICY.isolate_cool_down_secs * 1000;
const TIMEOUT_MS = 100;
const TEMPORARILY = { content: [{ type: "text", text: "This tool is temporarily unavailable." }], isError: true };
const FAILED = { content: [{ type: "text", text: "The tool failed." }], isError: true };

type Mode = "ok" | "throw" | "hang" | "tool_error" | "malformed";

/** A Motif whose next calls behave as `mode`, counting the calls that reach it. */
function switchable(mode: Mode = "ok") {
  const s = { mode, calls: 0 };
  const binding = {
    async manifest(): Promise<string> {
      throw new Error("never asked on the request path");
    },
    async call(): Promise<string> {
      s.calls += 1;
      if (s.mode === "throw") throw new Error("internal detail: 10.0.0.7");
      if (s.mode === "hang") return new Promise((resolve) => setTimeout(() => resolve('{"kind":"ok","content":[]}'), 2_000));
      if (s.mode === "tool_error") return JSON.stringify({ kind: "err", code: "invalid_arguments", message: "bad" });
      if (s.mode === "malformed") return "not json";
      return JSON.stringify({ kind: "ok", content: [{ type: "text", text: "called" }] });
    },
  };
  return { s, binding };
}

const GOOD = { MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])), MOTIF_INSPECT: answered(manifestOf("inspect", ["inspect.call"])) };

/** Echo and inspect, both Online in one registry; each `isolate()` is a new env object over it (a new isolate). */
async function world() {
  const echo = switchable();
  const inspect = switchable();
  const motifs = { MOTIF_ECHO: echo.binding, MOTIF_INSPECT: inspect.binding };
  const base = envWith(motifs);
  const reg = await registryWith(base, probe(GOOD), probe(GOOD), probe(GOOD));
  const isolate = async () => {
    const env = { ...base, REGISTRY: reg.ns };
    return { env, h: await harness(env, { motifTimeoutMs: TIMEOUT_MS }) };
  };
  return { echo, inspect, reg, isolate, base };
}

type H = Awaited<ReturnType<typeof harness>>;

async function call(h: H, name = "echo.say"): Promise<unknown> {
  const c = modernCall(name, {});
  const r = await post(h, c.body, { ...c.headers, authorization: "Bearer polyphony-testkit-synthetic-claims.all" });
  const text = await r.text();
  const data = text.startsWith("event:") ? (text.split("\n").find((l) => l.startsWith("data:")) ?? "data: null").slice(5) : text;
  const body = JSON.parse(data) as { result?: { content?: unknown; isError?: unknown } };
  return body.result === undefined ? body : { content: body.result.content, isError: body.result.isError };
}

const chatCall = async (env: Record<string, unknown>) => JSON.parse(await createPublicChat({ motifTimeoutMs: TIMEOUT_MS }).callTool(env, "echo.say", "{}", crypto.randomUUID())) as unknown;

describe("given a Motif whose calls time out or throw (acceptance 6, security 4)", () => {
  it.each(["hang", "throw"] as const)("when they %s, the breaker opens after isolate_open_after failures and later calls fail fast without reaching it", async (mode) => {
    const w = await world();
    const { h } = await w.isolate();
    w.echo.s.mode = mode;
    for (let i = 0; i < OPEN_AFTER; i++) expect(await call(h)).toEqual(FAILED);
    expect(w.echo.s.calls).toBe(OPEN_AFTER);
    const started = Date.now();
    for (let i = 0; i < 3; i++) expect(await call(h)).toEqual(TEMPORARILY);
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS * 3);
    expect(w.echo.s.calls).toBe(OPEN_AFTER);
    // Another Motif in the same isolate is unaffected.
    expect(await call(h, "inspect.call")).toEqual({ content: [{ type: "text", text: "called" }], isError: undefined });
  });

  it("logs one motif_breaker_open line naming the Motif, never the failure's detail", async () => {
    const w = await world();
    const { h } = await w.isolate();
    w.echo.s.mode = "throw";
    const { records, lines } = await logsOf(async () => {
      for (let i = 0; i < OPEN_AFTER + 3; i++) await call(h);
    });
    expect(records.filter((r) => r.outcome === "motif_breaker_open").map((r) => r.motif)).toEqual(["echo"]);
    expect(lines.join("\n")).not.toContain("10.0.0.7");
  });

  it("counts calls through the chat in the same isolate's breaker", async () => {
    const w = await world();
    const { env, h } = await w.isolate();
    w.echo.s.mode = "throw";
    for (let i = 0; i < OPEN_AFTER; i++) await chatCall(env);
    expect(await call(h)).toEqual(TEMPORARILY);
    expect(await chatCall(env)).toEqual({ content: [{ type: "text", text: "Unavailable." }], isError: true });
    expect(w.echo.s.calls).toBe(OPEN_AFTER);
  });
});

describe("security: a caller can't open a Motif's breaker with its own failures (security 3)", () => {
  it.each(["tool_error", "malformed"] as const)("a %s answer never counts, however many there are", async (mode) => {
    const w = await world();
    const { h } = await w.isolate();
    w.echo.s.mode = mode;
    for (let i = 0; i < OPEN_AFTER * 3; i++) await call(h);
    expect(w.echo.s.calls).toBe(OPEN_AFTER * 3);
    w.echo.s.mode = "ok";
    expect(await call(h)).toEqual({ content: [{ type: "text", text: "called" }], isError: undefined });
  });

  it("refused input and unknown or out-of-Scope Tools never reach the Motif or count", async () => {
    const w = await world();
    const { h } = await w.isolate();
    w.echo.s.mode = "throw";
    for (let i = 0; i < OPEN_AFTER * 2; i++) {
      await post(h, modernCall("echo.nope").body, { ...modernCall("echo.nope").headers, authorization: "Bearer polyphony-testkit-synthetic-claims.all" });
      await post(h, modernCall("echo.say").body, { ...modernCall("echo.say").headers, authorization: "Bearer polyphony-testkit-synthetic-claims.other" });
    }
    expect(w.echo.s.calls).toBe(0);
    w.echo.s.mode = "ok";
    expect(await call(h)).toEqual({ content: [{ type: "text", text: "called" }], isError: undefined });
  });

  it("an answer between failures closes the breaker again", async () => {
    const w = await world();
    const { h } = await w.isolate();
    for (let i = 0; i < OPEN_AFTER * 3; i++) {
      w.echo.s.mode = i % 2 === 0 ? "throw" : "ok";
      await call(h);
    }
    expect(w.echo.s.calls).toBe(OPEN_AFTER * 3);
  });
});

describe("given an open breaker", () => {
  async function opened() {
    const w = await world();
    const i = await w.isolate();
    w.echo.s.mode = "throw";
    for (let n = 0; n < OPEN_AFTER; n++) await call(i.h);
    expect(await call(i.h)).toEqual(TEMPORARILY);
    return { ...w, ...i };
  }

  it("lets one trial call through after the cool-down, and closes when it is answered", async () => {
    const w = await opened();
    w.echo.s.mode = "ok";
    advance(COOL_DOWN_MS);
    expect(await call(w.h)).toEqual({ content: [{ type: "text", text: "called" }], isError: undefined });
    expect(await call(w.h)).toEqual({ content: [{ type: "text", text: "called" }], isError: undefined });
  });

  it("reopens calls as soon as the isolate reads a newer snapshot version", async () => {
    const w = await opened();
    w.echo.s.mode = "ok";
    // The probe saw a change (here inspect turns slow), so the registry version moves past the one the breaker opened under.
    const { runInDurableObject } = await import("cloudflare:test");
    const { MotifRegistry } = await import("../../src/shell/registry/durable_object.ts");
    await runInDurableObject(w.reg.stub as never, (_i: unknown, state) => void new MotifRegistry(state, w.base).recordProbeRun({ MOTIF_INSPECT: { Answered: { text: manifestOf("inspect", ["inspect.call"]), latency_ms: TEST_HEALTH_POLICY.slow_probe_ms } } }));
    advance(FRESH_MS);
    expect(await call(w.h)).toEqual({ content: [{ type: "text", text: "called" }], isError: undefined });
  });

  it("is this isolate's alone: another isolate still calls the Motif (security 7)", async () => {
    const w = await opened();
    const other = await w.isolate();
    const before = w.echo.s.calls;
    expect(await call(other.h)).toEqual(FAILED);
    expect(w.echo.s.calls).toBe(before + 1);
  });

  it("writes nothing to the registry", async () => {
    const w = await opened();
    const before = await w.reg.stub.snapshot();
    for (let n = 0; n < 3; n++) await call(w.h);
    expect(await w.reg.stub.snapshot()).toEqual(before);
  });
});

describe("security: a breaker never lets a Disabled Motif through (security 5)", () => {
  it("not after its cool-down, not after an answer, and not under a newer snapshot", async () => {
    const echo = switchable("ok");
    const env = envWith({ MOTIF_ECHO: echo.binding });
    const reg = await registryWith(env, probe({ MOTIF_ECHO: GOOD.MOTIF_ECHO }), probe({ MOTIF_ECHO: GOOD.MOTIF_ECHO }), disable("echo"));
    env.REGISTRY = reg.ns;
    const h = await harness(env, { motifTimeoutMs: TIMEOUT_MS });
    for (const ms of [0, COOL_DOWN_MS, COOL_DOWN_MS + FRESH_MS * 2]) {
      advance(ms);
      expect(await call(h)).toEqual(TEMPORARILY);
    }
    expect(echo.s.calls).toBe(0);
  });
});
