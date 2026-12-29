// Routing (security 1 and the asset line): exact, case-sensitive matches on
// Overture's own paths; everything else is 404.
import { describe, expect, it } from "vitest";
import { ASSET_NAMES, route } from "../../src/domain/routes.ts";
import { OWNED_PATHS, namedIn } from "../fixtures/owned.ts";

const ORIGIN = "https://example.com";
const at = (path: string, method = "GET", scheme = "https:") => {
  const u = new URL(`${scheme}//crafted.example${path}`);
  return route(method, u, ORIGIN);
};

describe("given a request on https", () => {
  it("then / is the Home page and /index.md its Markdown twin (D-260)", () => {
    expect(at("/")).toEqual({ kind: "home" });
    expect(at("/index.md")).toEqual({ kind: "home-twin" });
    expect(at("/?utm=x")).toEqual({ kind: "home" });
  });

  it("then /privacy is the privacy notice and /privacy.md its Markdown twin (OVT-0009)", () => {
    expect(at("/privacy")).toEqual({ kind: "privacy" });
    expect(at("/privacy.md")).toEqual({ kind: "privacy-twin" });
    expect(at("/privacy", "HEAD")).toEqual({ kind: "privacy" });
    expect(at("/privacy.md", "GET", "http:")).toEqual({ kind: "redirect", location: "https://example.com/privacy.md" });
  });

  it("then /terms is the terms of use and /terms.md their Markdown twin (OVT-0009)", () => {
    expect(at("/terms")).toEqual({ kind: "terms" });
    expect(at("/terms.md")).toEqual({ kind: "terms-twin" });
    expect(at("/terms", "HEAD")).toEqual({ kind: "terms" });
    expect(at("/terms", "POST")).toEqual({ kind: "method-not-allowed" });
  });

  it("then /robots.txt is the crawlers' rules, on GET and HEAD only (FU-909)", () => {
    expect(at("/robots.txt")).toEqual({ kind: "robots" });
    expect(at("/robots.txt", "HEAD")).toEqual({ kind: "robots" });
    expect(at("/robots.txt", "POST")).toEqual({ kind: "method-not-allowed" });
    expect(at("/robots.txt", "GET", "http:")).toEqual({ kind: "redirect", location: "https://example.com/robots.txt" });
  });

  it("then each manifest asset is served by name", () => {
    expect(ASSET_NAMES).toEqual(["tokens.css", "overture.css", "accent.js", "page.js", "chat.js", "favicon.svg", "preview.png"]);
    for (const name of ASSET_NAMES) expect(at(`/connect/assets/${name}`)).toEqual({ kind: "asset", name });
  });

  it("then the site's own picture has a route of its own, not a file's (OVT-0016)", () => {
    expect(at("/connect/assets/site-preview.png?v=1")).toEqual({ kind: "site-picture" });
    expect(at("/connect/assets/site-preview.png", "POST")).toEqual({ kind: "method-not-allowed" });
    for (const p of ["/connect/assets/site-preview", "/connect/assets/Site-preview.png", "/site-preview.png"]) expect(at(p), p).toEqual({ kind: "not-found" });
  });

  it("then HEAD follows the route, and other methods answer 405", () => {
    expect(at("/", "HEAD")).toEqual({ kind: "home" });
    expect(at("/connect/assets/tokens.css", "HEAD")).toEqual({ kind: "asset", name: "tokens.css" });
    for (const m of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS", "TRACE"]) {
      expect(at("/", m)).toEqual({ kind: "method-not-allowed" });
      expect(at("/index.md", m)).toEqual({ kind: "method-not-allowed" });
    }
  });
});

// FU-945: a page with no row would be served on both hosts (D-425), and no live check would ask for it.
describe("security: given a path Overture owns", () => {
  it.each(OWNED_PATHS)("%s has a named row in the route table, on staging at least", (path) => {
    expect(route("GET", new URL(path, ORIGIN), ORIGIN).kind).not.toBe("not-found");
    expect(namedIn("staging", path), `${path} needs a row in ROUTE_TABLE (testkit's environments.ts)`).toBe(true);
  });
});

describe("security: given a path Overture doesn't own", () => {
  it.each([
    "/chatter",
    "/connect",
    "/connectx",
    "/connect/",
    "/connect/assets/",
    "/connect/assets",
    "/%2F",
    "//",
    "/INDEX.md",
    "/index.html",
    "/index.md/",
    "/privacy/",
    "/Privacy",
    "/privacy.html",
    "/privacy.md/",
    "/privacy%2Emd",
    "/terms/",
    "/Terms",
    "/terms.html",
    "/Connect/assets/tokens.css",
    "/connect/assets/TOKENS.css",
    "/connect/assets/../wrangler.jsonc",
    "/connect/assets/%2e%2e/%2e%2e/wrangler.jsonc",
    "/connect/assets/x.map",
    "/connect/assets/tokens.css.map",
    "/connect/assets/tokens.css/",
    "/connect/assets/sub/tokens.css",
    "/connect/assets/%74okens.css",
    "/connect/assets/tokens.css%00",
    "/llms.txt",
    "/robots.txt/",
    "/Robots.txt",
    "/robots.txt.md",
    "/robots%2Etxt",
    "/.well-known/ai-catalog.json",
    "/src/index.ts",
    "/wrangler.jsonc",
  ])("%s answers 404, whatever the method", (path) => {
    for (const m of ["GET", "HEAD", "POST", "OPTIONS"]) expect(at(path, m), `${m} ${path}`).toEqual({ kind: "not-found" });
    expect(at(path, "GET", "http:")).toEqual({ kind: "not-found" });
  });
});

describe("security: given dot segments, plain or encoded", () => {
  it("then the URL parser resolves them before routing, so they reach only what their resolved path names", () => {
    // WHATWG URL resolves "..", "%2e%2e" and "%2E." alike; nothing is decoded twice.
    expect(at("/%2e%2e/")).toEqual({ kind: "home" });
    expect(at("/connect/assets/x/../page.js")).toEqual({ kind: "asset", name: "page.js" });
    expect(at("/connect/assets/%2E%2E/assets/tokens.css")).toEqual({ kind: "asset", name: "tokens.css" });
    expect(at("/connect/assets/%2e%2e/%2e%2e/%2e%2e/etc/passwd")).toEqual({ kind: "not-found" });
  });
});

describe("given a plain-HTTP request (D-44)", () => {
  it("then GET and HEAD on an owned path redirect to the configured origin, path and query kept", () => {
    expect(at("/?a=1&b=%20", "GET", "http:")).toEqual({ kind: "redirect", location: "https://example.com/?a=1&b=%20" });
    expect(at("/index.md", "HEAD", "http:")).toEqual({ kind: "redirect", location: "https://example.com/index.md" });
    expect(at("/connect/assets/page.js", "GET", "http:")).toEqual({ kind: "redirect", location: "https://example.com/connect/assets/page.js" });
  });

  it("then any other method is refused, never redirected", () => {
    for (const m of ["POST", "PUT", "OPTIONS"]) expect(at("/", m, "http:")).toEqual({ kind: "method-not-allowed" });
  });

  it("security: then the Location comes from the configured origin, never the request's host", () => {
    const r = route("GET", new URL("http://attacker.example/"), ORIGIN);
    expect(r).toEqual({ kind: "redirect", location: "https://example.com/" });
  });
});

describe("given a chat path (OVT-0005)", () => {
  it("then /chat/turn is the chat's turn route for any method, which its own gate then checks (OVT-0005 PR 2)", () => {
    for (const m of ["POST", "GET"]) expect(at("/chat/turn", m, "https:")).toEqual({ kind: "chat", name: "turn" });
  });

  it("then /chat/session is the chat's session route for any method or scheme, which its own gate then checks", () => {
    for (const m of ["POST", "GET", "PUT"]) for (const scheme of ["https:", "http:"]) expect(at("/chat/session", m, scheme)).toEqual({ kind: "chat", name: "session" });
  });

  it.each(["/chat/", "/chat/session/", "/chat/Session", "/chat/sessions", "/chat/turn/", "/chat/Turn", "/chat/toString", "/chat/__proto__"])("security: then %s isn't a chat route (POST /chat is the page's, which refuses it: OVT-0006)", (path) => {
    expect(at(path, "POST")).toEqual({ kind: "not-found" });
  });
});

describe("given the chat page (OVT-0006)", () => {
  it("then GET and HEAD /chat are the chat page, with no Markdown twin, and anything else on it is refused", () => {
    expect(at("/chat")).toEqual({ kind: "chat-page" });
    expect(at("/chat", "HEAD")).toEqual({ kind: "chat-page" });
    expect(at("/chat?x=1")).toEqual({ kind: "chat-page" });
    expect(at("/chat", "POST")).toEqual({ kind: "method-not-allowed" });
    expect(at("/chat", "GET", "http:")).toEqual({ kind: "redirect", location: "https://example.com/chat" });
    for (const p of ["/chat.md", "/chat/", "/Chat", "/chat/page"]) expect(at(p), p).toEqual({ kind: "not-found" });
    expect(at("/chat/turn", "POST")).toEqual({ kind: "chat", name: "turn" });
  });
});

describe("given a Page's address (OVT-0011, D-383)", () => {
  it("then /pages/<slug> is that Page and /pages/<slug>.md its Markdown twin", () => {
    expect(at("/pages/how-it-works")).toEqual({ kind: "page", slug: "how-it-works" });
    expect(at("/pages/how-it-works.md", "HEAD")).toEqual({ kind: "page-twin", slug: "how-it-works" });
    expect(at("/pages/md?x=1")).toEqual({ kind: "page", slug: "md" });
    expect(at("/pages/a", "POST")).toEqual({ kind: "method-not-allowed" });
    expect(at("/pages/a", "GET", "http:")).toEqual({ kind: "redirect", location: "https://example.com/pages/a" });
  });

  it("then /pages/<slug>.png is its picture (OVT-0016)", () => {
    expect(at("/pages/how-it-works.png?v=1")).toEqual({ kind: "page-picture", slug: "how-it-works" });
    expect(at("/pages/png", "HEAD")).toEqual({ kind: "page", slug: "png" });
    expect(at("/pages/a.png", "POST")).toEqual({ kind: "method-not-allowed" });
    expect(at("/pages/a.png", "GET", "http:")).toEqual({ kind: "redirect", location: "https://example.com/pages/a.png" });
  });

  it.each(["/pages", "/pages/", "/pages/.md", "/pages/.png", "/pages/a.PNG", "/pages/a.png.png", "/pages/a.png.md", "/pages/a.md.png", "/pages/a.jpg", "/pages/A", "/pages/a.html", "/pages/a.md.md", "/pages/a.MD", "/pages/a/b", "/pages/a%2Fb", "/pages/%61", "/pages/a/", "/Pages/a", "/pages//a", "/pages/a_b", "/pagesa"])("security: then %s names none, whatever the method", (path) => {
    for (const m of ["GET", "POST"]) expect(at(path, m), m).toEqual({ kind: "not-found" });
    expect(at(path, "GET", "http:")).toEqual({ kind: "not-found" });
  });
});

// FUG-0019 (D-463)
describe("security: given a path under /draft/", () => {
  const secret = "A".repeat(43);
  const url = (path: string, scheme = "https:") => new URL(`${scheme}//crafted.example${path}`);

  it("then all that follows is the secret, as it stands, and only a read is answered", () => {
    for (const rest of [secret, "", "a", `${secret}/`, "%41", "a/b", `${secret}.md`]) expect(route("GET", url(`/draft/${rest}`), ORIGIN)).toEqual({ kind: "draft", secret: rest });
    expect(route("POST", url(`/draft/${secret}`), ORIGIN)).toEqual({ kind: "method-not-allowed" });
    expect(route("GET", url(`/draft/${secret}`, "http:"), ORIGIN)).toEqual({ kind: "redirect", location: `${ORIGIN}/draft/${secret}` });
    for (const path of ["/draft", "/drafts", "/Draft/a", "/draftx"]) expect(route("GET", url(path), ORIGIN)).toEqual({ kind: "not-found" });
  });
});

// FUG-0010 (D-438)
describe("given the reading pages' addresses", () => {
  const url = (path: string, scheme = "https:") => new URL(`${scheme}//crafted.example${path}`);
  const open = (path: string, method = "GET", scheme = "https:") => route(method, url(path, scheme), ORIGIN, true);

  it("then with the reading pages open /posts/<slug> is that Post and .md its twin", () => {
    expect(open("/posts/a-first-post")).toEqual({ kind: "post", slug: "a-first-post" });
    expect(open("/posts/a-first-post.md?x=1", "HEAD")).toEqual({ kind: "post-twin", slug: "a-first-post" });
    expect(open("/posts/a", "POST")).toEqual({ kind: "method-not-allowed" });
    expect(open("/posts/a", "GET", "http:")).toEqual({ kind: "redirect", location: "https://example.com/posts/a" });
    expect(open("/pages/a")).toEqual({ kind: "page", slug: "a" });
  });

  it("then /posts/<slug>.png is its picture, and while they are closed there is none (OVT-0016)", () => {
    expect(open("/posts/a.png?v=1", "HEAD")).toEqual({ kind: "post-picture", slug: "a" });
    expect(open("/posts.png")).toEqual({ kind: "not-found" });
    expect(route("GET", url("/posts/a.png"), ORIGIN, false)).toEqual({ kind: "not-found" });
  });

  it("then /posts is the list and /posts.md its twin", () => {
    expect(open("/posts")).toEqual({ kind: "posts" });
    expect(open("/posts.md?x=1", "HEAD")).toEqual({ kind: "posts-twin" });
    expect(open("/posts", "POST")).toEqual({ kind: "method-not-allowed" });
    expect(open("/posts", "GET", "http:")).toEqual({ kind: "redirect", location: "https://example.com/posts" });
  });

  it("then /feed.xml and /feed.json are the feeds, with no twin", () => {
    expect(open("/feed.xml")).toEqual({ kind: "feed", feed: "atom" });
    expect(open("/feed.json?x=1", "HEAD")).toEqual({ kind: "feed", feed: "json" });
    expect(open("/feed.xml", "POST")).toEqual({ kind: "method-not-allowed" });
    expect(open("/feed.json", "GET", "http:")).toEqual({ kind: "redirect", location: "https://example.com/feed.json" });
  });

  it.each(["/feed", "/feed/", "/feed.xml/", "/feed.xml.md", "/feed.md", "/Feed.xml", "/feed.XML", "/feed%2Exml", "/feeds.json", "/feed.jsonx", "/posts/", "/Posts", "/posts.html", "/posts.md.md", "/posts.MD", "/posts/.md", "/posts/A", "/posts/a.html", "/posts/a.md.md", "/posts/a/b", "/posts/%61", "/posts/a/", "/Posts/a", "/posts//a", "/posts/a_b", "/postsa"])("security: then %s names none, whatever the method", (path) => {
    for (const m of ["GET", "POST"]) expect(open(path, m), m).toEqual({ kind: "not-found" });
    expect(open(path, "GET", "http:")).toEqual({ kind: "not-found" });
  });

  it("security: then as deployed none of it is a route, so none has a row yet (PR 4)", () => {
    for (const path of ["/posts", "/posts.md", "/posts/a-first-post", "/posts/a-first-post.md", "/feed.xml", "/feed.json"]) for (const m of ["GET", "POST"]) expect(at(path, m), m).toEqual({ kind: "not-found" });
  });
});
