// POST /chat/session (OVT-0005 PR 1): a visitor who passes Turnstile gets a
// signed chat session cookie. In order, each step refusing before the next
// costs anything: the request gate (same origin, JSON, bounded); the per-IP
// limit, before siteverify so a flood costs nothing; the token's shape;
// siteverify (fail closed); then, only for a passing token, ChatGuard's
// redeemed-token record, so a token works once whatever siteverify says;
// then the cookie. Nothing typed, no token and no address is logged.
import { type ChatConfig } from "../../domain/chat/config.ts";
import { requestNetwork } from "../../domain/chat/ip.ts";
import { SESSION_BODY_MAX, parseJson } from "../../domain/chat/request.ts";
import { type ChatSession, sessionCookieOf, sessionLive, setCookie, signedPart } from "../../domain/chat/session.ts";
import { sessionTokenOf } from "../../domain/chat/turnstile.ts";
import { GUARD_OBJECT, type Redeemed } from "./guard.ts";
import { base64url, chatKeys, mac, macValid, sha256Hex } from "./keys.ts";
import { type ChatAnswer, type ChatContext, readBody, refused } from "./respond.ts";

/** The parts of a Rate Limiting binding the chat uses. */
export interface RateLimit {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

export interface GuardStub {
  redeem(hash: string, now: number): Promise<Redeemed>;
}

export interface GuardNamespace {
  getByName(name: string): GuardStub;
}

/** The limit key for the network `request` comes from: its HMAC under the `ip` key, never the address. */
export async function networkKey(request: Request, config: ChatConfig): Promise<string> {
  return mac((await chatKeys(config.sessionKey)).ip, requestNetwork(request.headers.get("cf-connecting-ip")));
}

export async function startSession(request: Request, ctx: ChatContext): Promise<ChatAnswer> {
  const { config, env, deps } = ctx;
  let allowed: boolean;
  try {
    allowed = (await (env["CHAT_IP_LIMIT"] as RateLimit).limit({ key: await networkKey(request, config) })).success;
  } catch {
    return refused("unavailable", "ip_limit");
  }
  if (!allowed) return refused("limited");
  const bytes = await readBody(request, SESSION_BODY_MAX);
  if (bytes === null) return refused("too_long");
  const token = sessionTokenOf(parseJson(bytes));
  if (token === null) return refused("human");
  const passed = await deps.verify({ secret: config.secret, token, ip: request.headers.get("cf-connecting-ip"), idempotencyKey: crypto.randomUUID(), check: config.check });
  if (!passed) return refused("human");
  const now = deps.now();
  let redeemed: Redeemed;
  try {
    redeemed = await (env["CHAT_GUARD"] as GuardNamespace).getByName(GUARD_OBJECT).redeem(await sha256Hex(token), now);
  } catch {
    return refused("unavailable", "guard");
  }
  if (!redeemed.ok) return refused("human");
  const id = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const expiry = now + config.sessionSeconds;
  const signed = signedPart(id, expiry);
  const value = `${signed}.${await mac((await chatKeys(config.sessionKey)).cookie, signed)}`;
  return { kind: "json", status: 200, body: { expires_at: expiry }, cookie: setCookie(value, config.sessionSeconds) };
}

/** The live, correctly signed session a request carries, or null: missing, malformed, forged, tampered or expired. */
export async function readSession(request: Request, config: ChatConfig, now: number): Promise<ChatSession | null> {
  const cookie = sessionCookieOf(request.headers.get("cookie"));
  if (cookie === null) return null;
  if (!(await macValid((await chatKeys(config.sessionKey)).cookie, cookie.signed, cookie.mac))) return null;
  return sessionLive(cookie.expiry, now) ? cookie : null;
}
