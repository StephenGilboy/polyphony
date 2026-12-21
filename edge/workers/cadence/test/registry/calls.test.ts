// CAD-0007 PR 3: Tool calls through D-60's one ordered check (checkCall /
// chatCheckCall) against the isolate's snapshot, on /mcp and in the chat.
// Acceptance 2, 3, 7, 8 and the never-accepted and empty-registry lines
// (calls); security 1, 2, 6, 8 and the no-snapshot line.
import { afterEach, describe, expect, it } from "vitest";
import { createPublicChat } from "../../src/shell/public_chat.ts";
import { harness, logsOf, modernCall, post } from "../helpers.ts";
import { MAX_AGE_MS, advance, answered, countingMotif, disable, envWith, manifestOf, probe, registryWith, resetClock } from "./states.ts";

afterEach(resetClock);

const UNKNOWN = { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Unknown tool" } };
const TEMPORARILY = { content: [{ type: "text", text: "This tool is temporarily unavailable." }], isError: true };
const CHAT_UNAVAILABLE = { content: [{ type: "text", text: "Unavailable." }], isError: true };
const CHAT_UNKNOWN = { content: [{ type: "text", text: "Unknown tool." }], isError: true };
const token = (grant: string) => `Bearer polyphony-testkit-synthetic-claims.${grant}`;

type H = Awaited<ReturnType<typeof harness>>;

/** One tools/call on /mcp as `grant`: the HTTP status, and the JSON-RPC body (the SDK's answer is read off its event stream). */
async function call(h: H, name: string, grant: string): Promise<{ status: number; body: unknown }> {
  const c = modernCall(name, {});
  const r = await post(h, c.body, { ...c.headers, authorization: token(grant) });
  const text = await r.text();
  const data = text.startsWith("event:") ? (text.split("\n").find((l) => l.startsWith("data:")) ?? "data: null").slice(5) : text;
  let body: unknown;
  try {
    body = JSON.parse(data);
  } catch {
    body = text;
  }
  return { status: r.status, body };
}

/** The Tool result's content and isError, without the SDK's own fields. */
const resultOf = (r: { body: unknown }) => {
  const res = (r.body as { result?: { content?: unknown; isError?: unknown } }).result;
  return { content: res?.content, isError: res?.isError };
};

const chatCall = async (env: Record<string, unknown>, name: string) => JSON.parse(await createPublicChat({ motifTimeoutMs: 200 }).callTool(env, name, "{}", crypto.randomUUID())) as unknown;

/** Echo (a Public Scope) and vault (a private one) each in `state`, plus an Online inspect beside them. */
async function inState(state: "Online" | "Degraded" | "Offline" | "Disabled" | "never probed" | "never accepted") {
  const echo = countingMotif(() => "");
  const vault = countingMotif(() => "");
  const inspect = countingMotif(() => "");
  const env = envWith({ MOTIF_ECHO: echo.binding, MOTIF_VAULT: vault.binding, MOTIF_INSPECT: inspect.binding });
  const good = { MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])), MOTIF_VAULT: answered(manifestOf("vault", ["vault.open"])), MOTIF_INSPECT: answered(manifestOf("inspect", ["inspect.call"])) };
  const onlyInspect = { MOTIF_INSPECT: good.MOTIF_INSPECT };
  const down = { ...good, MOTIF_ECHO: "TransportFailed" as const, MOTIF_VAULT: "TransportFailed" as const };
  const refused = { ...good, MOTIF_ECHO: answered(JSON.stringify({ motif: "echo", contract: "99.0.0", tools: [] })), MOTIF_VAULT: answered("not a manifest") };
  const steps = {
    Online: [probe(good), probe(good), probe(good)],
    Degraded: [probe(good)],
    Offline: [probe(good), probe(down), probe(down), probe(down)],
    Disabled: [probe(good), disable("echo"), disable("vault")],
    "never probed": [probe(onlyInspect)],
    "never accepted": [probe(refused), probe(refused)],
  }[state];
  const reg = await registryWith(env, ...steps);
  env.REGISTRY = reg.ns;
  return { env, echo, vault, inspect, reg, h: await harness(env) };
}

describe("given a Motif that can't take calls now, and a caller holding its Scope", () => {
  it.each(["Offline", "Disabled"] as const)("when %s, the call gets the one fixed unavailable result and the Motif is never contacted (acceptance 2, security 6)", async (state) => {
    const s = await inState(state);
    const before = await s.reg.stub.snapshot();
    for (let i = 0; i < 5; i++) {
      const r = await call(s.h, "echo.say", "all");
      expect(r.status).toBe(200);
      expect(resultOf(r)).toEqual(TEMPORARILY);
      expect(resultOf(await call(s.h, "vault.open", "all"))).toEqual(TEMPORARILY);
      expect(await chatCall(s.env, "echo.say")).toEqual(CHAT_UNAVAILABLE);
    }
    expect(s.echo.counts).toEqual({ manifest: 0, call: 0 });
    expect(s.vault.counts).toEqual({ manifest: 0, call: 0 });
    // Nothing a call does writes to the registry.
    expect(await s.reg.stub.snapshot()).toEqual(before);
    // Another Motif is still called.
    expect((await call(s.h, "inspect.call", "all")).status).toBe(200);
    expect(s.inspect.counts.call).toBe(1);
  });

  it("names no state, reason or detail in the answer or the request's log line beyond the Motif and Tool (security 8)", async () => {
    const s = await inState("Offline");
    const { result, records } = await logsOf(() => call(s.h, "echo.say", "all"));
    expect(resultOf(result)).toEqual(TEMPORARILY);
    expect(JSON.stringify(resultOf(result))).not.toMatch(/Offline|Disabled|Probe|failures|cool|version/i);
    expect(records.find((r) => r.request_id !== undefined && r.request_id !== null)).toMatchObject({ outcome: "refused", motif: "echo", tool: "echo.say", reason: "tools-call:motif_unavailable" });
  });
});

describe("given a Motif in a routable state", () => {
  it.each(["Online", "Degraded"] as const)("when %s, the call reaches it on both doors (acceptance 3)", async (state) => {
    const s = await inState(state);
    expect((await call(s.h, "echo.say", "all")).body).toMatchObject({ result: { content: [{ text: "called" }] } });
    expect(await chatCall(s.env, "echo.say")).toMatchObject({ content: [{ text: "called" }] });
    expect(s.echo.counts.call).toBe(2);
  });
});

describe("security: the same answer in every state for a caller without the Scope (security 1)", () => {
  const states = ["Online", "Degraded", "Offline", "Disabled"] as const;

  it("a Public Scope the token lacks is the same 403 in every state", async () => {
    const answers = [];
    for (const state of states) {
      const s = await inState(state);
      const r = await call(s.h, "echo.say", "other");
      answers.push(r);
      expect(s.echo.counts.call).toBe(0);
    }
    expect(answers[0]?.status).toBe(403);
    for (const a of answers) expect(a).toEqual(answers[0]);
  });

  it("a private Scope the token lacks is the same unknown-Tool answer in every state, and in the chat", async () => {
    for (const state of states) {
      const s = await inState(state);
      expect(await call(s.h, "vault.open", "none"), state).toEqual({ status: 200, body: UNKNOWN });
      expect(await chatCall(s.env, "vault.open"), state).toEqual(CHAT_UNKNOWN);
      expect(s.vault.counts.call).toBe(0);
    }
  });
});

describe("given a Motif with no accepted manifest, or an empty registry", () => {
  it.each(["never probed", "never accepted"] as const)("when %s, its Tools are the unknown-Tool answer for every token, with or without the Scope", async (state) => {
    const s = await inState(state);
    for (const grant of ["all", "reader", "other", "none"]) {
      for (const name of ["echo.say", "vault.open"]) expect(await call(s.h, name, grant), `${grant} ${name}`).toEqual({ status: 200, body: UNKNOWN });
    }
    expect(await chatCall(s.env, "echo.say")).toEqual(CHAT_UNKNOWN);
    expect(s.echo.counts).toEqual({ manifest: 0, call: 0 });
    // The registry wasn't asked to probe it: a call writes nothing.
    expect(((await s.reg.stub.snapshot()) as { registry: unknown }).registry).not.toHaveProperty(["motifs", "echo", "digest"], expect.any(String));
  });

  it("on an empty registry every Tool is the unknown-Tool answer", async () => {
    const echo = countingMotif(() => "");
    const env = envWith({ MOTIF_ECHO: echo.binding });
    env.REGISTRY = (await registryWith(env)).ns;
    const h = await harness(env);
    for (const grant of ["all", "other", "none"]) expect(await call(h, "echo.say", grant)).toEqual({ status: 200, body: UNKNOWN });
    expect(await chatCall(env, "echo.say")).toEqual(CHAT_UNKNOWN);
    expect(echo.counts.call).toBe(0);
  });
});

describe("security: no usable snapshot (security 2)", () => {
  it("with none held, every Tool name and every token gets the same 503, and the chat is Unavailable", async () => {
    const s = await inState("Online");
    s.reg.breakWith("throw");
    const answers = [];
    // Every well-formed name: a name that can't be a Tool name at all is the unknown-Tool answer in every state.
    for (const name of ["echo.say", "vault.open", "nothing.here", "inspect.call"]) {
      for (const grant of ["all", "other", "none"]) answers.push(await call(s.h, name, grant));
    }
    expect(answers[0]).toEqual({ status: 503, body: { error: "unavailable" } });
    for (const a of answers) expect(a).toEqual(answers[0]);
    expect(await chatCall(s.env, "echo.say")).toEqual(CHAT_UNAVAILABLE);
    expect(await chatCall(s.env, "nothing.here")).toEqual(CHAT_UNAVAILABLE);
    expect(s.echo.counts.call).toBe(0);
  });

  it("while reads fail, a held copy serves calls until its max age, then a call with the Scope is 503; one without keeps its answer", async () => {
    const s = await inState("Online");
    expect((await call(s.h, "echo.say", "all")).status).toBe(200);
    const withoutScope = await call(s.h, "echo.say", "other");
    s.reg.breakWith("throw");
    advance(MAX_AGE_MS - 1000);
    expect((await call(s.h, "echo.say", "all")).body).toMatchObject({ result: { content: [{ text: "called" }] } });
    advance(MAX_AGE_MS + 1000);
    expect(await call(s.h, "echo.say", "all")).toEqual({ status: 503, body: { error: "unavailable" } });
    // A held but too old snapshot keeps D-60's order: routing and Scope first, so the 403 is the same as before.
    expect(await call(s.h, "echo.say", "other")).toEqual(withoutScope);
    expect(withoutScope.status).toBe(403);
    expect(await chatCall(s.env, "echo.say")).toEqual(CHAT_UNAVAILABLE);
  });
});
