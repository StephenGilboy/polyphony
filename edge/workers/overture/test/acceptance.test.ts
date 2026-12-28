// OVT-0001 acceptance, in the Workers runtime (the "staging" project): the
// Worker as env.staging configures it, with staging's sample site config
// bound as the deploy would fill it.
import { ASSET_MANIFEST } from "@polyphony/site-shell";
import { describe, expect, it } from "vitest";
import { CHAT_CSP, CSP } from "../src/domain/headers.ts";
import { ROBOTS_TEXT } from "../src/domain/robots.ts";
import { ASSET_NAMES } from "../src/domain/routes.ts";
import { LOCAL_MCP_URL, STAGING_MCP_URL } from "./fixtures/site.ts";
import { SECURITY_HEADERS, captured, envWith, get } from "./helpers.ts";

const MARKDOWN = { headers: { accept: "text/markdown" } };

describe("given a visitor or an agent on /", () => {
  it("then a browser gets the Home page as HTML, varying on Accept", async () => {
    const r = await get("/", { headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" } });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(r.headers.get("vary")).toBe("Accept");
    const body = await r.text();
    expect(body).toMatch(/^<!DOCTYPE html>/);
    expect(body).toContain("<h2 id=\"connect\">Connect your AI app</h2>");
  });

  it("then Accept text/markdown and /index.md both get the Markdown twin, varying on Accept, from the same model", async () => {
    const negotiated = await get("/", MARKDOWN);
    const twin = await get("/index.md");
    for (const r of [negotiated, twin]) {
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
      expect(r.headers.get("vary")).toBe("Accept");
    }
    const md = await twin.text();
    expect(await negotiated.text()).toBe(md);
    expect(md).toMatch(/^# Example Site\n/);
    expect(md).toContain(STAGING_MCP_URL);
  });

  it("then staging shows staging's MCP URL, from its environment config, never local's", async () => {
    const html = await (await get("/")).text();
    expect(html).toContain(STAGING_MCP_URL);
    expect(html).not.toContain(LOCAL_MCP_URL);
    expect(html).toContain('href="https://example.com/blog"');
  });

  it("then the page links its stylesheets and scripts at /connect/assets/ with the manifest's SRI hashes", async () => {
    const html = await (await get("/")).text();
    expect(html).toContain(`<link rel="stylesheet" href="/connect/assets/tokens.css" integrity="${ASSET_MANIFEST.files["tokens.css"]}">`);
    expect(html).toContain(`<link rel="stylesheet" href="/connect/assets/overture.css" integrity="${ASSET_MANIFEST.files["overture.css"]}">`);
    expect(html).toContain(`src="/connect/assets/accent.js" integrity="${ASSET_MANIFEST.files["accent.js"]}"`);
    expect(html).toContain(`src="/connect/assets/page.js" integrity="${ASSET_MANIFEST.files["page.js"]}"`);
  });
});

describe("given a browser tab showing one of Overture's pages (FU-927)", () => {
  it.each(["/", "/privacy", "/terms", "/chat"])("then %s names its favicon, the file it names is served, and the page's CSP lets the browser load it from this site only", async (path) => {
    const r = await get(path);
    const icons = [...(await r.text()).matchAll(/<link rel="icon" href="([^"]+)"/g)].map((m) => m[1] ?? "");
    expect(icons).toEqual(["/connect/assets/favicon.svg"]);
    for (const icon of icons) expect((await get(icon)).status, icon).toBe(200);
    expect(r.headers.get("content-security-policy")).toContain("img-src 'self';");
  });

  it("security: then the SVG icon holds shapes only: no script, no style, no event handler and no reference to anything else", async () => {
    const svg = await (await get("/connect/assets/favicon.svg")).text();
    expect([...new Set([...svg.matchAll(/<([^\s/>]+)/g)].map((m) => m[1]))].sort()).toEqual(["path", "svg"]);
    expect([...new Set([...svg.matchAll(/\s([\w:-]+)=/g)].map((m) => m[1]))].sort()).toEqual(["d", "fill", "shape-rendering", "viewBox", "xmlns"]);
    expect(svg.replace('xmlns="http://www.w3.org/2000/svg"', "")).not.toMatch(/url\(|https?:|data:/);
  });
});

describe("given PAGES, which switches composed pages on (OVT-0010)", () => {
  it("then absent, empty or malformed, / and its twin answer the same bytes and headers, and only a malformed one is logged, once, without its value", async () => {
    const answers = async (env: Record<string, unknown>) =>
      Promise.all(["/", "/index.md"].map(async (path) => { const r = await get(path, { env }); return { status: r.status, headers: [...r.headers], body: await r.text() }; }));
    const absent = await captured(() => answers(envWith({ PAGES: undefined })));
    expect(absent.lines).toEqual([]);
    expect(absent.result.map((a) => a.status)).toEqual([200, 200]);
    const empty = await captured(() => answers(envWith({ PAGES: "" })));
    expect(empty).toEqual(absent);
    const malformed = await captured(() => answers(envWith({ PAGES: '{"page_deadline_ms":"soon"}' })));
    expect(malformed.result).toEqual(absent.result);
    expect(malformed.lines).toHaveLength(1);
    expect(malformed.lines[0]).toContain("config:PAGES");
    expect(malformed.lines[0]).not.toContain("soon");
  });
});

describe("given SITE_NUMBERS, which the deploy fills (OVT-0011)", () => {
  it("then a malformed one changes nothing on the page and is logged, once, without its value", async () => {
    const plain = await (await get("/")).text();
    const malformed = await captured(async () => { const env = envWith({ SITE_NUMBERS: '{"stars":"many"}' }); await get("/", { env }); return (await get("/", { env })).text(); });
    expect(malformed.result).toBe(plain);
    expect(malformed.lines).toHaveLength(1);
    expect(malformed.lines[0]).toContain("config:SITE_NUMBERS");
    expect(malformed.lines[0]).not.toContain("many");
  });
});

describe("given the stable asset paths (acceptance 10; D-87, D-261)", () => {
  it("then each is served from the assets binding, its bytes hashing to the manifest, with its type and the security headers", async () => {
    const types: Record<string, RegExp> = { css: /^text\/css/, js: /^(text|application)\/javascript/, svg: /^image\/svg\+xml$/, png: /^image\/png$/ };
    for (const name of ASSET_NAMES) {
      const r = await get(`/connect/assets/${name}`);
      expect(r.status, name).toBe(200);
      expect(r.headers.get("content-type")).toMatch(types[name.split(".").pop() ?? ""] ?? /^$/);
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-384", await r.arrayBuffer()));
      expect(`sha384-${btoa(String.fromCharCode(...digest))}`).toBe(ASSET_MANIFEST.files[name]);
      for (const h of SECURITY_HEADERS) expect(r.headers.get(h), `${name} ${h}`).not.toBeNull();
      expect(r.headers.get("vary")).toBeNull();
    }
  });

  it("then a matching If-None-Match answers 304 with the same headers (acceptance 6)", async () => {
    const first = await get("/connect/assets/tokens.css");
    const etag = first.headers.get("etag");
    expect(etag).not.toBeNull();
    const again = await get("/connect/assets/tokens.css", { headers: { "if-none-match": etag ?? "" } });
    expect(again.status).toBe(304);
    for (const h of [...SECURITY_HEADERS, "strict-transport-security"]) expect(again.headers.get(h), h).toBe(first.headers.get(h));
    expect(await again.text()).toBe("");
  });
});

describe("given a visitor or an agent on /privacy (OVT-0009)", () => {
  it("then a browser gets the privacy notice as HTML listing the components live here, and the Home page links to it", async () => {
    const r = await get("/privacy");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(r.headers.get("vary")).toBe("Accept");
    const body = await r.text();
    expect(body).toContain("<h1>Privacy notice</h1>");
    expect(body).toContain("Sign-in and connections (Fermata)");
    expect(body).not.toContain("(Tonic)");
    expect(await (await get("/")).text()).toContain('<a href="/privacy">Privacy notice</a>');
  });

  it("then Accept text/markdown and /privacy.md both get the same Markdown twin", async () => {
    const negotiated = await get("/privacy", MARKDOWN);
    const twin = await get("/privacy.md");
    for (const r of [negotiated, twin]) {
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    }
    const md = await twin.text();
    expect(await negotiated.text()).toBe(md);
    expect(md).toMatch(/^# Privacy notice\n/);
  });

  it("then a site config without the privacy keys serves nothing, naming no value", async () => {
    const r = await get("/privacy", { env: envWith({ LIVE_COMPONENTS: undefined, CONTACT_HREF: "http://example.com/contact" }) });
    expect(r.status).toBe(503);
  });
});

describe("given a visitor or an agent on /terms (OVT-0009)", () => {
  it("then a browser gets the terms as HTML with the configured licence, and every page links them", async () => {
    const r = await get("/terms");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const body = await r.text();
    expect(body).toContain("<h1>Terms of use</h1>");
    expect(body).toContain("licensed by Example Owner under Example licence.");
    for (const path of ["/", "/privacy"]) expect(await (await get(path)).text(), path).toContain('<a href="/terms">Terms of use</a>');
  });

  it("then Accept text/markdown and /terms.md both get the same Markdown twin", async () => {
    const md = await (await get("/terms.md")).text();
    expect(await (await get("/terms", MARKDOWN)).text()).toBe(md);
    expect(md).toMatch(/^# Terms of use\n/);
  });
});

describe("given a crawler on /robots.txt (FU-909)", () => {
  it("then it gets the rules as plain text, and HEAD the same with no body", async () => {
    const r = await get("/robots.txt");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await r.text()).toBe(ROBOTS_TEXT);
    const head = await get("/robots.txt", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  // A crawler reads a 5xx here as "stay away from the whole site" (RFC 9309), so nothing that can fail is asked.
  it("then the same bytes come back with no binding and no site config at all, so Lockdown, Cadence or Fugue being away changes nothing", async () => {
    const { result: r } = await captured(() => get("/robots.txt", { env: {} }));
    expect(r.status).toBe(200);
    expect(await r.text()).toBe(ROBOTS_TEXT);
    for (const h of SECURITY_HEADERS) expect(r.headers.get(h), h).not.toBeNull();
  });

  it("then with composed pages on and Cadence failing, the same bytes come back and Cadence is never asked", async () => {
    let asked = 0;
    const PUBLIC_CHAT = new Proxy({}, { get: () => () => { asked += 1; throw new Error("away"); } });
    const r = await get("/robots.txt", { env: envWith({ PUBLIC_CHAT, PAGES: "{}" }) });
    expect(r.status).toBe(200);
    expect(await r.text()).toBe(ROBOTS_TEXT);
    expect(asked).toBe(0);
  });
});

describe("given the chat's script (OVT-0006)", () => {
  it("then /connect/assets/chat.js is served as JavaScript, the bytes its manifest hash names", async () => {
    const r = await get("/connect/assets/chat.js");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    const bytes = new Uint8Array(await r.arrayBuffer());
    const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-384", bytes))));
    expect(`sha384-${hash}`).toBe(ASSET_MANIFEST.files["chat.js"]);
  });
});

describe("given every response kind (acceptance 6; D-262)", () => {
  const kinds: [string, () => Promise<Response>, number][] = [
    ["page", () => get("/"), 200],
    ["twin", () => get("/index.md"), 200],
    ["privacy page", () => get("/privacy"), 200],
    ["privacy twin", () => get("/privacy.md"), 200],
    ["terms page", () => get("/terms"), 200],
    ["terms twin", () => get("/terms.md"), 200],
    ["robots.txt", () => get("/robots.txt"), 200],
    ["asset", () => get("/connect/assets/page.js"), 200],
    ["404", () => get("/nope"), 404],
    ["405", () => get("/", { method: "POST" }), 405],
    ["redirect", () => get("/", { base: "http://crafted-host.example" }), 301],
  ];
  it.each(kinds)("then a %s carries the one module's headers and HSTS by default", async (_, f, status) => {
    const r = await f();
    expect(r.status).toBe(status);
    expect(r.headers.get("content-security-policy")).toBe(CSP);
    for (const h of SECURITY_HEADERS) expect(r.headers.get(h), h).not.toBeNull();
    expect(r.headers.get("strict-transport-security")).toBe("max-age=31536000");
  });

  it("then with HSTS off in the site config, no response sends it", async () => {
    const env = envWith({ HSTS: "off" });
    for (const path of ["/", "/index.md", "/connect/assets/tokens.css", "/nope"]) {
      const r = await get(path, { env });
      expect(r.headers.get("strict-transport-security"), path).toBeNull();
      expect(r.headers.get("content-security-policy")).toBe(CSP);
    }
  });
});

describe("given methods (D-44)", () => {
  it("then HEAD answers as GET without a body", async () => {
    const getR = await get("/");
    const head = await get("/", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    for (const h of ["content-type", "vary", ...SECURITY_HEADERS]) expect(head.headers.get(h), h).toBe(getR.headers.get(h));
    const asset = await get("/connect/assets/tokens.css", { method: "HEAD" });
    expect(asset.status).toBe(200);
    expect(await asset.text()).toBe("");
  });

  it("then OPTIONS, POST and other methods answer 405 with Allow: GET, HEAD", async () => {
    for (const method of ["OPTIONS", "POST", "PUT", "DELETE", "PATCH"]) {
      const r = await get("/", { method, ...(method === "POST" || method === "PUT" || method === "PATCH" ? { body: "x" } : {}) });
      expect(r.status, method).toBe(405);
      expect(r.headers.get("allow")).toBe("GET, HEAD");
    }
  });

  it("then a plain-HTTP GET or HEAD answers 301 to the same path and query on the configured https origin", async () => {
    for (const method of ["GET", "HEAD"]) {
      const r = await get("/index.md?x=1", { method, base: "http://crafted-host.example" });
      expect(r.status).toBe(301);
      expect(r.headers.get("location")).toBe("https://staging.example.com/index.md?x=1");
    }
    const post = await get("/", { method: "POST", body: "x", base: "http://crafted-host.example" });
    expect(post.status).toBe(405);
  });
});

describe("given staging with no chat config deployed (OVT-0006, OVT-0007)", () => {
  it("then /chat answers 200 saying the chat isn't available, with the chat page's CSP and no question box", async () => {
    const r = await get("/chat", { env: envWith({ CHAT: undefined }) });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toBe(CHAT_CSP);
    const body = await r.text();
    expect(body).toContain("The chat isn&#39;t available right now.");
    expect(body).not.toContain("<textarea");
  });
});
