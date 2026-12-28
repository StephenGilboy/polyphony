// OVT-0016 PR 4a through the Worker, as env.staging configures it: the
// site's own picture shows the site config's name and host, whatever
// Lockdown, PAGES or Fugue say, and a site whose name can't be drawn names
// the picture in the repository.
import { describe, expect, it, vi } from "vitest";
import { PICTURE_LINE } from "../src/domain/head.ts";
import { envWith, get } from "./helpers.ts";

const ORIGIN = "https://staging.example.com";
const PICTURE = "/connect/assets/site-preview.png";
const PAGES = ["/", "/chat", "/privacy", "/terms"];
const REVALIDATE = "public, max-age=0, must-revalidate";
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

async function named(path: string, env: Record<string, unknown> = envWith()) {
  const head = (await (await get(path, { env })).text()).split("</head>")[0] ?? "";
  const meta = (p: string) => new RegExp(`<meta property="og:${p}" content="([^"]*)">`).exec(head)?.[1] ?? "";
  return { address: meta("image"), alt: meta("image:alt") };
}
async function sizeOf(r: Response) {
  const file = new DataView(await r.arrayBuffer());
  return [file.getUint32(0), file.getUint32(16), file.getUint32(20)];
}
const A_PICTURE = [0x89504e47, 1200, 630];

describe("given a site config", () => {
  it("then every page names one picture on the configured origin, which says the site's name, host and line, and answers as a PNG of the size the page gives", async () => {
    const all = await Promise.all(PAGES.map((p) => named(p)));
    expect(new Set(all.map((n) => JSON.stringify(n))).size).toBe(1);
    const { address = "", alt } = all[0] ?? {};
    expect(alt).toBe(`Example Site. staging.example.com. ${PICTURE_LINE}`);
    expect(address).toMatch(/^https:\/\/staging\.example\.com\/connect\/assets\/site-preview\.png\?v=[0-9a-f]{24}$/);
    const r = await get(address.slice(ORIGIN.length));
    expect([r.status, r.headers.get("content-type"), r.headers.get("cache-control")]).toEqual([200, "image/png", REVALIDATE]);
    expect(await sizeOf(r)).toEqual(A_PICTURE);
  });

  it("then it has an asset's headers, and the same bytes a second time, on another query and with no query", async () => {
    const [first, again, other] = [await get(PICTURE), await get(PICTURE), await get(`${PICTURE}?fbclid=1`)];
    const others = (r: Response) => [...r.headers].filter(([name]) => !["content-type", "etag"].includes(name));
    expect(others(first)).toEqual(others(await get("/connect/assets/tokens.css")));
    const files = await Promise.all([first, again, other].map(async (r) => new Uint8Array(await r.arrayBuffer())));
    expect(files[1]).toEqual(files[0]);
    expect(files[2]).toEqual(files[0]);
  });

  it("then HEAD has no body, a browser that has it gets 304, and another method is refused", async () => {
    const r = await get(PICTURE, { method: "HEAD" });
    const etag = r.headers.get("etag") ?? "";
    expect([r.status, r.body, etag]).toEqual([200, null, expect.stringMatching(/^"[0-9a-f]{24}"$/)]);
    const same = await get(PICTURE, { headers: { "if-none-match": `W/${etag}` } });
    expect([same.status, same.body, same.headers.get("cache-control")]).toEqual([304, null, REVALIDATE]);
    expect((await get(PICTURE, { headers: { "if-none-match": '"other"' } })).status).toBe(200);
    expect((await get(PICTURE, { method: "POST" })).status).toBe(405);
  });

  it("then a drawn picture is kept by the hash of what is on it, and a cache that fails only means drawing it again", async () => {
    const env = envWith({ SITE_NAME: "A Kept Site" });
    const drawn = new Uint8Array(await (await get(PICTURE, { env })).arrayBuffer());
    const cache = await caches.open("overture-pictures-staging");
    const address = `${ORIGIN}/pictures/${(await named("/", env)).address.split("?v=")[1]}`;
    await vi.waitFor(async () => expect(new Uint8Array((await (await cache.match(address))?.arrayBuffer()) ?? new ArrayBuffer())).toEqual(drawn));
    const kept = Uint8Array.of(1, 2, 3);
    await cache.put(address, new Response(kept, { headers: { "cache-control": "public, max-age=60" } }));
    expect(new Uint8Array(await (await get(PICTURE, { env })).arrayBuffer())).toEqual(kept);
    const broken = vi.spyOn(caches, "open").mockRejectedValue(new Error("no cache"));
    try {
      expect(new Uint8Array(await (await get(PICTURE, { env })).arrayBuffer())).toEqual(drawn);
    } finally {
      broken.mockRestore();
    }
  });

  it("then another name or host is another picture at another address, and neither shows the first's", async () => {
    const first = await named("/");
    const renamed = await named("/", envWith({ SITE_NAME: "Another Site" }));
    const moved = await named("/", envWith({ MCP_URL: "https://elsewhere.example/mcp" }));
    expect(renamed.alt).toBe(`Another Site. staging.example.com. ${PICTURE_LINE}`);
    expect(moved.alt).toBe(`Example Site. elsewhere.example. ${PICTURE_LINE}`);
    expect(new Set([first, renamed, moved].map((n) => n.address.split("?v=")[1])).size).toBe(3);
    const [a, b] = await Promise.all([get(PICTURE), get(PICTURE, { env: envWith({ SITE_NAME: "Another Site" }) })].map(async (r) => new Uint8Array(await (await r).arrayBuffer())));
    expect(a).not.toEqual(b);
  });

  it("then a host too long for its line is left out, and the picture still answers", async () => {
    const env = envWith({ MCP_URL: `https://${"h".repeat(40)}.example/mcp` });
    expect((await named("/", env)).alt).toBe(`Example Site. ${PICTURE_LINE}`);
    expect(await sizeOf(await get(PICTURE, { env }))).toEqual(A_PICTURE);
  });

  it("then the shell's own file still answers beside it, as another picture", async () => {
    const [own, shell] = [await get(PICTURE), await get("/connect/assets/preview.png")];
    expect([own.status, shell.status]).toEqual([200, 200]);
    expect(new Uint8Array(await own.arrayBuffer())).not.toEqual(new Uint8Array(await shell.arrayBuffer()));
  });
});

describe("given Lockdown, PAGES off or Fugue away", () => {
  const never = () => {
    throw new Error("the picture asked Cadence");
  };
  const silent = { readSource: never, readPage: never, readDraft: never };
  const states: Record<string, Record<string, unknown>> = {
    "Lockdown on": { PAGES: "on", PUBLIC_CHAT: { readSource: () => bytes({ lockdown: "on" }) } },
    "Lockdown unknown": { PAGES: "on", PUBLIC_CHAT: { readSource: () => bytes({ lockdown: "unknown" }) } },
    "Fugue away": { PAGES: "on", PUBLIC_CHAT: { readSource: () => Promise.reject(new Error("down")) } },
    "PAGES off": { PAGES: "" },
  };

  it.each(Object.entries(states))("then with %s the page names the picture as ever, and it answers without asking Cadence for anything", async (_name, over) => {
    expect(await named("/", envWith(over))).toEqual(await named("/privacy"));
    const r = await get(PICTURE, { env: envWith({ ...over, PUBLIC_CHAT: silent }) });
    expect([r.status, r.headers.get("cache-control")]).toEqual([200, REVALIDATE]);
    expect(await sizeOf(r)).toEqual(A_PICTURE);
  });
});

describe("given a site name the letters can't draw", () => {
  it("then every page names the picture without a name, and the site's own address is the ordinary 404", async () => {
    const env = envWith({ SITE_NAME: "Пример" });
    for (const path of PAGES) expect(await named(path, env), path).toEqual({ address: expect.stringMatching(/^https:\/\/staging\.example\.com\/connect\/assets\/preview\.png\?v=[\w-]{12}$/), alt: PICTURE_LINE });
    const [r, none] = [await get(PICTURE, { env }), await get("/nothing-here", { env })];
    expect([r.status, await r.text(), [...r.headers]]).toEqual([404, await none.text(), [...none.headers]]);
  });
});

describe("given no usable site config", () => {
  it("then the picture is the site's 503, kept by nobody", async () => {
    const r = await get(PICTURE, { env: envWith({ SITE_NAME: undefined }) });
    expect([r.status, r.headers.get("cache-control"), r.headers.get("retry-after")]).toEqual([503, "no-store", null]);
  });
});

describe("security: given a crafted request or a hostile name", () => {
  it("then the picture is the config's, whatever host the request names", async () => {
    const crafted = await get(`${PICTURE}?v=other&title=Evil`, { base: "https://evil.example", headers: { "x-forwarded-host": "evil.example" } });
    expect(new Uint8Array(await crafted.arrayBuffer())).toEqual(new Uint8Array(await (await get(PICTURE)).arrayBuffer()));
  });

  it("then a name with markup stays text in the tag that says it", async () => {
    expect((await named("/", envWith({ SITE_NAME: '"><script>alert(1)</script>' }))).alt).toMatch(/^&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;\. /);
  });
});
