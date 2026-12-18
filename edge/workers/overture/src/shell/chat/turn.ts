// POST /chat/turn (OVT-0005 PR 2): every check before a model call, in
// order, each refusing before the next costs anything: the request gate;
// the session cookie; the session's rate and then its network's; the body's
// shape (only user and assistant plain text); the message's length; the
// model, which must be callable here; the history, trimmed oldest first;
// then the cap, reserved for a true upper bound on the call. PR 4 adds
// Lockdown, the Tools and the model call; until then a turn that passes
// every check releases its reservation unused and answers `unavailable`.
import { capDay, inputBound } from "../../domain/chat/cap.ts";
import { messageFits, trimHistory, turnOf } from "../../domain/chat/history.ts";
import { callableModel } from "../../domain/chat/models.ts";
import { TURN_BODY_MAX, parseJson } from "../../domain/chat/request.ts";
import type { Reserved, Settled } from "./guard.ts";
import { GUARD_OBJECT } from "./guard.ts";
import { type ChatAnswer, type ChatContext, readBody, refused } from "./respond.ts";
import { type RateLimit, networkKey, readSession } from "./session.ts";

export interface CapStub {
  reserve(model: string, day: string, tokens: number, cap: { requests: number; tokens: number }): Promise<Reserved>;
  settle(id: string, used: number | null): Promise<Settled>;
}

async function within(limit: unknown, key: string): Promise<boolean> {
  return (await (limit as RateLimit).limit({ key })).success;
}

export async function takeTurn(request: Request, ctx: ChatContext): Promise<ChatAnswer> {
  const { config, env, deps } = ctx;
  const now = deps.now();
  const session = await readSession(request, config, now);
  if (session === null) return refused("session");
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
  const bound = inputBound([turn.message, ...history.map((e) => e.content)], history.length + 1) + config.limits.outputTokens;
  const guard = (env["CHAT_GUARD"] as { getByName(name: string): CapStub }).getByName(GUARD_OBJECT);
  let reserved: Reserved;
  try {
    reserved = await guard.reserve(model.code, capDay(now), bound, cap);
  } catch {
    return refused("unavailable", "guard");
  }
  if (!reserved.ok) return refused("cap", undefined, model.code);
  // PR 4 calls the model here. No call was made, so nothing was used.
  try {
    await guard.settle(reserved.id, 0);
  } catch {
    return refused("unavailable", "guard");
  }
  return refused("unavailable", undefined, model.code);
}
