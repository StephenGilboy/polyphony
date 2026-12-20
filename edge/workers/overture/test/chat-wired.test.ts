// OVT-0007 PR 3: the chat wired on staging (this project) from wrangler.jsonc's
// env.staging level: ChatGuard, its two Rate Limiting bindings, PUBLIC_CHAT,
// Workers AI and the committed Turnstile test secret, with CHAT and the
// session key bound as the deploy fills them (test/fixtures/chat.ts).
// Siteverify is a fake; ChatGuard and the limits are staging's own.
import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { refusal } from "../src/domain/chat/answers.ts";
import { parseChatConfig } from "../src/domain/chat/config.ts";
import { handle } from "../src/shell/handler.ts";
import { REAL_SHAPED_SECRET, REAL_SHAPED_SITEKEY, TEST_SECRET, TEST_SITEKEY, chatVar } from "./fixtures/chat.ts";
import { STAGING_MCP_URL } from "./fixtures/site.ts";
import { envWith, get } from "./helpers.ts";

const ORIGIN = new URL(STAGING_MCP_URL).origin;
const env = workerEnv as Record<string, unknown>;

function session(token: string, over: Record<string, unknown> = {}) {
  const calls: unknown[] = [];
  const verify = async (input: unknown) => (calls.push(input), true);
  const request = new Request(`${ORIGIN}/chat/session`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "cf-connecting-ip": "192.0.2.20" }, body: JSON.stringify({ turnstile: token }) });
  return { calls, response: handle(request, envWith(over) as never, { verify, now: () => 1_900_000_000 }) };
}

describe("given staging's wrangler level", () => {
  it("then it binds ChatGuard, both chat limits, Cadence's PublicChat and Workers AI", () => {
    expect(typeof (env["CHAT_GUARD"] as { getByName?: unknown }).getByName).toBe("function");
    for (const b of ["CHAT_IP_LIMIT", "CHAT_SESSION_LIMIT"]) expect(typeof (env[b] as { limit?: unknown }).limit, b).toBe("function");
    expect(env["PUBLIC_CHAT"], "PUBLIC_CHAT").toBeDefined();
    expect(env["AI"], "AI").toBeDefined();
  });

  it("then its Turnstile secret is Cloudflare's public test secret, committed as a var (D-267)", () => {
    expect(env["CHAT_TURNSTILE_SECRET"]).toBe(TEST_SECRET);
  });

  it("then the chat's config parses as a test-pair chat on staging's origin", () => {
    const r = parseChatConfig(env, ORIGIN);
    expect(r.ok ? r.chat.sitekey : r.keys).toBe(TEST_SITEKEY);
    expect(r.ok && r.chat.check).toEqual({ kind: "test-pair" });
  });
});

describe("given a visitor on staging", () => {
  it("then /chat is the configured page with the test sitekey", async () => {
    const body = await (await get("/chat", { base: ORIGIN })).text();
    expect(body).toContain('<textarea id="chat-question"');
    expect(body).toContain(`data-sitekey="${TEST_SITEKEY}"`);
  });

  it("then a passing Turnstile token gets a session from staging's own ChatGuard, checked with the test secret", async () => {
    const { calls, response } = session(`token-${crypto.randomUUID()}`);
    const r = await response;
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toMatch(/^__Host-overture-chat=v1\./);
    expect(calls).toEqual([expect.objectContaining({ secret: TEST_SECRET, check: { kind: "test-pair" } })]);
  });

  it("then a production-shaped sitekey or secret makes staging's chat unavailable, without reaching siteverify", async () => {
    for (const over of [{ CHAT: chatVar(REAL_SHAPED_SITEKEY) }, { CHAT_TURNSTILE_SECRET: REAL_SHAPED_SECRET }]) {
      const { calls, response } = session("t", over);
      const r = await response;
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual(refusal("unavailable").body);
      expect(calls).toEqual([]);
    }
  });

  it("then the pages still answer", async () => {
    expect((await get("/", { base: ORIGIN })).status).toBe(200);
  });
});
