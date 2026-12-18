// Shared set-up for the chat's Workers tests (OVT-0005), in the local
// project where the chat is wired: requests to Overture's handler with a
// fake siteverify and clock, and a look at ChatGuard's record.
import { env as workerEnv } from "cloudflare:workers";
import { handle } from "../../src/shell/handler.ts";
import type { ChatDeps } from "../../src/shell/chat/respond.ts";
import type { Verify } from "../../src/shell/chat/siteverify.ts";
import { envWith } from "../helpers.ts";

/** Local's site origin (wrangler.jsonc's sample MCP URL). */
export const ORIGIN = "https://example.com";
export const NOW = 1_900_000_000;

export type VerifyCall = Parameters<Verify>[0];

/** A siteverify stand-in answering `passes`, recording each call. */
export function fakeVerify(passes: boolean | ((token: string) => boolean) = true): { verify: Verify; calls: VerifyCall[] } {
  const calls: VerifyCall[] = [];
  return { calls, verify: async (input) => (calls.push(input), typeof passes === "function" ? passes(input.token) : passes) };
}

export function deps(verify: Verify, now: number = NOW): ChatDeps {
  return { verify, now: () => now };
}

export interface PostInit {
  readonly body?: string | ReadableStream<Uint8Array>;
  readonly headers?: Record<string, string>;
  readonly method?: string;
  readonly env?: Record<string, unknown>;
  readonly base?: string;
  /** The request's own signal, which aborts as a visitor's leaving does. */
  readonly signal?: AbortSignal;
}

/** A request to a chat path, same-origin JSON unless `init` says otherwise. */
export function chatRequest(path: string, init: PostInit = {}): Request {
  const headers = { origin: ORIGIN, "content-type": "application/json", "cf-connecting-ip": "192.0.2.10", ...init.headers };
  for (const [k, v] of Object.entries(headers)) if (v === "") delete (headers as Record<string, string>)[k];
  const method = init.method ?? "POST";
  const body = method === "GET" || method === "HEAD" ? null : (init.body ?? null);
  return new Request(`${init.base ?? ORIGIN}${path}`, { method, headers, body, ...(body instanceof ReadableStream ? { duplex: "half" } : {}), ...(init.signal === undefined ? {} : { signal: init.signal }) } as RequestInit);
}

export async function post(path: string, chatDeps: ChatDeps, init: PostInit = {}): Promise<Response> {
  return handle(chatRequest(path, init), (init.env ?? envWith()) as never, chatDeps);
}

/** A session request carrying `token`. */
export function startWith(token: string, chatDeps: ChatDeps, init: PostInit = {}): Promise<Response> {
  return post("/chat/session", chatDeps, { body: JSON.stringify({ turnstile: token }), ...init });
}

type Guard = { redeemedCount(): Promise<number> };

/** How many redeemed tokens ChatGuard holds now. */
export function redeemed(): Promise<number> {
  return (workerEnv["CHAT_GUARD"] as { getByName(n: string): Guard }).getByName("chat").redeemedCount();
}

export function uniqueToken(): string {
  return `token-${crypto.randomUUID()}`;
}
