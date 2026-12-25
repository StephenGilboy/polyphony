// OVT-0005 PR 4: the turn's run. Acceptance: Lockdown answers closed; the
// empty state calls no model; the answer streams as SSE (Tool events, text,
// done or error); the cap is reserved before every model call and settled
// after; one log line per turn and per Tool call. Security: invented Tools
// never reach PublicChat (B5); Tool results are cut before the model sees
// them; a missing usage keeps the reservation whole; usage past it counts
// in full and is a problem; a visitor who leaves starts no further call and
// their tokens still count. PublicChat and Workers AI are fakes (test/fixtures).
import { describe, expect, it } from "vitest";
import { connectHint, refusal } from "../../src/domain/chat/answers.ts";
import { capDay } from "../../src/domain/chat/cap.ts";
import { CUT } from "../../src/domain/chat/loop.ts";
import { DEFAULT_MODEL } from "../../src/domain/chat/models.ts";
import { unlookedText } from "../../src/domain/chat/public.ts";
import { SAMPLE_CAPS, SAMPLE_LIMITS, chatVar } from "../fixtures/chat.ts";
import { type Step, answeringAi, scriptedAi } from "../fixtures/fake-ai.ts";
import { fakePublicChat } from "../fixtures/fake-public-chat.ts";
import { captured, envWith as baseEnv } from "../helpers.ts";
import { NOW, deps, fakeVerify, post, startWith, uniqueToken } from "./helpers.ts";

type Guard = { usedOn(model: string, day: string): Promise<{ requests: number; tokens: number }> };
const guardOf = (env: Record<string, unknown>) => (env["CHAT_GUARD"] as { getByName(n: string): Guard }).getByName("chat");
let days = 0;
const freshDay = () => NOW + 86_400 * (500 + days++);
const envWith = (over: Record<string, unknown> = {}) => baseEnv({ PUBLIC_CHAT: fakePublicChat(), AI: answeringAi(), ...over });
const settled = () => new Promise((r) => setTimeout(r, 20));

async function turn(env: Record<string, unknown>, now = freshDay(), body: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Response> {
  const s = await startWith(uniqueToken(), deps(fakeVerify(true).verify, now), { env });
  const cookie = /^(__Host-overture-chat=[^;]+);/.exec(s.headers.get("set-cookie") ?? "")?.[1] ?? "";
  const init = { env, body: JSON.stringify({ model: DEFAULT_MODEL, message: "What does the Owner work on?", history: [], ...body }), headers: { cookie } };
  return post("/chat/turn", deps(fakeVerify(true).verify, now), signal === undefined ? init : { ...init, signal });
}

/** The events of a finished stream, as [kind, data]. */
async function events(r: Response): Promise<[string, unknown][]> {
  expect(r.status).toBe(200);
  const text = await r.text();
  return text
    .split("\n\n")
    .filter((b) => b !== "")
    .map((b) => {
      const [e, d] = b.split("\n");
      return [e?.slice("event: ".length) ?? "", JSON.parse(d?.slice("data: ".length) ?? "null")];
    });
}

const call = (name: string, args: unknown = {}): Step => ({ toolCalls: [{ name, arguments: args }] });
/** What the visitor reads when the model looked nothing up, for the local sample's Owner. */
const UNLOOKED = unlookedText("Example Owner", connectHint(false));
const logged = (lines: string[]) => lines.map((l) => JSON.parse(l) as Record<string, unknown>);

describe("given Lockdown (acceptance: the chat is closed)", () => {
  it.each([false, "throw"] as const)("then PublicChat answering %s closes the turn before any limit, count or model call", async (open) => {
    const ai = answeringAi();
    const limit = { keys: 0, limit: async () => (limit.keys++, { success: true }) };
    const env = envWith({ PUBLIC_CHAT: fakePublicChat({ open }), AI: ai, CHAT_SESSION_LIMIT: limit });
    const now = freshDay();
    const r = await turn(env, now);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual(refusal("closed").body);
    expect([limit.keys, ai.calls.length]).toEqual([0, 0]);
    expect(await guardOf(env).usedOn("glm-flash", capDay(now))).toEqual({ requests: 0, tokens: 0 });
  });
});

describe("given nothing published (the empty state)", () => {
  it("then with no Tools listed the turn answers the fixed text and done, with no model call and nothing counted", async () => {
    const ai = answeringAi();
    const env = envWith({ PUBLIC_CHAT: fakePublicChat({ tools: [] }), AI: ai });
    const now = freshDay();
    const ev = await events(await turn(env, now));
    expect(ev).toEqual([["text", { text: "Nothing is published here yet. Check back soon, or connect your own agent (the home page shows how)." }], ["done", {}]]);
    expect(ai.calls).toHaveLength(0);
    expect(await guardOf(env).usedOn("glm-flash", capDay(now))).toEqual({ requests: 0, tokens: 0 });
  });

  it("then when the Tool says nothing is published the model answers from that and the turn ends done (FU-747)", async () => {
    const env = envWith({ PUBLIC_CHAT: fakePublicChat({ answer: () => "Nothing is published yet." }), AI: scriptedAi([call("tonic_profile"), { text: "Nothing is published yet." }]) });
    expect((await events(await turn(env))).at(-1)).toEqual(["done", {}]);
  });

  it.each([
    ["PublicChat refuses the list", { PUBLIC_CHAT: fakePublicChat({ tools: "refused" }) }],
    ["a listed Tool is malformed", { PUBLIC_CHAT: fakePublicChat({ tools: [{ name: "x" }] }) }],
    ["PublicChat isn't bound", { PUBLIC_CHAT: undefined }],
    ["Workers AI isn't bound", { AI: undefined }],
  ])("then when %s the turn is unavailable and counts nothing", async (_l, over) => {
    const env = envWith(over);
    const now = freshDay();
    const r = await turn(env, now);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual(refusal("unavailable").body);
    expect(await guardOf(env).usedOn("glm-flash", capDay(now))).toEqual({ requests: 0, tokens: 0 });
  });
});

describe("given a turn that calls Tools (acceptance: the turn streams as it goes)", () => {
  it("then each Tool is named as it is called, the answer streams, and every model call is reserved and settled", async () => {
    const ai = scriptedAi([{ ...call("tonic_work", { year: 2024 }), usage: 300 }, { text: "They built Polyphony.", usage: 400 }]);
    const pc = fakePublicChat();
    const env = envWith({ PUBLIC_CHAT: pc, AI: ai });
    const now = freshDay();
    const { result, lines } = await captured(async () => {
      const ev = await events(await turn(env, now));
      await settled();
      return ev;
    });
    expect(result).toEqual([["tool", { tool: "tonic_work" }], ["text", { text: "They built Polyphony." }], ["done", {}]]);
    expect(pc.calls).toHaveLength(1);
    expect(pc.calls[0]).toMatchObject({ tool: "tonic_work", argsJson: '{"year":2024}' });
    expect(pc.calls[0]?.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await guardOf(env).usedOn("glm-flash", capDay(now))).toEqual({ requests: 2, tokens: 700 });
    // Every call sends the model's options and the output limit; the Tools' answers go back under the tool role.
    for (const c of ai.calls) expect(c.input).toMatchObject({ max_completion_tokens: SAMPLE_LIMITS.output_tokens, chat_template_kwargs: { enable_thinking: false } });
    expect(ai.calls[0]?.input["tools"]).toHaveLength(2);
    expect(((ai.calls[1]?.input["messages"] ?? []) as unknown[]).at(-1)).toMatchObject({ role: "tool", content: "tonic_work result" });
    const all = logged(lines);
    // D-84: one line per model call with the model and the tokens counted for it, adding up to what the cap counted.
    expect(all.filter((l) => l["outcome"] === "chat_model")).toEqual([expect.objectContaining({ reason: "glm-flash", count: 300 }), expect.objectContaining({ reason: "glm-flash", count: 400 })]);
    expect(all.filter((l) => l["outcome"] === "chat_tool")).toEqual([expect.objectContaining({ tool: "tonic_work" })]);
    expect(all.at(-1)).toMatchObject({ outcome: "chat_turn", reason: "glm-flash", status: 200, count: 1 });
    expect(typeof all.at(-1)?.["duration_ms"]).toBe("number");
  });

  it("security: then a Tool the model invents never reaches PublicChat, isn't named to the page, and is logged as unknown (B5)", async () => {
    const pc = fakePublicChat();
    const env = envWith({ PUBLIC_CHAT: pc, AI: scriptedAi([call("admin_delete_everything"), { text: "Done." }, { text: "Done." }]) });
    const { result, lines } = await captured(async () => {
      const ev = await events(await turn(env));
      await settled();
      return ev;
    });
    // Nothing was looked up, so the model's "Done." isn't shown either (FU-828).
    expect(result).toEqual([["text", { text: UNLOOKED }], ["done", {}]]);
    expect(pc.calls).toHaveLength(0);
    expect(lines.join("\n")).not.toContain("admin_delete_everything");
    expect(logged(lines).filter((l) => l["outcome"] === "chat_tool")).toEqual([expect.objectContaining({ tool: "unknown" })]);
  });

  it("security: then a Tool result over its limit is cut before the model sees it", async () => {
    const ai = scriptedAi([call("tonic_profile"), { text: "ok" }]);
    const env = envWith({ PUBLIC_CHAT: fakePublicChat({ answer: () => "y".repeat(SAMPLE_LIMITS.tool_result_chars + 500) }), AI: ai });
    await events(await turn(env));
    const seen = ((ai.calls[1]?.input["messages"] ?? []) as { content: string }[]).at(-1)?.content ?? "";
    expect(seen).toBe("y".repeat(SAMPLE_LIMITS.tool_result_chars) + CUT);
  });

  it("then past the per-turn Tool limit the model is asked once more offering no Tools", async () => {
    const ai = scriptedAi([call("tonic_profile"), call("tonic_profile"), call("tonic_profile"), call("tonic_profile"), { text: "Here's what I found." }]);
    const pc = fakePublicChat();
    const ev = await events(await turn(envWith({ PUBLIC_CHAT: pc, AI: ai })));
    expect(pc.calls).toHaveLength(SAMPLE_LIMITS.tool_calls);
    expect(ai.calls).toHaveLength(SAMPLE_LIMITS.tool_calls + 2);
    expect(ai.calls.at(-1)?.input["tools"]).toBeUndefined();
    expect(ev.at(-1)).toEqual(["done", {}]);
  });

  it("then a model error ends the stream with the generic error, its reservation kept whole", async () => {
    const env = envWith({ AI: scriptedAi([{ error: "upstream" }]) });
    const now = freshDay();
    expect(await events(await turn(env, now))).toEqual([["error", refusal("failed").body]]);
    const used = await guardOf(env).usedOn("glm-flash", capDay(now));
    expect(used.requests).toBe(1);
    expect(used.tokens).toBeGreaterThan(SAMPLE_LIMITS.output_tokens);
  });
});

describe("given a model that answers without looking anything up (FU-828, FU-832)", () => {
  it("then nothing it said reaches the visitor; it is asked again with a Tool call required, and that call is reserved and settled like any other", async () => {
    const ai = scriptedAi([{ text: "I can see their profile.", usage: 10 }, { ...call("tonic_profile"), usage: 20 }, { text: "They built Polyphony.", usage: 30 }]);
    const env = envWith({ AI: ai });
    const now = freshDay();
    expect(await events(await turn(env, now))).toEqual([["tool", { tool: "tonic_profile" }], ["text", { text: "They built Polyphony." }], ["done", {}]]);
    expect(ai.calls.map((c) => c.input["tool_choice"])).toEqual([undefined, "required", undefined]);
    expect(await guardOf(env).usedOn("glm-flash", capDay(now))).toEqual({ requests: 3, tokens: 60 });
  });

  it("then a model that won't look anything up is asked twice at most, and the visitor gets the fixed text, never the guess", async () => {
    const ai = answeringAi("They work at a zoo.");
    expect(await events(await turn(envWith({ AI: ai })))).toEqual([["text", { text: UNLOOKED }], ["done", {}]]);
    expect(ai.calls).toHaveLength(2);
  });

  it("then a Tool that throws, or that PublicChat refuses, is not a lookup", async () => {
    const down = fakePublicChat({ answer: () => Promise.reject(new Error("down")) });
    const ai = scriptedAi([call("tonic_profile"), { text: "They work at a zoo." }, { text: "A zoo." }]);
    expect((await events(await turn(envWith({ PUBLIC_CHAT: down, AI: ai })))).filter(([k]) => k === "text")).toEqual([["text", { text: UNLOOKED }]]);
  });

  // The words Cadence's callTool answers a refusal or a failure with (its public_chat.test.ts pins them).
  it.each(["Unavailable.", "Unknown tool.", "The tool failed.", "Invalid arguments.", "This tool is temporarily unavailable."])("then Cadence answering %j is not a lookup, and the guess is never shown", async (said) => {
    const refusing = { ...fakePublicChat(), callTool: async () => JSON.stringify({ content: [{ type: "text", text: said }], isError: true }) };
    const ai = scriptedAi([call("tonic_profile"), { text: "They work at a zoo." }, { text: "They work at a zoo." }]);
    expect((await events(await turn(envWith({ PUBLIC_CHAT: refusing, AI: ai })))).filter(([k]) => k === "text")).toEqual([["text", { text: UNLOOKED }]]);
  });

  it("security: then it is asked again once a turn at most, however it mixes guesses with Tools that fail", async () => {
    const down = fakePublicChat({ answer: () => Promise.reject(new Error("down")) });
    const guess = { text: "They work at a zoo." };
    const ai = scriptedAi([guess, call("tonic_profile"), guess, call("tonic_profile"), guess, call("tonic_profile"), guess]);
    expect((await events(await turn(envWith({ PUBLIC_CHAT: down, AI: ai })))).filter(([k]) => k === "text")).toEqual([["text", { text: UNLOOKED }]]);
    expect(ai.calls.map((c) => c.input["tool_choice"])).toEqual([undefined, "required", undefined]);
  });

  it("security: then the longest turn is one call longer than the Tool limit allowed before", async () => {
    const ai = scriptedAi([{ text: "A guess." }, ...Array.from({ length: SAMPLE_LIMITS.tool_calls + 1 }, () => call("tonic_profile")), { text: "Here's what I found." }, { text: "Never asked for." }]);
    expect((await events(await turn(envWith({ AI: ai })))).filter(([k]) => k === "text").map(([, d]) => (d as { text: string }).text).join("")).toBe("Here's what I found.");
    expect(ai.calls).toHaveLength(SAMPLE_LIMITS.tool_calls + 3);
  });
});

describe("security: given the cap inside the loop (security 22)", () => {
  it("then a model answer with no usage keeps the full reservation, and the turn's model line counts it", async () => {
    const env = envWith({ AI: answeringAi("ok", null) });
    const now = freshDay();
    const { lines } = await captured(async () => {
      await events(await turn(env, now));
      await settled();
    });
    const counted = await guardOf(env).usedOn("glm-flash", capDay(now));
    const lineCounts = logged(lines).filter((l) => l["outcome"] === "chat_model").map((l) => Number(l["count"]));
    expect(lineCounts).toHaveLength(counted.requests);
    for (const c of lineCounts) expect(c).toBeGreaterThan(SAMPLE_LIMITS.output_tokens + 1024);
    expect(lineCounts.reduce((a, b) => a + b, 0)).toBe(counted.tokens);
  });

  it.each([
    ["0 in every figure", { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }],
    ["0 in one figure", { prompt_tokens: 0, completion_tokens: 45, total_tokens: 45 }],
    ["only a total", { total_tokens: 45 }],
    ["a total below its prompt", { prompt_tokens: 40, completion_tokens: 5, total_tokens: 3 }],
  ])("then %s is counted, and logged, as if there were no usage", async (_shape, report) => {
    const count = async (usage: Record<string, number> | null) => {
      const now = freshDay();
      const AI = { run: async () => ({ choices: [{ message: { role: "assistant", content: "ok" } }], ...(usage === null ? {} : { usage }) }) };
      const env = envWith({ AI });
      const { lines } = await captured(async () => {
        await events(await turn(env, now));
        await settled();
      });
      return { counted: await guardOf(env).usedOn("glm-flash", capDay(now)), logged: logged(lines).filter((l) => l["outcome"] === "chat_model").map((l) => l["count"]) };
    };
    const none = await count(null);
    expect(none.counted.tokens).toBeGreaterThan(0);
    expect(await count(report)).toEqual(none);
  });

  it("then usage past the reservation is counted in full and logged as a problem", async () => {
    const env = envWith({ AI: scriptedAi([{ ...call("tonic_profile"), usage: 100 }, { text: "ok", usage: 9_000_000 }]) });
    const now = freshDay();
    const { errors } = await captured(async () => {
      await events(await turn(env, now));
      await settled();
    });
    expect((await guardOf(env).usedOn("glm-flash", capDay(now))).tokens).toBe(9_000_100);
    expect(errors.join("\n")).toContain('"reason":"over"');
  });

  it("then a cap reached between model calls ends the stream with the cap answer, and no further call is made", async () => {
    const caps = { ...SAMPLE_CAPS, "glm-flash": { requests: 1, tokens: 50_000_000 } };
    const ai = scriptedAi([call("tonic_profile"), { text: "never" }]);
    const ev = await events(await turn(envWith({ AI: ai, CHAT: chatVar(undefined, { caps }) })));
    expect(ev).toEqual([["tool", { tool: "tonic_profile" }], ["error", refusal("cap").body]]);
    expect(ai.calls).toHaveLength(1);
  });

  it("then a malformed reservation is unavailable with a problem line, not the cap answer", async () => {
    const guard = { getByName: () => ({ redeem: async () => ({ ok: true }), reserve: async () => ({ ok: false, full: false }), settle: async () => ({ ok: true }) }) };
    const { result, errors } = await captured(() => turn(envWith({ CHAT_GUARD: guard })));
    expect(await result.json()).toEqual(refusal("unavailable").body);
    expect(errors.join("\n")).toContain("guard_input");
  });
});

describe("security: given a visitor who leaves mid-answer (security: disconnect)", () => {
  it("then once the stream is cancelled during a model call, its reservation is kept at once and no further call starts", async () => {
    let release: () => void = () => undefined;
    const waiting = new Promise<void>((r) => (release = r));
    const inner = scriptedAi([{ ...call("tonic_profile"), usage: 50 }, { text: "too late" }]);
    const ai = { calls: inner.calls, run: async (m: string, i: Record<string, unknown>) => (inner.calls.length === 0 ? (await waiting, inner.run(m, i)) : inner.run(m, i)) };
    const pc = fakePublicChat();
    const env = envWith({ AI: ai, PUBLIC_CHAT: pc });
    const now = freshDay();
    const r = await turn(env, now);
    await r.body?.cancel();
    await settled();
    const kept = await guardOf(env).usedOn("glm-flash", capDay(now));
    expect(kept.requests).toBe(1);
    expect(kept.tokens).toBeGreaterThan(SAMPLE_LIMITS.output_tokens);
    release();
    await settled();
    expect(inner.calls).toHaveLength(1);
    expect(pc.calls).toHaveLength(0);
    expect(await guardOf(env).usedOn("glm-flash", capDay(now))).toEqual(kept);
  });

  it("then once the request aborts during a model call, its reservation is kept at once and no Tool or model call follows", async () => {
    let release: () => void = () => undefined;
    const waiting = new Promise<void>((r) => (release = r));
    const inner = scriptedAi([{ ...call("tonic_profile"), usage: 50 }, { text: "too late" }]);
    const ai = { calls: inner.calls, run: async (m: string, i: Record<string, unknown>) => (inner.calls.length === 0 ? (await waiting, inner.run(m, i)) : inner.run(m, i)) };
    const pc = fakePublicChat();
    const env = envWith({ AI: ai, PUBLIC_CHAT: pc });
    const now = freshDay();
    const visitor = new AbortController();
    await turn(env, now, {}, visitor.signal);
    visitor.abort();
    await settled();
    const kept = await guardOf(env).usedOn("glm-flash", capDay(now));
    expect(kept.requests).toBe(1);
    expect(kept.tokens).toBeGreaterThan(SAMPLE_LIMITS.output_tokens);
    release();
    await settled();
    expect(inner.calls).toHaveLength(1);
    expect(pc.calls).toHaveLength(0);
    expect(await guardOf(env).usedOn("glm-flash", capDay(now))).toEqual(kept);
  });

  it("then once the stream is cancelled during the first of two Tool calls in one answer, the second never starts", async () => {
    let release: () => void = () => undefined;
    const waiting = new Promise<void>((r) => (release = r));
    const ai = scriptedAi([{ toolCalls: [{ name: "tonic_profile", arguments: {} }, { name: "tonic_work", arguments: {} }], usage: 50 }, { text: "too late" }]);
    const pc = fakePublicChat({ answer: async () => (await waiting, "late") });
    const r = await turn(envWith({ AI: ai, PUBLIC_CHAT: pc }));
    const reader = r.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    release();
    await settled();
    expect(pc.calls.map((c) => c.tool)).toEqual(["tonic_profile"]);
    expect(ai.calls).toHaveLength(1);
  });

  it("then once the stream is cancelled during a Tool call, no model call follows and the used tokens stay counted", async () => {
    let release: () => void = () => undefined;
    const waiting = new Promise<void>((r) => (release = r));
    const ai = scriptedAi([{ ...call("tonic_profile"), usage: 50 }, { text: "too late" }]);
    const env = envWith({ AI: ai, PUBLIC_CHAT: fakePublicChat({ answer: async () => (await waiting, "late") }) });
    const now = freshDay();
    const r = await turn(env, now);
    const reader = r.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    release();
    await settled();
    expect(ai.calls).toHaveLength(1);
    expect(await guardOf(env).usedOn("glm-flash", capDay(now))).toEqual({ requests: 1, tokens: 50 });
  });
});

describe("security: given any streamed turn's log lines (security 17)", () => {
  it("then they hold no message, Tool argument, Tool answer or model text", async () => {
    const env = envWith({ PUBLIC_CHAT: fakePublicChat({ answer: () => "secret tool answer" }), AI: scriptedAi([call("tonic_work", { topic: "secret tool argument" }), { text: "secret model text" }]) });
    const { lines } = await captured(async () => {
      await events(await turn(env, freshDay(), { message: "my secret question" }));
      await settled();
    });
    for (const s of ["my secret question", "secret tool argument", "secret tool answer", "secret model text"]) expect(lines.join("\n")).not.toContain(s);
  });
});
