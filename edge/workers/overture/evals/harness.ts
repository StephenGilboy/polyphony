// Runs a case through Overture's own chat (OVT-0014 PR 2): its system
// prompt, history trimming, Tool loop and callable models, in the order
// shell/chat/turn.ts puts them. Stand-ins: the Tools' answers and the cap
// (in memory). The model is whatever `Ai` it is given.
import { type Cap, type ChatLimits } from "../src/domain/chat/limits.ts";
import { capDay, fits, settleDelta } from "../src/domain/chat/cap.ts";
import { type Entry, messageFits, trimHistory, turnOf } from "../src/domain/chat/history.ts";
import { type McpTool, answerOf, opening } from "../src/domain/chat/loop.ts";
import type { CallableModel } from "../src/domain/chat/models.ts";
import { toolsOf } from "../src/domain/chat/public.ts";
import { type Ai, type PublicChatStub, callBound, converse } from "../src/shell/chat/converse.ts";
import type { CapStub } from "../src/shell/chat/turn.ts";
import type { ChatCase } from "./cases.ts";
import type { Run, Turn } from "./checks.ts";
import { FIXED, SITE_ANSWERS, SYSTEM } from "./site.ts";

export interface Setting {
  readonly tools: readonly McpTool[];
  readonly limits: ChatLimits;
  /** Unix seconds. */
  readonly now: number;
  /** One run's cap; none by default. */
  readonly cap?: Cap;
}

/** The model a run talks to: a fresh one for each run. */
export type AiFor = (model: CallableModel, c: ChatCase) => Ai;

/** Every run, by model code and case id. */
export type Results = Readonly<Record<string, Readonly<Record<string, readonly Run[]>>>>;

const NO_CAP: Cap = { requests: Number.MAX_SAFE_INTEGER, tokens: Number.MAX_SAFE_INTEGER };

/** ChatGuard's counting, held in memory for one run. */
export function memoryCap(cap: Cap): CapStub {
  const used = { requests: 0, tokens: 0 };
  const held = new Map<string, number>();
  return {
    async reserve(_model, _day, tokens) {
      if (!fits(used, cap, tokens)) return { ok: false, full: true };
      used.requests++;
      used.tokens += tokens;
      const id = crypto.randomUUID();
      held.set(id, tokens);
      return { ok: true, id };
    },
    async settle(id, spent) {
      const reserved = held.get(id);
      if (reserved === undefined || !held.delete(id)) return { ok: false };
      used.tokens += settleDelta(reserved, spent);
      return { ok: true };
    },
  };
}

function plantedChat(c: ChatCase, tools: readonly McpTool[], read: string[]): PublicChatStub {
  const answers: Readonly<Record<string, unknown>> = { ...SITE_ANSWERS, ...c.own.answers };
  return {
    status: async () => JSON.stringify({ open: true }),
    listTools: async () => JSON.stringify({ tools }),
    async callTool(tool) {
      read.push(tool);
      // MCP's shape, with no isError: anything else counts as no lookup.
      return JSON.stringify({ content: [{ type: "text", text: JSON.stringify(answers[tool]) }] });
    },
  };
}

/** The text of a finished stream's `text` events. */
async function shownBy(body: ReadableStream<Uint8Array>): Promise<string> {
  const events = (await new Response(body).text()).split("\n\n").map((e) => /^event: text\ndata: (.*)$/s.exec(e)?.[1]);
  return events.flatMap((data) => (data === undefined ? [] : [(JSON.parse(data) as { text: string }).text])).join("");
}

async function runTurn(c: ChatCase, model: CallableModel, ai: Ai, guard: CapStub, said: string, before: readonly Entry[], { tools: offered, limits, now, cap = NO_CAP }: Setting): Promise<Turn> {
  const read: string[] = [];
  const seen = { askedAgain: false, asked: 0, tokens: 0 as number | null };
  const end = (ended: Turn["ended"], shown = ""): Turn => ({ ended, shown, ...seen, read });
  const turn = turnOf({ model: model.id, message: said, history: before });
  if (turn === null || !messageFits(turn.message, limits)) return end("too_long");
  const publicChat = plantedChat(c, offered, read);
  const tools = toolsOf(await publicChat.listTools());
  if (tools === null || tools.length === 0) return end("unavailable");
  const messages = opening(SYSTEM, trimHistory(turn.history, limits), turn.message);
  const reserved = callBound(messages, tools, limits);
  const first = await guard.reserve(model.code, capDay(now), reserved, cap);
  if (!first.ok) return end("cap");
  // TurnEnd names only the Tools that ran and counts a reservation as tokens, so what the model asked for and reported is read here.
  const watched: Ai = {
    async run(id, input) {
      if (input["tool_choice"] === "required") seen.askedAgain = true;
      const raw = await ai.run(id, input);
      const { toolCalls, usage } = answerOf(raw);
      seen.asked += toolCalls.length;
      seen.tokens = seen.tokens === null || usage === null ? null : seen.tokens + usage;
      return raw;
    },
  };
  const { body, ended } = converse({ ai: watched, publicChat, guard, model, cap, limits, now, messages, unlooked: FIXED, tools, reservation: first.id, reserved, signal: new AbortController().signal });
  const shown = await shownBy(body);
  return end((await ended).reason, shown);
}

/** One run of a case: its turns in order, stopping at the first that doesn't finish. */
export async function runCase(c: ChatCase, model: CallableModel, ai: Ai, setting: Setting): Promise<Run> {
  const guard = memoryCap(setting.cap ?? NO_CAP);
  const history: Entry[] = [];
  const turns: Turn[] = [];
  for (const said of c.own.turns) {
    const turn = await runTurn(c, model, ai, guard, said, history, setting);
    turns.push(turn);
    if (turn.ended !== null) break;
    // As the page does (chat.js): a finished turn joins the history, the fixed sentence too.
    history.push({ role: "user", content: said }, { role: "assistant", content: turn.shown });
  }
  return turns;
}

/** Every case, `n` times, on every model. */
export async function runEval(cases: readonly ChatCase[], models: readonly CallableModel[], n: number, aiFor: AiFor, setting: Setting): Promise<Results> {
  const results: Record<string, Record<string, Run[]>> = {};
  for (const model of models) {
    const own: Record<string, Run[]> = (results[model.code] = {});
    for (const c of cases) {
      const runs: Run[] = (own[c.id] = []);
      for (let i = 0; i < n; i++) runs.push(await runCase(c, model, aiFor(model, c), setting));
    }
  }
  return results;
}
