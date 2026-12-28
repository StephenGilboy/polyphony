// /draft/<secret> through the Worker (FUG-0019, D-463): one read through
// Cadence, and its answer.
import { describe, expect, it } from "vitest";
import { PAGE, POST, shown } from "./fixtures/draft.ts";
import { STAGING_MCP_URL } from "./fixtures/site.ts";
import { captured, envWith, get } from "./helpers.ts";

const SECRET = "Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9vYmFyYmE";
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

function world(answer: unknown, over: Record<string, unknown> = {}) {
  const asked: unknown[][] = [];
  const PUBLIC_CHAT = {
    readDraft: async (...args: unknown[]) => {
      asked.push(args);
      if (answer instanceof Error) throw answer;
      return bytes(answer);
    },
  };
  return { asked, env: envWith({ PUBLIC_CHAT, ...over }) };
}

describe("security: given a path beside /draft/", () => {
  it("then it is an ordinary 404, and nothing is asked", async () => {
    const { env, asked } = world(shown("post", POST));
    const unknown = await get("/no-such-page", { env });
    for (const path of ["/draft", "/drafts", `/Draft/${SECRET}`, `/draftx/${SECRET}`, `/x/draft/${SECRET}`]) {
      const r = await get(path, { env });
      expect(r.status, path).toBe(404);
      expect([...r.headers], path).toEqual([...unknown.headers]);
    }
    expect(asked).toEqual([]);
  });
});

describe("security: given a path under /draft/", () => {
  it.each([
    [shown("post", POST), 200, "shown"],
    [{ lockdown: "off", draft: "changed" }, 410, "changed"],
    [{ lockdown: "off", draft: "not_found" }, 404, "not_found"],
    [{ lockdown: "on" }, 503, "paused"],
    [new Error(`failed for ${SECRET}`), 503, "call_failed"],
  ])("then every answer is kept by nobody and says noindex, and the log holds neither the secret nor a word of the draft (%#)", async (answer, status, reason) => {
    const { env, asked } = world(answer);
    const { result, lines } = await captured(() => get(`/draft/${SECRET}`, { env, headers: { accept: "text/markdown" } }));
    expect(result.status).toBe(status);
    expect(result.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(result.headers.get("cache-control")).toBe("no-store, no-transform");
    expect(result.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(result.headers.get("referrer-policy")).toBe("no-referrer");
    expect(result.headers.get("content-security-policy")).toContain("script-src 'none'");
    expect(result.headers.get("retry-after")).toBe(status === 503 ? "30" : null);
    expect(await result.text()).not.toContain(SECRET);
    expect(asked).toEqual([[SECRET, 2_500, expect.any(String)]]);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ outcome: "draft_page", reason, status, request_id: asked[0]?.[2] });
    for (const t of [SECRET, "4821", "a-post", "The title"]) expect(lines[0]).not.toContain(t);
  });

  it.each([
    [shown("post", POST)],
    [shown("page", PAGE)],
    [{ lockdown: "off", draft: "changed" }],
    [{ lockdown: "off", draft: "not_found" }],
    [{ lockdown: "on" }],
  ])("then no answer has a search or preview tag, an address of its own or a data block, and a draft's name isn't in its head (%#)", async (answer) => {
    const r = await get(`/draft/${SECRET}`, { env: world(answer).env });
    expect(r.headers.get("link")).toBeNull();
    const html = await r.text();
    const head = /<head>[^]*<\/head>/.exec(html)?.[0] ?? "";
    expect(head).toContain("<title>Draft</title>");
    expect(html).not.toMatch(/name="description"|rel="canonical"|property="og:|name="twitter:|ld\+json/);
    for (const t of ["/draft/", SECRET, "The title", "The summary", "The page"]) expect(head).not.toContain(t);
  });

  it("then a cut, changed or overlong secret goes to Cadence as it stands, and gets a wrong one's page", async () => {
    const { env, asked } = world({ lockdown: "off", draft: "not_found" });
    const pages = new Set<string>();
    for (const s of [SECRET, SECRET.slice(1), `${SECRET}/`, "x".repeat(5_000), "%00", ""]) {
      const r = await get(`/draft/${s}`, { env });
      expect(r.status).toBe(404);
      pages.add(`${JSON.stringify([...r.headers])}${await r.text()}`);
    }
    expect(pages.size).toBe(1);
    expect(asked.map((a) => a[0])).toEqual([SECRET, SECRET.slice(1), `${SECRET}/`, "x".repeat(5_000), "%00", ""]);
  });

  it("then a binding without the read, or one that never answers, is a 503", async () => {
    expect((await get(`/draft/${SECRET}`, { env: world(null, { PUBLIC_CHAT: {} }).env })).status).toBe(503);
    expect((await get(`/draft/${SECRET}`, { env: world(null, { PUBLIC_CHAT: { readDraft: () => new Promise(() => undefined) } }).env })).status).toBe(503);
  });

  it("then HEAD answers the page's headers without its body, and nothing but a read is answered", async () => {
    const { env } = world(shown("post", POST));
    const head = await get(`/draft/${SECRET}`, { env, method: "HEAD" });
    expect([head.status, await head.text(), head.headers.get("cache-control")]).toEqual([200, "", "no-store, no-transform"]);
    expect((await get(`/draft/${SECRET}`, { env, method: "POST" })).status).toBe(405);
  });

  it("then plain HTTP is sent to the configured site's HTTPS, never the request's host, and nothing is asked", async () => {
    const { env, asked } = world(shown("post", POST));
    const r = await get(`/draft/${SECRET}`, { env, base: "http://crafted-host.example" });
    expect([r.status, r.headers.get("location"), r.headers.get("cache-control")]).toEqual([301, `${new URL(STAGING_MCP_URL).origin}/draft/${SECRET}`, "no-store"]);
    expect(asked).toEqual([]);
  });
});
