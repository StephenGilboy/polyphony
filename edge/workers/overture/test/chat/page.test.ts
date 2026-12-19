// OVT-0006 PR 1: GET /chat in the Workers runtime, with the chat wired as the
// local project wires it (test/fixtures/chat.ts), and without it.
import { describe, expect, it } from "vitest";
import { CHAT_CSP } from "../../src/domain/headers.ts";
import { TEST_SITEKEY } from "../fixtures/chat.ts";
import { SECURITY_HEADERS, envWith, get } from "../helpers.ts";

describe("given a visitor opens /chat with the chat configured", () => {
  it("then the chat page answers 200 as HTML with the chat's CSP, the question box and the widget's sitekey", async () => {
    const r = await get("/chat");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(r.headers.get("content-security-policy")).toBe(CHAT_CSP);
    for (const h of SECURITY_HEADERS) expect(r.headers.has(h), h).toBe(true);
    const body = await r.text();
    expect(body).toContain('<textarea id="chat-question"');
    expect(body).toContain(`data-sitekey="${TEST_SITEKEY}"`);
  });

  it("then HEAD answers the same headers with no body", async () => {
    const r = await get("/chat", { method: "HEAD" });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toBe(CHAT_CSP);
    expect(await r.text()).toBe("");
  });
});

describe("given the chat is not configured", () => {
  it("then /chat still answers 200, saying the chat isn't available, with no question box", async () => {
    const r = await get("/chat", { env: envWith({ CHAT: undefined }) });
    expect(r.status).toBe(200);
    const body = await r.text();
    expect(body).toContain("The chat isn&#39;t available right now.");
    expect(body).not.toContain("<textarea");
  });
});
