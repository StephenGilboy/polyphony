// CAD-0005 (D-367): Cadence's MCP serverInfo.name is deploy config per
// environment, so the Owner's client tells staging and production apart.
import { describe, expect, it } from "vitest";
import { freshEnv, harness, post } from "./helpers.ts";

const INITIALIZE = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } };

async function serverInfo(r: Response): Promise<{ name?: unknown }> {
  const text = await r.text();
  const json = text.startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data: ")) ?? "data: {}").slice(6);
  return (JSON.parse(json) as { result?: { serverInfo?: { name?: unknown } } }).result?.serverInfo ?? {};
}

describe("given Cadence's server name", () => {
  it("answers initialize with the configured name, not a fixed one", async () => {
    const h = await harness(freshEnv());
    const r = await post(h, INITIALIZE);
    expect(r.status).toBe(200);
    expect((await serverInfo(r)).name).toBe("polyphony-test");
  });

  it("security: given no server name or an unfilled placeholder in staging, it serves nothing and answers 503", async () => {
    for (const name of [undefined, "", "{{mcp-server-name}}", "Polyphony Staging"]) {
      const h = await harness(freshEnv({}, { CADENCE_SERVER_NAME: name }));
      const r = await post(h, INITIALIZE);
      expect(r.status, String(name)).toBe(503);
    }
  });
});
