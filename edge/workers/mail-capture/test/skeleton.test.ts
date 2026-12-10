// INFRA-0007, first slice: until the store and reader exist, the Worker
// answers every request with the same fixed 404 and keeps nothing.
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

describe("security: given the mail capture Worker before its store exists", () => {
  it.each([
    ["GET", "/_mail-capture/take"],
    ["POST", "/_mail-capture/take"],
    ["GET", "/"],
  ])("answers %s %s with a fixed 404, no-store and nosniff", async (method, path) => {
    const worker = exports.default;
    if (worker === undefined) throw new Error("no default export");
    const res = await worker.fetch(new Request(`https://staging.example.test${path}`, { method }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
