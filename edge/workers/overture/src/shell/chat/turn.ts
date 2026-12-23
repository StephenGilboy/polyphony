// POST /chat/turn (OVT-0005): every check before a model call, in order,
// each refusing before the next costs anything: the request gate; the
// session cookie; Lockdown, asked of PublicChat (closed); the session's
// rate and then its network's; the body's shape (only user and assistant
// plain text); the message's length; the model, which must be callable
// here; the history, trimmed oldest first; the Tools PublicChat lists (none:
// the empty state, with no model call); then the cap, reserved for a true
// upper bound on the first call. The loop itself (converse.ts) reserves
// again before every later call. Refusals before the stream starts are the
// plan's JSON; after, an SSE error event.
import { connectHint } from "../../domain/chat/answers.ts";
import { capDay } from "../../domain/chat/cap.ts";
import { messageFits, trimHistory, turnOf } from "../../domain/chat/history.ts";
import { opening } from "../../domain/chat/loop.ts";
import { callableModel } from "../../domain/chat/models.ts";
import { systemPrompt } from "../../domain/chat/prompt.ts";
import { emptyStateText, openOf, toolsOf, unlookedText } from "../../domain/chat/public.ts";
import { TURN_BODY_MAX, parseJson } from "../../domain/chat/request.ts";
import { encodeEvent, textEvents } from "../../domain/chat/sse.ts";
import { CONNECT_PAGE } from "../../domain/home.ts";
import { type Ai, type PublicChatStub, type TurnEnd, callBound, converse } from "./converse.ts";
import type { Reserved, Settled } from "./guard.ts";
import { GUARD_OBJECT } from "./guard.ts";
import { type ChatAnswer, type ChatContext, readBody, refused } from "./respond.ts";
import { type RateLimit, networkKey, readSession } from "./session.ts";

export interface CapStub {
  reserve(model: string, day: string, tokens: number, cap: { requests: number; tokens: number }): Promise<Reserved>;
  settle(id: string, used: number | null): Promise<Settled>;
}

/** Who the chat answers about, from the site's config (the system prompt's facts). */
export interface TurnSite {
  readonly ownerName: string;
  readonly siteName: string;
}

async function within(limit: unknown, key: string): Promise<boolean> {
  return (await (limit as RateLimit).limit({ key })).success;
}

const has = <T>(v: unknown, methods: readonly string[]): v is T => v !== null && typeof v === "object" && methods.every((m) => typeof (v as Record<string, unknown>)[m] === "function");

/** A stream holding only `text`, then done: the empty state, which calls no model. */
function fixedStream(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode([...textEvents(text), { kind: "done" } as const].map(encodeEvent).join(""));
  return new ReadableStream({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  });
}

export async function takeTurn(request: Request, ctx: ChatContext, site: TurnSite): Promise<ChatAnswer> {
  const { config, env, deps } = ctx;
  const now = deps.now();
  const session = await readSession(request, config, now);
  if (session === null) return refused("session");
  const publicChat = env["PUBLIC_CHAT"];
  if (!has<PublicChatStub>(publicChat, ["status", "listTools", "callTool"])) return refused("unavailable", "public_chat");
  let open: boolean;
  try {
    open = openOf(await publicChat.status());
  } catch {
    open = false;
  }
  if (!open) return refused("closed");
  let allowed: boolean;
  try {
    allowed = (await within(env["CHAT_SESSION_LIMIT"], `session:${session.id}`)) && (await within(env["CHAT_IP_LIMIT"], await networkKey(request, config)));
  } catch {
    return refused("unavailable", "limit");
  }
  if (!allowed) return refused("limited");
  const bytes = await readBody(request, TURN_BODY_MAX);
  if (bytes === null) return refused("too_long");
  const turn = turnOf(parseJson(bytes));
  if (turn === null) return { kind: "plain", status: 400, text: "Bad request.\n", gate: "shape" };
  if (!messageFits(turn.message, config.limits)) return refused("too_long");
  const model = callableModel(turn.model);
  if (model === null) return refused("model");
  const history = trimHistory(turn.history, config.limits);
  const cap = config.caps[model.code];
  if (cap === undefined) return refused("unavailable", "cap_config");
  const ai = env["AI"];
  if (!has<Ai>(ai, ["run"])) return refused("unavailable", "ai", model.code);
  let tools;
  try {
    tools = toolsOf(await publicChat.listTools());
  } catch {
    tools = null;
  }
  if (tools === null) return refused("unavailable", undefined, model.code);
  if (tools.length === 0) return { kind: "stream", body: fixedStream(emptyStateText(connectHint(CONNECT_PAGE))), model: model.code, ended: Promise.resolve({ reason: null, tools: [], problems: [], tokens: [] }) };
  const messages = opening(systemPrompt(site), history, turn.message);
  const guard = (env["CHAT_GUARD"] as { getByName(name: string): CapStub }).getByName(GUARD_OBJECT);
  let reserved: Reserved;
  const bound = callBound(messages, tools, config.limits);
  try {
    reserved = await guard.reserve(model.code, capDay(now), bound, cap);
  } catch {
    return refused("unavailable", "guard");
  }
  if (!reserved.ok) return reserved.full ? refused("cap", undefined, model.code) : refused("unavailable", "guard_input", model.code);
  const run = converse({ ai, publicChat, guard, model, cap, limits: config.limits, now, messages, unlooked: unlookedText(site.ownerName, connectHint(CONNECT_PAGE)), tools, reservation: reserved.id, reserved: bound, signal: request.signal });
  return { kind: "stream", body: run.body, model: model.code, ended: run.ended, names: tools.map((t) => t.name) };
}

export type { TurnEnd };
