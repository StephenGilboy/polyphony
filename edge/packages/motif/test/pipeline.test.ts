// The one order every Motif's calls are checked in (KIT-0002), and what a
// Motif that throws or can't be configured gives away: nothing.
import { OTHER_TEST_KEY, TEST_ISSUER, TEST_KEY, type TestClaims } from "@polyphony/testkit/claims";
import { describe, expect, it, vi } from "vitest";
import { type MotifDefinition, type MotifEnv, handleCall } from "../src/index.ts";
import { CLOSED, WEEDS, garden, ran, ranIn } from "./fixtures/garden.ts";
import { REFUSED, type Result, claimsNow, keySet, nowSeconds, received, result, sign, text } from "./testing.ts";

const KEYS = keySet({ kid: TEST_KEY.kid, x: TEST_KEY.jwk.x });
const envWith = (over: Record<string, unknown> = {}): MotifEnv => ({ POLYPHONY_ENVIRONMENT: "staging", CADENCE_ISSUER: TEST_ISSUER, CADENCE_VERIFYING_KEYS: KEYS, ...over });
const claims = (over: Partial<TestClaims> = {}) => claimsNow({ audience: "garden", scopes: ["garden:read"], ...over });
const INVALID: Result = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
const NOT_FOUND: Result = { kind: "err", code: "not_found", message: "not found" };

type Line = Record<string, unknown>;

/** Every line `run` wrote, to either stream. */
async function linesOf(run: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  const spies = (["log", "error"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" "))));
  try {
    await run();
  } finally {
    for (const s of spies) s.mockRestore();
  }
  return lines;
}

/** One call's answer, its one line, and which of the Motif's functions ran. */
async function calling<A>(definition: MotifDefinition<A>, env: MotifEnv, signed: unknown, tool: unknown, args: unknown): Promise<{ answer: Result; line: Line; raw: string; ran: string[] }> {
  let answer = "";
  let did: string[] = [];
  const lines = await linesOf(async () => {
    did = await ranIn(async () => void (answer = await handleCall(definition, env, signed, received(tool, args))));
  });
  expect(lines).toHaveLength(1);
  const raw = lines[0] ?? "";
  return { answer: result(answer), line: JSON.parse(raw) as Line, raw, ran: did };
}

describe("acceptance: one order for every call", () => {
  const BAD_ARGS = '{"extra":1}';
  const over = `"${"x".repeat(64 * 1024)}"`;

  // Each call is wrong at its own step and at every later one.
  it.each<[string, { env?: Record<string, unknown>; claims?: Partial<TestClaims> | null; tool: string; args: string }, Result, Line, string[]]>([
    ["the shape", { env: { POLYPHONY_ENVIRONMENT: "production", CADENCE_VERIFYING_KEYS: undefined }, claims: null, tool: "garden.nothing", args: over }, INVALID, { outcome: "invalid_arguments", reason: null, subject: null }, []],
    ["the environment", { env: { POLYPHONY_ENVIRONMENT: "production", CADENCE_VERIFYING_KEYS: undefined }, claims: null, tool: "garden.nothing", args: BAD_ARGS }, REFUSED, { outcome: "refused", reason: "environment", subject: null }, []],
    ["the configuration", { env: { CADENCE_VERIFYING_KEYS: undefined }, claims: null, tool: "garden.nothing", args: BAD_ARGS }, REFUSED, { outcome: "refused", reason: "config:missing-keys", subject: null }, []],
    ["the claims", { claims: null, tool: "garden.nothing", args: BAD_ARGS }, REFUSED, { outcome: "refused", tool: "unknown", subject: null }, []],
    ["the Tool", { claims: { scopes: ["garden:other"], grant: WEEDS }, tool: "garden.nothing", args: BAD_ARGS }, NOT_FOUND, { outcome: "not_found", reason: "UnknownTool", tool: "unknown" }, []],
    // Counterpoint names no Scope that isn't Public (D-196): Echo's log test has a Public one, refused as ScopeNotGranted.
    ["the Scope", { claims: { grant: WEEDS }, tool: "garden.plant", args: BAD_ARGS }, NOT_FOUND, { outcome: "not_found", reason: "UnknownTool", tool: "garden.plant" }, []],
    ["the Motif's own refusal", { claims: { grant: WEEDS }, tool: "garden.beds", args: BAD_ARGS }, CLOSED, { outcome: "refused", reason: "weeds", tool: "garden.beds", grant_id: WEEDS }, ["admit"]],
    ["the arguments", { tool: "garden.beds", args: BAD_ARGS }, INVALID, { outcome: "invalid_arguments", reason: null, tool: "garden.beds" }, ["admit", "parseArgs"]],
    ["nothing", { tool: "garden.beds", args: "{}" }, text("garden.beds"), { outcome: "ok", reason: null, tool: "garden.beds" }, ["admit", "parseArgs", "runTool"]],
  ])("given a call wrong at %s and everything after it, then that is the answer and nothing later ran", async (_step, c, answer, line, did) => {
    const signed = c.claims === null ? "" : await sign(claims(c.claims), received(c.tool, c.args));
    const got = await calling(garden, envWith(c.env), signed, c.tool, c.args);
    expect(got.answer).toEqual(answer);
    expect(got.line).toMatchObject({ worker: "motif-garden", motif: "garden", ...line });
    expect(got.ran).toEqual(did);
  });
});

describe("security: given a call with bad claims", () => {
  const call = received("garden.beds", "{}");
  const now = nowSeconds();
  it.each<[string, () => Promise<string> | string]>([
    ["none", () => ""],
    ["unsigned", () => JSON.stringify(claims())],
    ["tampered", async () => `${await sign(claims(), call)}x`],
    ["expired", () => sign(claims({ issued_at: now - 60, expires_at: now - 30 }), call)],
    ["for another Motif", () => sign(claimsNow({ audience: "tonic", scopes: ["tonic:read"] }), received("tonic.profile", "{}"))],
    ["from another issuer", () => sign(claims({ issuer: "https://cadence.example.invalid/mcp" }), call)],
    ["with an unknown key", () => sign(claims(), call, OTHER_TEST_KEY)],
    ["with another key under a known id", () => sign(claims(), call, OTHER_TEST_KEY, TEST_KEY.kid)],
  ])("(%s) none of the Motif's functions for a call runs, and the refusal is the one every bad call gets", async (_name, make) => {
    const got = await calling(garden, envWith(), await make(), "garden.beds", "{}");
    expect(got.answer).toEqual(REFUSED);
    expect(got.ran).toEqual([]);
    expect(got.line).toMatchObject({ outcome: "refused", subject: null, grant_id: null });
  });

  it("(for another call) the same, and the line names whose claims they were", async () => {
    const whose = claims();
    const got = await calling(garden, envWith(), await sign(whose, received("garden.beds", "{ }")), "garden.beds", "{}");
    expect(got.answer).toEqual(REFUSED);
    expect(got.ran).toEqual([]);
    expect(got.line).toMatchObject({ outcome: "refused", reason: "WrongCall", subject: whose.subject });
  });
});

describe("security: given a Motif whose code throws", () => {
  const SECRET = "bed-7-secret";
  const thrower = () => {
    throw Object.assign(new TypeError(SECRET), { note: SECRET });
  };
  const loop: Record<string, unknown> = {};
  loop["self"] = loop;
  it.each<[string, Partial<MotifDefinition<{ readonly tool: string }>>]>([
    ["its manifest", { manifest: thrower }],
    ["its configuration", { configure: thrower }],
    ["its own refusal, at once", { admit: thrower }],
    ["its own refusal, later", { admit: async () => thrower() }],
    ["its own refusal, by answering nothing", { admit: () => undefined as never }],
    ["its argument check", { parseArgs: thrower }],
    ["its Tool, at once", { runTool: thrower }],
    ["its Tool, later", { runTool: async () => thrower() }],
    ["its Tool, by answering nothing", { runTool: () => undefined as never }],
    ["its Tool, with an answer that isn't JSON", { runTool: () => ({ result: { kind: "ok", content: [loop] } as never }) }],
  ])("(%s) then the caller gets the fixed refusal and the log only the error's class", async (_name, over) => {
    const signed = await sign(claims(), received("garden.beds", "{}"));
    const got = await calling({ ...garden, ...over }, envWith(), signed, "garden.beds", "{}");
    expect(got.answer).toEqual(REFUSED);
    // A configuration that throws is a refusal with its own reason, tried again on the next call.
    expect(got.line).toMatchObject("configure" in over ? { outcome: "refused", reason: "config:exception" } : { outcome: "error", reason: "exception", error: "TypeError", motif: "garden" });
    expect(got.raw).not.toContain(SECRET);
  });
});

describe("security: given a Motif that doesn't say which environments it serves", () => {
  it("then it doesn't compile, and if it is run anyway every call is refused", async () => {
    const { environments: _left_out, ...rest } = garden;
    // @ts-expect-error environments is required
    const silent: MotifDefinition<{ readonly tool: string }> = rest;
    // @ts-expect-error at least one
    const none: MotifDefinition<{ readonly tool: string }> = { ...garden, environments: [] };
    const signed = await sign(claims(), received("garden.beds", "{}"));
    for (const definition of [silent, none]) {
      for (const environment of ["local", "staging", "production", undefined]) {
        const got = await calling(definition, envWith({ POLYPHONY_ENVIRONMENT: environment }), signed, "garden.beds", "{}");
        expect(got.answer).toEqual(REFUSED);
        expect(got.line).toMatchObject({ reason: "environment" });
      }
    }
  });

  it("serves production only when it says so", async () => {
    const signed = await sign(claims(), received("garden.beds", "{}"));
    const env = envWith({ POLYPHONY_ENVIRONMENT: "production" });
    expect((await calling(garden, env, signed, "garden.beds", "{}")).answer).toEqual(REFUSED);
    expect((await calling({ ...garden, environments: ["production"] }, env, signed, "garden.beds", "{}")).answer).toEqual(text("garden.beds"));
  });
});

describe("the configuration", () => {
  /** An env that counts how often its keys are read; `read` gives each reading's value. */
  function counted(read: (n: number) => unknown): { env: MotifEnv; reads: () => number } {
    let n = 0;
    const env = Object.defineProperty(envWith(), "CADENCE_VERIFYING_KEYS", { get: () => read(++n) });
    return { env, reads: () => n };
  }
  const beds = async (env: MotifEnv, definition = garden) => {
    const got = await calling(definition, env, await sign(claims(), received("garden.beds", "{}")), "garden.beds", "{}");
    return got.line["reason"] ?? got.line["outcome"];
  };

  it("is built once for many calls, at the same time too", async () => {
    const { env, reads } = counted(() => KEYS);
    const signed = await sign(claims(), received("garden.beds", "{}"));
    await linesOf(() => Promise.all([1, 2, 3].map(() => handleCall(garden, env, signed, received("garden.beds", "{}")))));
    expect(await beds(env)).toBe("ok");
    expect(reads()).toBe(1);
  });

  it("keeps a lasting problem", async () => {
    const { env, reads } = counted((n) => (n === 1 ? undefined : KEYS));
    expect([await beds(env), await beds(env)]).toEqual(["config:missing-keys", "config:missing-keys"]);
    expect(reads()).toBe(1);
  });

  it.each<[string, string, string | undefined, RegExp]>([
    ["a missing issuer", "CADENCE_ISSUER", undefined, /^config:missing-issuer$/],
    ["keys that Counterpoint refuses", "CADENCE_VERIFYING_KEYS", keySet({ kid: "weak", x: "A".repeat(43) }), /^config:(?!Internal)[A-Z]\w+$/],
  ])("keeps %s: it is read once, and each call is refused by its name", async (_what, name, value, reason) => {
    let reads = 0;
    const env = Object.defineProperty(envWith(), name, { get: () => (reads++ === 0 ? value : envWith()[name as keyof MotifEnv]) });
    for (let i = 0; i < 3; i++) expect(String(await beds(env))).toMatch(reason);
    expect(reads).toBe(1);
  });

  it("builds again on the next call after one that may pass, and logs the refused call", async () => {
    const { env, reads } = counted((n) => {
      if (n === 1) throw new Error("not yet");
      return KEYS;
    });
    expect([await beds(env), await beds(env), await beds(env)]).toEqual(["config:exception", "ok", "ok"]);
    expect(reads()).toBe(2);
  });

  it("is each definition's own, even with one id on one env", async () => {
    const env = envWith();
    const other: typeof garden = { ...garden, manifest: (contract) => ({ ...garden.manifest(contract), tools: garden.manifest(contract).tools.slice(1) }) };
    expect(await beds(env)).toBe("ok");
    expect(await beds(env, other)).toBe("UnknownTool");
    expect(await beds(env)).toBe("ok");
  });

  it("names a refused manifest", async () => {
    const twice: typeof garden = { ...garden, manifest: (contract) => ({ ...garden.manifest(contract), motif: "tonic" }) };
    expect(String(await beds(envWith(), twice))).toMatch(/^manifest:/);
    expect(ran).toEqual([]);
  });
});
