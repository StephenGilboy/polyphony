// Run by the "local" project: Cadence as wrangler.jsonc's top level
// configures it. Its deployed entry has no TokenAuthority (503); the dev
// entry and tests inject the testkit's, and plain http is served locally.
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { connect, harness } from "../helpers.ts";

const worker = (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default;

describe("given Cadence in local", () => {
  it("its entry, with no TokenAuthority, refuses with 503", async () => {
    const r = await worker.fetch(new Request("http://localhost:8787/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }));
    expect(r.status).toBe(503);
  });

  it("with the testkit authority, lists and calls echo.say through the real Echo, with no Access gate", async () => {
    const h = await harness();
    const client = await connect(h, "2025-11-25", "reader");
    expect((await client.listTools()).tools.map((t) => t.name)).toContain("echo.say");
    expect(await client.callTool({ name: "echo.say", arguments: { text: "ping" } })).toMatchObject({ content: [{ text: "64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.042 ms" }] });
    await client.close();
  });
});
