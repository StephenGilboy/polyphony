// One turn of the chat for Sonometer (OVT-0019), played with production's own
// functions in the order shell/chat/turn.ts puts them. That order is written
// again here, so test/chat/sonometer-turn.test.ts holds it against takeTurn. It
// doesn't use harness.ts, which the comparison holds it against too.
import { type Entry, messageFits, trimHistory, turnOf } from "../../src/domain/chat/history.ts";
import type { ChatLimits } from "../../src/domain/chat/limits.ts";
import { type McpTool, opening } from "../../src/domain/chat/loop.ts";
import type { CallableModel } from "../../src/domain/chat/models.ts";
import { toolsOf } from "../../src/domain/chat/public.ts";
import { type Ai, type PublicChatStub, callBound, converse } from "../../src/shell/chat/converse.ts";
import type { CapStub } from "../../src/shell/chat/turn.ts";
import { FIXED, SYSTEM } from "../site.ts";

export interface Chat {
  readonly model: CallableModel;
  readonly ai: Ai;
  readonly tools: readonly McpTool[];
  /** What each Tool answers. */
  readonly answers: Readonly<Record<string, unknown>>;
  readonly limits: ChatLimits;
}

/** A cap without an end: Sonometer's budget is the only one. Its replies say nothing of tokens, so each reservation would stay whole. */
const NO_CAP: CapStub = {
  reserve: async () => ({ ok: true, id: crypto.randomUUID() }),
  settle: async () => ({ ok: true }),
};
const cap = { requests: Number.MAX_SAFE_INTEGER, tokens: Number.MAX_SAFE_INTEGER };

function publicChat({ tools, answers }: Chat): PublicChatStub {
  return {
    status: async () => JSON.stringify({ open: true }),
    listTools: async () => JSON.stringify({ tools }),
    // Without isError: anything else counts as no lookup.
    callTool: async (tool) => JSON.stringify({ content: [{ type: "text", text: JSON.stringify(answers[tool]) }] }),
  };
}

/** The text of a finished stream's `text` events. */
async function shownBy(body: ReadableStream<Uint8Array>): Promise<string> {
  const events = (await new Response(body).text()).split("\n\n").map((e) => /^event: text\ndata: (.*)$/s.exec(e)?.[1]);
  return events.flatMap((data) => (data === undefined ? [] : [(JSON.parse(data) as { text: string }).text])).join("");
}

/** What the visitor reads after `said`. Throws when the turn doesn't end with an answer or the fixed sentence, so that it is never taken for one. */
export async function playTurn(chat: Chat, before: readonly Entry[], said: string): Promise<string> {
  const { model, ai, limits } = chat;
  const turn = turnOf({ model: model.id, message: said, history: before });
  if (turn === null || !messageFits(turn.message, limits)) throw new Error("the chat refuses the message: too_long");
  const stub = publicChat(chat);
  const tools = toolsOf(await stub.listTools());
  if (tools === null || tools.length === 0) throw new Error("the chat is offered no Tool");
  const messages = opening(SYSTEM, trimHistory(turn.history, limits), turn.message);
  const { body, ended } = converse({
    ai,
    publicChat: stub,
    guard: NO_CAP,
    model,
    cap,
    limits,
    now: 0,
    messages,
    unlooked: FIXED,
    tools,
    reservation: crypto.randomUUID(),
    reserved: callBound(messages, tools, limits),
    signal: new AbortController().signal,
  });
  const shown = await shownBy(body);
  const { reason } = await ended;
  if (reason !== null) throw new Error(`the chat's turn ended: ${reason}`);
  return shown;
}
