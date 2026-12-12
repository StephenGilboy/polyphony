// CAD-0004 PR 2 (D-327): the per-Grant limit on Cadence's request path, in
// the staging pool with a fake Rate Limiting binding that counts by key and
// can be told to deny, throw or answer oddly. Security scenarios first.
import { testToken } from "@polyphony/testkit/authority";
import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { RETRY_AFTER_SECONDS, grantLimitDecision, limitKey } from "../src/domain/grant_limit.ts";
import { checkGrantLimit } from "../src/shell/grant_limit.ts";
import { freshEnv, harness, logsOf, modernCall, post } from "./helpers.ts";

type Counting = { callCount(): Promise<number> };
const counter = (env: Record<string, unknown>, name: string) => env[name] as Counting;

/** A fake binding: `allow` answers per key (count so far, 1-based); records every key it saw. */
function fakeLimiter(allow: (key: string, n: number) => unknown = () => ({ success: true })) {
  const keys: string[] = [];
  const counts = new Map<string, number>();
  return {
    keys,
    async limit(options: { key: string }) {
      keys.push(options.key);
      const n = (counts.get(options.key) ?? 0) + 1;
      counts.set(options.key, n);
      return allow(options.key, n);
    },
  };
}

const overOne = () => fakeLimiter((_k, n) => ({ success: n <= 1 }));

/** A REGISTRY stand-in that counts every reach for the registry object, then passes it on. */
function countingRegistry(env: Record<string, unknown>) {
  const real = env["REGISTRY"] as { getByName(name: string): unknown };
  const seen = { reads: 0 };
  return { seen, binding: { getByName: (name: string) => (seen.reads++, real.getByName(name)) } };
}

const SAY = () => modernCall("echo.say", { text: "x" });

describe("security: the limit key comes only from Fermata's answer", () => {
  it("is grant:<id>, whatever Grant, Subject or address headers the client sends", async () => {
    const limiter = fakeLimiter();
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: limiter });
    const h = await harness(env);
    const call = SAY();
    const r = await post(h, call.body, {
      ...call.headers,
      "x-grant": "grant-other",
      "x-subject": "someone-else",
      "cf-connecting-ip": "203.0.113.9",
      "x-forwarded-for": "198.51.100.7",
    });
    expect(r.status).toBe(200);
    expect(limiter.keys).toEqual(["grant:grant-reader"]);
  });
});

describe("security: a Grant over its limit", () => {
  it("gets 429 with Retry-After: 60, its Motif is never contacted and the registry is never read", async () => {
    const limiter = overOne();
    const base = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: limiter });
    const registry = countingRegistry(base);
    const env = { ...base, REGISTRY: registry.binding };
    const h = await harness(env);
    const first = SAY();
    expect((await post(h, first.body, first.headers)).status).toBe(200);
    const motifCalls = await counter(env, "MOTIF_ECHO").callCount();
    const reads = registry.seen.reads;
    const call = modernCall("echo.say", { text: "x" }, 7);
    const r = await post(h, call.body, call.headers);
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("60");
    expect(await r.json()).toEqual({ jsonrpc: "2.0", id: 7, error: { code: -32000, message: "Too many requests" } });
    expect(await counter(env, "MOTIF_ECHO").callCount()).toBe(motifCalls);
    expect(registry.seen.reads).toBe(reads);
  });

  it("is counted on tools/list too, so listing can't be flooded", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: overOne() });
    const h = await harness(env);
    const body = { jsonrpc: "2.0", id: 2, method: "tools/list", params: { _meta: modernCall("x").body.params._meta } };
    const callOnce = async () => post(h, body, { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" });
    expect((await callOnce()).status).toBe(200);
    expect((await callOnce()).status).toBe(429);
  });

  it("is counted on initialize too", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: overOne() });
    const h = await harness(env);
    const body = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } };
    const callOnce = async () => post(h, body, {});
    expect((await callOnce()).status).toBe(200);
    expect((await callOnce()).status).toBe(429);
  });

  it("leaves another Grant served", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: overOne() });
    const h = await harness(env);
    const call = SAY();
    expect((await post(h, call.body, call.headers)).status).toBe(200);
    expect((await post(h, call.body, call.headers)).status).toBe(429);
    const other = await post(h, call.body, { ...call.headers, authorization: `Bearer ${testToken("all")}` });
    expect(other.status).toBe(200);
  });

  it("names no Grant, number or Motif in the answer, and the log line says limited without a Grant id", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: overOne() });
    const h = await harness(env);
    const call = SAY();
    await post(h, call.body, call.headers);
    const { result, lines, records } = await logsOf(async () => {
      const r = await post(h, call.body, call.headers);
      return { status: r.status, text: await r.text(), headers: JSON.stringify([...r.headers]) };
    });
    expect(result.status).toBe(429);
    for (const leak of ["grant-reader", "echo", "1000"]) {
      expect(result.text).not.toContain(leak);
      expect(result.headers).not.toContain(leak);
    }
    expect(records.at(-1)).toMatchObject({ outcome: "limited", status: 429 });
    expect(lines.join("\n")).not.toContain("grant-reader");
  });
});

describe("security: a limiter that can't answer fails closed", () => {
  const broken: Record<string, unknown> = {
    missing: undefined,
    throwing: { limit: async () => Promise.reject(new Error("rate limiter down")) },
    "odd answer": { limit: async () => ({ success: "yes" }) },
    "not a binding": { limit: 1 },
  };
  for (const [name, binding] of Object.entries(broken)) {
    it(`gives 503 and contacts no Motif when the binding is ${name}`, async () => {
      const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: binding });
      const h = await harness(env);
      const before = await counter(env, "MOTIF_ECHO").callCount();
      const call = SAY();
      const { result, lines, records } = await logsOf(async () => {
        const r = await post(h, call.body, call.headers);
        return { status: r.status, text: await r.text() };
      });
      expect(result.status).toBe(503);
      expect(JSON.parse(result.text)).toEqual({ error: "unavailable" });
      expect(lines.join("\n")).not.toContain("grant-reader");
      expect(await counter(env, "MOTIF_ECHO").callCount()).toBe(before);
      expect(records.at(-1)).toMatchObject({ outcome: "limit_unavailable", status: 503 });
    });
  }
});

describe("security: a refused token moves no counter", () => {
  it("is 401 before the limit is asked", async () => {
    const limiter = fakeLimiter();
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: limiter });
    const h = await harness(env);
    const call = SAY();
    const r = await post(h, call.body, { ...call.headers, authorization: "Bearer not-a-known-token" });
    expect(r.status).toBe(401);
    expect(limiter.keys).toEqual([]);
  });
});

describe("a Grant within its limit", () => {
  it("is served as before for tools/call", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: fakeLimiter() });
    const h = await harness(env);
    const call = SAY();
    const r = await post(h, call.body, call.headers);
    expect(r.status).toBe(200);
    expect(r.headers.get("retry-after")).toBeNull();
  });

  it("gets the same decision from checkGrantLimit called directly (the chat's path, OVT-0003)", async () => {
    const limiter = overOne();
    const env = { GRANT_LIMIT: limiter };
    expect(await checkGrantLimit(env, "grant-chat")).toEqual({ allowed: true });
    expect(await checkGrantLimit(env, "grant-chat")).toEqual({ allowed: false, retryAfterSeconds: RETRY_AFTER_SECONDS });
    expect(await checkGrantLimit({}, "grant-chat")).toEqual({ unavailable: true });
  });
});

describe("the limit decision (pure)", () => {
  it("keys on the Grant alone and maps the binding's answer", () => {
    expect(limitKey("g-1")).toBe("grant:g-1");
    expect(grantLimitDecision({ success: true })).toEqual({ allowed: true });
    expect(grantLimitDecision({ success: false })).toEqual({ allowed: false, retryAfterSeconds: 60 });
    for (const odd of [undefined, null, {}, { success: 1 }, "ok", []]) expect(grantLimitDecision(odd)).toEqual({ unavailable: true });
  });
});

describe("the pool's real GRANT_LIMIT binding", () => {
  it("answers in the shape the decision reads: the staging marker { limit: 1 } serves once, then 429", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: (workerEnv as Record<string, unknown>)["GRANT_LIMIT"] });
    const h = await harness(env);
    const call = SAY();
    expect((await post(h, call.body, call.headers)).status).toBe(200);
    expect((await post(h, call.body, call.headers)).status).toBe(429);
  });
});
