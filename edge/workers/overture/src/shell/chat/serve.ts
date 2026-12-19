// The chat's entry from Overture's handler (OVT-0005): the chat config, the
// gate, the route, the Response, and one log line per request. Lines carry
// only a request id, a fixed outcome and a refusal code or the name of what
// failed (a gate refusal as its code word, such as gate:origin): never a
// token, a cookie, an address or anything typed (D-84). A streamed turn
// logs when its run ends: one line per model call (the model's code word
// and the tokens counted for it, D-84), one per Tool call (a listed name,
// or unknown), then the turn's line with the number of Tool calls.
import type { Logger } from "@polyphony/logging";
import { refusal } from "../../domain/chat/answers.ts";
import { type ChatAnswer, type ChatDeps, type ChatRoute, CHAT_ROUTES, chatConfigOf, gateAnswer, refused, toResponse } from "./respond.ts";
import { startSession } from "./session.ts";
import { type TurnSite, takeTurn } from "./turn.ts";

export type ChatOutcome = "chat_session" | "chat_turn" | "chat_model" | "chat_tool" | "chat_unavailable";
export type ChatLog = (names?: readonly string[]) => Logger<ChatOutcome | "unconfigured">;

const OUTCOMES: Readonly<Record<ChatRoute, ChatOutcome>> = { session: "chat_session", turn: "chat_turn" };

export async function serveChat(request: Request, name: ChatRoute, env: Readonly<Record<string, unknown>>, deps: ChatDeps, site: { readonly origin: string; readonly hsts: boolean } & TurnSite, logs: ChatLog): Promise<Response> {
  const request_id = crypto.randomUUID();
  const started = Date.now();
  const log = logs();
  const configured = chatConfigOf(env, site.origin);
  if (!configured.ok) {
    // An event, not a problem: staging routes /chat* here while the chat is unconfigured by design (OVT-0007), and a problem line would raise a Workers issue.
    log.event("chat_unavailable", { request_id, reason: `config:${configured.keys.join(":")}` });
    return toResponse({ kind: "json", status: refusal("unavailable").status, body: refusal("unavailable").body }, site.hsts);
  }
  const gated = gateAnswer(request, site.origin, CHAT_ROUTES[name]);
  let answer: ChatAnswer;
  if (gated !== null) answer = gated;
  else {
    try {
      const ctx = { config: configured.chat, env, deps };
      answer = await (name === "session" ? startSession(request, ctx) : takeTurn(request, ctx, site));
    } catch {
      answer = refused("unavailable", "exception");
    }
  }
  if (answer.kind === "stream") {
    const { model, names } = answer;
    const logged = answer.ended.then((end) => {
      const tools = logs(names ?? []);
      for (const count of end.tokens) log.event("chat_model", { request_id, reason: model, count });
      for (const tool of end.tools) tools.event("chat_tool", { request_id, tool });
      for (const p of end.problems) log.problem("chat_unavailable", { request_id, reason: p });
      log.event("chat_turn", { request_id, reason: [end.reason, model].filter((p) => p !== null).join(":"), status: 200, count: end.tools.length, duration_ms: Date.now() - started });
    });
    deps.waitUntil?.(logged);
    return toResponse(answer, site.hsts);
  }
  if (answer.kind === "json" && answer.problem !== undefined) log.problem("chat_unavailable", { request_id, reason: answer.problem });
  log.event(OUTCOMES[name], { request_id, reason: reasonOf(answer), status: answer.status });
  return toResponse(answer, site.hsts);
}

/** A log line's reason: a gate refusal as gate:<word>, else the refusal code, joined with the model's code word when there is one (cap:glm-flash). */
function reasonOf(a: Exclude<ChatAnswer, { kind: "stream" }>): string | null {
  if (a.kind === "plain") return `gate:${a.gate}`;
  const parts = [a.code, a.model].filter((p): p is string => p !== undefined);
  return parts.length === 0 ? null : parts.join(":");
}
