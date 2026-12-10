// INFRA-0007: under every environment the Worker refuses anything but the
// take path with fixed answers, and without Access facts (local and
// production carry none) nobody reads, even with an assertion.
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

describe("security: given the deployed Worker's own environment", () => {
  it.each([
    ["GET", "/_mail-capture/take", 405],
    ["POST", "/", 404],
    ["GET", "/", 404],
  ])("answers %s %s with a fixed refusal, no-store and nosniff", async (method, path, status) => {
    const worker = exports.default;
    if (worker === undefined) throw new Error("no default export");
    const res = await worker.fetch(new Request(`https://staging.example.test${path}`, { method }));
    expect(res.status).toBe(status);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
  it("refuses a well-formed take without Access facts", async () => {
    const worker = exports.default;
    if (worker === undefined) throw new Error("no default export");
    const res = await worker.fetch(
      new Request("https://staging.example.test/_mail-capture/take", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-access-jwt-assertion": "x.y.z" },
        body: JSON.stringify({ since: Date.now() }),
      }),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
  });
});
