// What a Motif may add to the pipeline (KIT-0002): its own state, bounds,
// outcomes, log fields and later work, and what none of them can do.
import { TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { describe, expect, it, vi } from "vitest";
import { type Context, type MotifDefinition, type MotifEnv, type OwnFields, type Ran, type Refused, handleCall } from "../src/index.ts";
import { garden } from "./fixtures/garden.ts";
import { REFUSED, claimsNow, keySet, received, result, sign, text } from "./testing.ts";

const SECRET = "bed-7-secret";
type Args = { readonly tool: string };
type Own = "wilted" | "not_watered";
type Bed = { readonly soil: string };
type Env = MotifEnv & { readonly SOIL?: string };
type Plot = MotifDefinition<Args, Env, Bed, Own>;
type Ctx = Context<Env, Bed>;

const OK: Ran<Own>["result"] = text("garden.beds") as never;
const { admit: _admit, ...plain } = garden;
/** The garden with a soil, two outcomes of its own, and `over`. */
const plot = (over: Partial<Plot> = {}): Plot => ({ ...plain, configure: (env) => ({ ok: true, state: { soil: env.SOIL ?? "clay" } }), outcomes: ["wilted", "not_watered"], runTool: () => ({ result: OK }), ...over });
const running = (runTool: (args: Args, ctx: Ctx) => Ran<Own> | Refused | Promise<Ran<Own> | Refused>) => plot({ runTool });

const freshEnv = (over: Partial<Env> = {}): Env => ({ POLYPHONY_ENVIRONMENT: "staging", CADENCE_ISSUER: TEST_ISSUER, CADENCE_VERIFYING_KEYS: keySet({ kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }), ...over });
const claims = () => claimsNow({ audience: "garden", scopes: ["garden:read"] });

type Line = Record<string, unknown>;
type Called = { answer: ReturnType<typeof result>; lines: Line[]; raw: string; waits: Promise<unknown>[] };

/** What the call in hand has written so far. */
let lines: string[] = [];

/** One call, its answer and every line it wrote. What it leaves for later has ended, unless `waitUntil` takes it. */
async function calling(definition: Plot, { env = freshEnv(), tool = "garden.beds", args = "{}", extra = [] as unknown[], waits = undefined as Promise<unknown>[] | undefined } = {}): Promise<Called> {
  const call = received(tool, args, ...extra);
  const signed = await sign(claims(), call);
  lines = [];
  const spies = (["log", "error"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" "))));
  try {
    const answer = result(await handleCall(definition, env, signed, call, waits === undefined ? undefined : (w) => void waits.push(w)));
    return { answer, lines: lines.map((l) => JSON.parse(l) as Line), raw: lines.join("\n"), waits: waits ?? [] };
  } finally {
    for (const s of spies) s.mockRestore();
  }
}
const thrower = (): never => {
  throw Object.assign(new TypeError(SECRET), { note: SECRET });
};

describe("what a Tool is given", () => {
  it("is the clock, the environment, the caller's three ids and the Motif's own state, and nothing of the claims beside them", async () => {
    let seen: Ctx | undefined;
    const env = freshEnv({ SOIL: "sand" });
    await calling(running((_args, ctx) => ((seen = ctx), { result: OK })), { env });
    const { subject, grant, request } = claims();
    expect(seen?.caller).toEqual({ subject, grant, request });
    expect(seen?.env).toBe(env);
    expect(seen).toMatchObject({ environment: "staging", state: { soil: "sand" }, now: expect.any(Number) });
    expect(Object.keys(seen ?? {}).sort()).toEqual(["admitted", "caller", "env", "environment", "input", "note", "now", "state"]);
  });
});

describe("what admit answers", () => {
  type Admitting = MotifDefinition<Args, Env, Bed, Own, never, { readonly plot: number }>;
  const { runTool: _runTool, ...unadmitted } = plot();
  const admitting = (admit: NonNullable<Admitting["admit"]>, runTool: Admitting["runTool"] = () => ({ result: OK })) => ({ ...unadmitted, admit, runTool }) as unknown as Plot;

  it.each<[string, ReturnType<NonNullable<Admitting["admit"]>>, unknown]>([
    ["the value it gives with its yes", { ok: true, value: { plot: 7 } }, { plot: 7 }],
    ["nothing when it gives none", { ok: true }, undefined],
  ])("reaches the Tool as %s", async (_what, yes, admitted) => {
    const seen: unknown[] = [];
    await calling(admitting(() => yes, (_args, ctx) => (seen.push(ctx.admitted), { result: OK })));
    expect(seen).toEqual([admitted]);
  });

  const NO = { ok: false, result: { kind: "err", code: "unavailable", message: "closed" }, outcome: "refused", reason: "closed" } as const;

  it.each([[true, null, null, null], [false, claims().subject, claims().grant, "any"], [undefined, claims().subject, claims().grant, "any"]])("security: refused with unnamed %s, the answer is the Motif's and the line's caller is %s", async (unnamed, subject, grant, request) => {
    const got = await calling(admitting(() => ({ ...NO, ...(unnamed === undefined ? {} : { unnamed }) })));
    expect(got.answer).toEqual(NO.result);
    expect(got.lines).toEqual([expect.objectContaining({ outcome: "refused", reason: "closed", tool: "garden.beds", subject, grant_id: grant, request_id: request === null ? null : expect.any(String) })]);
  });

  it("security: refused without a result is the fixed refusal, and no Tool runs", async () => {
    const runTool = vi.fn<Admitting["runTool"]>();
    const got = await calling(admitting(() => ({ ok: false, outcome: "wilted", reason: "frost" }) as never, runTool));
    expect(got.answer).toEqual(REFUSED);
    expect(got.lines).toEqual([expect.objectContaining({ outcome: "wilted", reason: "frost" })]);
    expect(runTool).not.toHaveBeenCalled();
  });
});

describe("an outcome the Motif doesn't list", () => {
  it.each<[string, unknown]>([["isn't there", undefined], ["is empty", []], ["isn't a list", { wilted: true }]])("is logged as invalid when its list %s, and the answer stands", async (_what, outcomes) => {
    const got = await calling({ ...running(() => ({ result: OK, outcome: "wilted" })), outcomes: outcomes as never });
    expect(got.answer).toEqual(OK);
    expect(got.lines).toEqual([expect.objectContaining({ outcome: "invalid" })]);
  });
});

describe("what a Tool came to, in the log", () => {
  it.each<[string, Ran<Own> | Refused, Line]>([
    ["its own internal", { result: { kind: "err", code: "internal", message: "soil" }, reason: "store" }, { outcome: "internal", reason: "store" }],
    ["its own unavailable", { result: { kind: "err", code: "unavailable", message: "winter" } }, { outcome: "unavailable", reason: null }],
    ["its own not_found", { result: { kind: "err", code: "not_found", message: "no" } }, { outcome: "not_found", reason: null }],
    ["an outcome of the Motif's, which wins over the result's", { result: { kind: "err", code: "internal", message: "refused" }, reason: "frost", outcome: "wilted" }, { outcome: "wilted", reason: "frost" }],
    ["a key id", { result: OK, kid: TEST_KEY.kid as never }, { outcome: "ok", kid: TEST_KEY.kid }],
    ["a fixed refusal", { refused: "config:shears" }, { outcome: "refused", reason: "config:shears" }],
  ])("is %s", async (_what, ran, line) => {
    const got = await calling(running(() => ran));
    expect(got.answer).toEqual("refused" in ran ? REFUSED : ran.result);
    expect(got.lines).toEqual([expect.objectContaining({ kid: null, ...line })]);
  });
});

describe("a reason that holds a path into signed configuration", () => {
  it.each([[true, "parse:roles[0].title:too_long"], [undefined, "invalid"]])("with paths %s is logged as %s", async (paths, reason) => {
    const got = await calling({ ...running(() => ({ refused: "parse:roles[0].title:too_long" })), ...(paths === undefined ? {} : { paths }) });
    expect(got.lines).toEqual([expect.objectContaining({ outcome: "refused", reason })]);
  });
});

describe("a Motif that asks forms", () => {
  const FORM = { kind: "input_required", request_state: "handle", requests: { bed: { message: "Which bed?", fields: { one: { type: "boolean", default: false } } } } } as const;
  const K64 = 64 * 1024;
  let seen: unknown;
  const asking = (over: Partial<Plot> = {}) => plot({ forms: true, runTool: (_a, { input }) => ((seen = input), { result: FORM as never }), ...over });

  it("gives its Tool the three texts just as they came, or null for one that didn't, and logs a form as ok", async () => {
    const got = await calling(asking(), { extra: ['{"a":1}', "state", '{"b":{}}'] });
    expect(seen).toEqual({ meta: '{"a":1}', requestState: "state", inputResponses: '{"b":{}}' });
    expect(got.answer).toEqual(FORM);
    expect(got.lines).toEqual([expect.objectContaining({ outcome: "ok", reason: null })]);
    expect(got.raw).not.toMatch(/state|Which bed|handle/);
    await calling(asking(), { extra: [undefined, null, ""] });
    expect(seen).toEqual({ meta: null, requestState: null, inputResponses: "" });
  });

  const wrong: [string, unknown][] = [["a number", 42], ["an object", {}], ["false", false], ["over 64 KiB", "x".repeat(K64 + 1)], ["over 64 KiB in UTF-8", "é".repeat(K64 / 2 + 1)]];
  const places = ["_meta", "requestState", "inputResponses"];
  it.each(wrong.flatMap(([what, v]) => places.map((place, i) => [place, what, i, v] as const)))("security: a %s that is %s is invalid_arguments, before the environment and the claims, and nothing of it is logged", async (_place, _what, i, v) => {
    const extra = [0, 1, 2].map((n) => (n === i ? v : null));
    const call = received("garden.beds", "{}", ...extra);
    const configure = vi.fn<NonNullable<Plot["configure"]>>();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const answer = result(await handleCall(asking({ configure }), freshEnv({ POLYPHONY_ENVIRONMENT: "production" }), "no claims", call));
      expect(answer).toEqual({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
      expect(log.mock.calls.map(([l]) => JSON.parse(String(l)) as Line)).toEqual([expect.objectContaining({ outcome: "invalid_arguments", reason: null, subject: null })]);
    } finally {
      log.mockRestore();
    }
    expect(configure).not.toHaveBeenCalled();
  });

  it("takes each text up to 64 KiB, whatever the Tool's own bound", async () => {
    const full = "é".repeat(K64 / 2);
    await calling(asking({ argBytes: { every: 10 } }), { extra: [full, full, full] });
    expect(seen).toEqual({ meta: full, requestState: full, inputResponses: full });
  });

  it("is the only kind that gets them: without forms a Tool sees nulls", async () => {
    const { forms: _forms, ...without } = asking();
    await calling(without, { extra: ['{"a":1}', "state", '{"b":{}}'] });
    expect(seen).toEqual({ meta: null, requestState: null, inputResponses: null });
  });
});

describe("a Motif's own log fields", () => {
  const KEYS = ["request_id", "worker", "environment", "outcome", "subject", "grant_id", "motif", "tool", "reason", "kid", "duration_ms"];
  const ZERO = { items: 0, hits: 0, appended: 0, synced: 0 };

  it("named in the definition are on every line, and any other only when set; the counts come last", async () => {
    const definition = { ...running((_a, { note }) => (note({ counts: { ...ZERO, hits: 2 }, count: 3 }), { result: OK })), fields: { counts: ZERO } };
    const [answered, refused] = [await calling(definition), await calling(definition, { args: "[]" })];
    expect(Object.keys(answered.lines[0] ?? {})).toEqual([...KEYS, "count", "counts"]);
    expect(answered.lines[0]).toMatchObject({ count: 3, counts: { ...ZERO, hits: 2 } });
    expect(Object.keys(refused.lines[0] ?? {})).toEqual([...KEYS, "counts"]);
    expect(refused.lines[0]).toMatchObject({ counts: ZERO });
  });

  it("has the Profile version before the reason", async () => {
    const got = await calling({ ...plot(), fields: { profile_version: null } } as never);
    expect(Object.keys(got.lines[0] ?? {})).toEqual([...KEYS.slice(0, 8), "profile_version", ...KEYS.slice(8)]);
  });

  it("stay set when the Tool then throws", async () => {
    const got = await calling(running((_a, { note }) => (note({ count: 1 }), note({ count: 2 }), thrower())));
    expect(got.answer).toEqual(REFUSED);
    expect(got.lines).toEqual([expect.objectContaining({ outcome: "error", error: "TypeError", count: 2 })]);
  });

  it("security: are the only ones it can set", async () => {
    const forged = { reason: "fine", tool: "garden.plant", claims: null, kid: "k", outcome: "ok", text: SECRET, count: 1 } as OwnFields;
    const got = await calling(running((_a, { note }) => (note(forged), { refused: "frost" })));
    expect(got.lines).toEqual([expect.objectContaining({ outcome: "refused", reason: "frost", tool: "garden.beds", kid: null, grant_id: claims().grant, count: 1 })]);
    expect(got.lines[0]).not.toHaveProperty("dropped");
    expect(got.raw).not.toContain(SECRET);
  });
});

describe("work a Tool leaves for later", () => {
  const leaving = (work: () => Promise<unknown>) => running(() => ({ result: OK, later: { work, failed: "not_watered" } }));

  it("starts once the call's line is written, and the answer doesn't wait for it", async () => {
    let finish = () => {};
    let linesBefore = -1;
    const work = () => ((linesBefore = lines.length), new Promise<void>((resolve) => (finish = resolve)));
    const got = await calling(leaving(work), { waits: [] });
    expect(got.answer).toEqual(OK);
    expect(linesBefore).toBe(1);
    expect(got.waits).toHaveLength(1);
    finish();
    await Promise.all(got.waits);
  });

  it("is waited for when nothing else would keep it alive", async () => {
    let done = false;
    await calling(leaving(async () => {
      await new Promise((r) => setTimeout(r, 5));
      done = true;
    }));
    expect(done).toBe(true);
  });

  it.each<[string, () => Promise<unknown>]>([["at once", thrower], ["later", async () => thrower()]])("security: when it fails %s, the answer stands and one more line says so, with the Motif's word and no message", async (_when, work) => {
    const got = await calling(leaving(work));
    expect(got.answer).toEqual(OK);
    expect(got.lines).toHaveLength(2);
    expect(got.lines[0]).toMatchObject({ outcome: "ok" });
    const { request_id, subject, grant_id } = got.lines[0] ?? {};
    expect(got.lines[1]).toEqual({ request_id, worker: "motif-garden", environment: "staging", outcome: "not_watered", subject, grant_id, motif: "garden", tool: "garden.beds" });
    expect(got.raw).not.toContain(SECRET);
  });
});

describe("a Motif's own configuration", () => {
  it("security: is built from the environment alone, once, with nothing of the call", async () => {
    const configure = vi.fn<NonNullable<Plot["configure"]>>(() => ({ ok: true, state: { soil: "loam" } }));
    const env = freshEnv();
    const definition = plot({ configure });
    await calling(definition, { env });
    await calling(definition, { env });
    expect(configure.mock.calls).toEqual([[env, "staging"]]);
    // The environment and the shared configuration come first.
    await calling(definition, { env: freshEnv({ POLYPHONY_ENVIRONMENT: "production" }) });
    await calling(definition, { env: freshEnv({ CADENCE_ISSUER: "" }) });
    expect(configure).toHaveBeenCalledTimes(1);
  });

  it.each([[true, ["config:soil:dry", null, null], 2], [false, ["config:soil:dry", "config:soil:dry", "config:soil:dry"], 1]])("with a problem whose mayPass is %s, refuses by the problem's name, then answers %j", async (mayPass, reasons, builds) => {
    let n = 0;
    const definition = plot({ configure: async () => (n++ === 0 ? { ok: false, problem: "soil:dry", mayPass } : { ok: true, state: { soil: "loam" } }) });
    const env = freshEnv();
    const got = [];
    for (let i = 0; i < 3; i++) got.push(await calling(definition, { env }));
    expect(got.map((g) => g.lines[0]?.["reason"])).toEqual(reasons);
    expect(got.map((g) => g.answer)).toEqual(reasons.map((r) => (r === null ? OK : REFUSED)));
    expect(n).toBe(builds);
  });

  it("is each definition's own on one env", async () => {
    const soils: string[] = [];
    const env = freshEnv();
    for (const soil of ["sand", "peat", "sand"]) await calling(plot({ configure: () => ({ ok: true, state: { soil } }), runTool: (_a, { state }) => (soils.push(state.soil), { result: OK }) }), { env });
    expect(soils).toEqual(["sand", "peat", "sand"]);
  });
});

describe("a Motif's own bounds", () => {
  it("hold for each Tool, before the claims, and a large one for one Tool widens no other's", async () => {
    const definition = plot({ argBytes: { every: 10, tools: { "garden.plant": 70_000 } } });
    const invalid = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
    const outcome = async (tool: string, args: string) => (await handleCall(definition, freshEnv(), "no claims", received(tool, args)).then(result)) as unknown;
    vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      for (const tool of ["garden.beds", "constructor", "__proto__"]) {
        expect(await outcome(tool, "x".repeat(10)), tool).toEqual(REFUSED);
        expect(await outcome(tool, "x".repeat(11)), tool).toEqual(invalid);
      }
      expect(await outcome("garden.plant", "x".repeat(70_000))).toEqual(REFUSED);
      expect(await outcome("garden.plant", "x".repeat(70_001))).toEqual(invalid);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("security: given a Motif that is broken in a way its types refuse", () => {
  const touchy = () => {
    throw Object.defineProperty(new Error(SECRET), "constructor", { get: thrower });
  };
  it.each<[string, Partial<Plot>, Line]>([
    ["a manifest that is nothing", { manifest: () => undefined as never }, { tool: "unknown" }],
    ["a manifest with no Tools", { manifest: () => ({ motif: "garden", contract: "0" }) as never }, { outcome: "refused", tool: "unknown" }],
    ["a manifest with a Tool that is null", { manifest: (c) => ({ ...garden.manifest(c), tools: [null, ...garden.manifest(c).tools] }) as never }, { outcome: "refused", tool: "garden.beds" }],
    ["an error that throws when its class is read", { runTool: touchy }, { outcome: "error", error: "other", reason: "exception" }],
    ["a log field that throws when it is read", { runTool: (_a, { note }) => (note({ counts: Object.defineProperty({}, "items", { get: thrower }) as never }), { refused: "frost" }) }, { outcome: "error", error: "other", reason: "frost" }],
  ])("(%s) then the caller still gets the fixed refusal, and the log one line with nothing of the Motif's", async (_what, over, line) => {
    const got = await calling(plot(over));
    expect(got.answer).toEqual(REFUSED);
    expect(got.lines).toEqual([expect.objectContaining({ worker: "motif-garden", motif: "garden", ...line })]);
    expect(got.raw).not.toContain(SECRET);
  });
});
