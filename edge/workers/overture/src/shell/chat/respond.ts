// The chat routes' shared shell (OVT-0005): the chat config (parsed once per
// env object), the request gate, bounded body reading, and how an answer
// becomes a Response. Every chat response carries the security headers and
// Cache-Control: no-store. A refusal is the plan's exact JSON; a request
// the page would never send (another method, origin or content type) gets a
// plain status with no detail.
import { type ChatCode, refusal } from "../../domain/chat/answers.ts";
import { type ChatConfig, type ChatConfigResult, parseChatConfig } from "../../domain/chat/config.ts";
import { type GateRefusal, gate } from "../../domain/chat/request.ts";
import { SESSION_BODY_MAX, TURN_BODY_MAX } from "../../domain/chat/request.ts";
import { errorHeaders, securityHeaders } from "../../domain/headers.ts";
import type { Verify } from "./siteverify.ts";
import type { TurnEnd } from "./converse.ts";

/** What the chat routes take from outside: siteverify, the clock (Unix seconds) and, in a deploy, the request's waitUntil. Fakes in tests. */
export interface ChatDeps {
  readonly verify: Verify;
  readonly now: () => number;
  /** Keeps a turn's last settle and log lines running after the visitor leaves. */
  readonly waitUntil?: (p: Promise<unknown>) => void;
}

export interface ChatContext {
  readonly config: ChatConfig;
  readonly env: Readonly<Record<string, unknown>>;
  readonly deps: ChatDeps;
}

export type ChatAnswer =
  | { readonly kind: "json"; readonly status: number; readonly body: unknown; readonly cookie?: string; readonly code?: ChatCode; readonly problem?: string; readonly model?: string }
  | { readonly kind: "plain"; readonly status: number; readonly text: string; readonly gate: GateRefusal | "shape"; readonly allow?: string }
  /** A turn's Server-Sent Events; `ended` says how the run ended, `names` the Tools listed for it (the log's closed list). */
  | { readonly kind: "stream"; readonly body: ReadableStream<Uint8Array>; readonly model: string; readonly ended: Promise<TurnEnd>; readonly names?: readonly string[] };

/** The refusal for `code`; `problem` names (never with a value) what failed inside, for a problem log line; `model` is the chosen model's code word, for the log's reason. */
export function refused(code: ChatCode, problem?: string, model?: string): ChatAnswer {
  const r = refusal(code);
  return { kind: "json", status: r.status, body: r.body, code, ...(problem === undefined ? {} : { problem }), ...(model === undefined ? {} : { model }) };
}

/** The chat routes, and the body each may carry. */
export const CHAT_ROUTES = { session: SESSION_BODY_MAX, turn: TURN_BODY_MAX } as const;
export type ChatRoute = keyof typeof CHAT_ROUTES;

const configs = new WeakMap<object, ChatConfigResult>();

export function chatConfigOf(env: Readonly<Record<string, unknown>>, siteOrigin: string): ChatConfigResult {
  const known = configs.get(env);
  if (known !== undefined) return known;
  const parsed = parseChatConfig(env, siteOrigin);
  configs.set(env, parsed);
  return parsed;
}

/** The body, or null when it is longer than `max` bytes (read no further than that). */
export async function readBody(request: Request, max: number): Promise<Uint8Array | null> {
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** The gate's answer for `request` on a chat route, or null when it may go on. */
export function gateAnswer(request: Request, siteOrigin: string, max: number): ChatAnswer | null {
  const url = new URL(request.url);
  const g = gate(
    { method: request.method, protocol: url.protocol, origin: request.headers.get("origin"), contentType: request.headers.get("content-type"), contentLength: request.headers.get("content-length") },
    siteOrigin,
    max,
  );
  if (g.ok) return null;
  switch (g.refusal) {
    case "method":
      return { kind: "plain", status: 405, text: "Method not allowed.\n", gate: g.refusal, allow: "POST" };
    case "origin":
      return { kind: "plain", status: 403, text: "Forbidden.\n", gate: g.refusal };
    case "content-type":
      return { kind: "plain", status: 415, text: "Unsupported media type.\n", gate: g.refusal };
    case "too-large":
      return refused("too_long");
  }
}

export function toResponse(a: ChatAnswer, hsts: boolean): Response {
  if (a.kind === "stream") return new Response(a.body, { status: 200, headers: { ...securityHeaders(hsts), "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" } });
  if (a.kind === "plain") return new Response(a.text, { status: a.status, headers: { ...errorHeaders(hsts), ...(a.allow === undefined ? {} : { allow: a.allow }) } });
  const headers: Record<string, string> = { ...securityHeaders(hsts), "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  if (a.cookie !== undefined) headers["set-cookie"] = a.cookie;
  return new Response(JSON.stringify(a.body), { status: a.status, headers });
}
