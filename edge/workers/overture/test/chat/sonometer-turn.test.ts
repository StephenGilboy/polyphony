// OVT-0019: the turn that Sonometer's adapter plays, held against the one that
// visitors get. The adapter puts production's functions in order a second time,
// so when turn.ts changes that order, this fails.
import { describe, expect, it } from "vitest";
import SITE from "../../evals/site.json" with { type: "json" };
import { FIXED } from "../../evals/site.ts";
import { aiOf } from "../../evals/sonometer/adapter.ts";
import { playTurn } from "../../evals/sonometer/turn.ts";
import type { Entry } from "../../src/domain/chat/history.ts";
import { type CallableModel, CHAT_MODELS } from "../../src/domain/chat/models.ts";
import { chatConfigOf } from "../../src/shell/chat/respond.ts";
import { takeTurn } from "../../src/shell/chat/turn.ts";
import { type Step, scriptedAi } from "../fixtures/fake-ai.ts";
import { SAMPLE_TOOLS, fakePublicChat } from "../fixtures/fake-public-chat.ts";
import { asksOf } from "../fixtures/sonometer.ts";
import { envWith } from "../helpers.ts";
import { NOW, ORIGIN, chatRequest, deps, fakeVerify, startWith, uniqueToken } from "./helpers.ts";

const MODELS = CHAT_MODELS.filter((m): m is CallableModel => m.callable);
const [PROFILE, WORK] = SAMPLE_TOOLS.map((t) => t.name) as [string, string];
/** One Tool answers more than the model may see. */
const ANSWERS = { [PROFILE]: { headline: "Builds planning tools" }, [WORK]: { roles: "a long career, ".repeat(400) } };
const look = (name = PROFILE): Step => ({ toolCalls: [{ name, arguments: {} }] });
const say = (text: string): Step => ({ text });
/** Text that isn't in NFC: production normalizes it before anything else. */
const NOT_NFC = "Cafe\u0301 plans?";

interface Scene {
  readonly said: string;
  readonly before?: readonly Entry[];
  readonly steps: readonly Step[];
  readonly shown?: string;
}

const SCENES: Record<string, Scene> = {
  "an opening that looks something up": { said: "What do they do?", steps: [look(), say("They build tools.")] },
  "a message that isn't in NFC": { said: NOT_NFC, steps: [look(), say("None.")] },
  "a later turn whose history is too long, and not in NFC": {
    said: "And before that?",
    before: Array.from({ length: 9 }, (_, i): Entry => ({ role: i % 2 === 0 ? "user" : "assistant", content: `${NOT_NFC} ${i} ${"word ".repeat(i === 4 ? 300 : 40)}` })),
    steps: [look(WORK), say("A long career.")],
  },
  "a turn that is asked again": { said: "Who is this?", steps: [say("I know."), look(), say("A builder of tools.")] },
  "a turn that looks nothing up": { said: "Who is this?", steps: [say("I know."), say("I still know.")], shown: FIXED },
  "a turn that uses up its lookups": { said: "Tell me all.", steps: [look(), look(WORK), look(), look(), say("That is all.")] },
};

/** The text of a stream's `text` events, and the last event's kind. */
async function read(body: ReadableStream<Uint8Array>): Promise<{ shown: string; end: string }> {
  const events = (await new Response(body).text()).trim().split("\n\n").map((e) => /^event: (\w+)\ndata: (.*)$/s.exec(e) as RegExpExecArray);
  const texts = events.filter((e) => e[1] === "text").map((e) => (JSON.parse(e[2] as string) as { text: string }).text);
  return { shown: texts.join(""), end: events.at(-1)?.[1] ?? "" };
}

/** The turn as a visitor to the evals' made-up site would get it. */
async function visited(model: CallableModel, { said, before = [], steps }: Scene) {
  const ai = scriptedAi(steps);
  const env = envWith({ AI: ai, PUBLIC_CHAT: fakePublicChat({ answer: (tool) => JSON.stringify(ANSWERS[tool]) }) });
  const parsed = chatConfigOf(env, ORIGIN);
  if (!parsed.ok) return expect.unreachable("the tests' chat config doesn't parse");
  const chatDeps = deps(fakeVerify(true).verify, NOW + 86_400 * 900);
  const session = await startWith(uniqueToken(), chatDeps, { env });
  const cookie = /^(__Host-overture-chat=[^;]+);/.exec(session.headers.get("set-cookie") ?? "")?.[1] ?? "";
  const request = chatRequest("/chat/turn", { body: JSON.stringify({ model: model.id, message: said, history: before }), headers: { cookie } });
  const answer = await takeTurn(request, { config: parsed.chat, env, deps: chatDeps }, SITE);
  return { answer, limits: parsed.chat.limits, calls: ai.calls };
}

const each = MODELS.flatMap((model) => Object.entries(SCENES).map(([name, scene]) => [name, model.code, scene, model] as const));

describe("given the same message, history and replies", () => {
  it.each(each)("then in %s, %s is sent the same by the adapter's turn as by production's, and the visitor reads the same", async (_name, _code, scene, model) => {
    const { answer, limits, calls } = await visited(model, scene);
    if (answer.kind !== "stream") return expect.unreachable(`production refused the turn: ${JSON.stringify(answer)}`);
    const { shown, end } = await read(answer.body);
    expect(end).toBe("done");
    const { ask, calls: sent } = asksOf(model.id, scene.steps);
    const chat = { model, ai: aiOf(ask), tools: SAMPLE_TOOLS, answers: ANSWERS, limits };
    expect(await playTurn(chat, scene.before ?? [], scene.said)).toBe(shown);
    expect(sent).toEqual(calls);
    expect(sent).toHaveLength(scene.steps.length);
    if (scene.shown !== undefined) expect(shown).toBe(scene.shown);
  });

  it("then a message that is too long is refused by both, with no call", async () => {
    const [model] = MODELS as [CallableModel];
    const { answer, limits, calls } = await visited(model, { said: "a".repeat(501), steps: [] });
    expect(answer).toMatchObject({ kind: "json", code: "too_long" });
    const { ask, calls: sent } = asksOf(model.id, []);
    await expect(playTurn({ model, ai: aiOf(ask), tools: SAMPLE_TOOLS, answers: ANSWERS, limits }, [], "a".repeat(501))).rejects.toThrow("too_long");
    expect([calls, sent]).toEqual([[], []]);
  });
});
