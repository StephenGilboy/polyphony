// A Post's page served (FUG-0010, D-438, D-402): the plan's status table, row
// by row, for the page and its twin, over reading.ts's Cadence; and
// the page through the Worker's handler with its routes open, and closed.
import { describe, expect, it } from "vitest";
import { copyStore } from "../../src/shell/pages/copies.ts";
import { servePost } from "../../src/shell/pages/post.ts";
import { NOW, pageInput } from "../fixtures/compose.ts";
import { SAMPLE_POST, latest, paragraph, post, readPost } from "../fixtures/fugue.ts";
import { COPIES, type Got, PAGES, type Reading, TABLE, answering, deploy, expected, failed, found, keyOf as keyAt, lastOrigin, refused, shown, visit, world as worldOf } from "./reading.ts";

const [CANT, GENERAL, SUMMARY] = ["This post can", "Some parts of this page may be missing right now.", "What this place is for."];
const SLUG = "a-first-post";
const keyOf = (slug: string) => keyAt("fugue.read", { slug });
const serving = (slug: string): Reading["serve"] => (chat, asked, log, deps) => servePost(chat, { ...asked, slug, ownerName: "Example Owner", frame: pageInput({}) }, log, deps);
const world = () => worldOf({ kind: "fugue.read", args: { slug: SLUG }, good: found(SAMPLE_POST), serve: serving(SLUG) });

describe("given every answer, every Copy and every state (the plan's status table)", () => {
  it.each(TABLE)("then with the read %s and the Copy %s the page and its twin answer as the table says", async (what, copy) => {
    for (const state of ["Online", "Degraded", "Disabled"] as const)
      for (const format of ["html", "markdown"] as const) {
        const w = world();
        w.state = state;
        answering(w, what);
        const age = COPIES[copy];
        if (age !== null) await w.keep(age);
        const got = await w.ask(format);
        const want = expected(what, state, copy);
        const why = JSON.stringify({ state, format });
        const shown = want.shows === "subject" || want.shows === "copy";
        expect(got.status, why).toBe(want.status);
        expect(got.body.includes(SUMMARY), why).toBe(shown);
        expect(got.body.includes("As of "), why).toBe(want.shows === "copy");
        expect(got.body.includes(CANT), why).toBe(want.shows === "line");
        expect(got.body.includes(GENERAL), why).toBe(want.shows === "general");
        if (want.status === 404) continue;
        expect(got.body, why).toContain("https://example.com/mcp");
        expect(got.headers["retry-after"], why).toBe(want.status === 503 ? "45" : undefined);
        expect(got.headers["cache-control"], why).toBe(want.status === 503 ? "no-store" : "public, max-age=0, must-revalidate");
        expect(got.headers["link"], why).toBe(shown && format === "markdown" ? `<https://site.example/posts/${SLUG}>; rel="canonical"` : undefined);
        expect(w.logged, why).toHaveLength(1);
      }
  });
});

describe("given a Cadence that doesn't offer Fugue", () => {
  it("then there is no such page, whatever Copy is kept", async () => {
    const w = world();
    w.live = [];
    await w.keep(10);
    expect(await w.ask()).toEqual({ status: 404, body: "", headers: {} });
  });
});

describe("given what becomes of a Post's Copy (D-402)", () => {
  it.each<[string, Got, boolean]>([
    ["Fugue's not found", refused("not_found"), false],
    ["an opaque refusal", { read: { type: "opaque" }, code: "opaque" }, false],
    ["a failure", failed("transport"), true],
    ["a wrong shape", found({}), true],
  ])("then after %s it stays only if Fugue didn't say no", async (_, got, stays) => {
    const w = world();
    await w.keep(600);
    w.got = got;
    await w.ask();
    expect((await w.copy()) !== undefined).toBe(stays);
  });

  it("then a good answer is kept, and a wrong one never is", async () => {
    const w = world();
    await w.ask();
    expect(await w.copy()).toMatchObject({ madeAt: NOW, value: { body: { slug: SLUG } } });
    const v = world();
    v.got = found({ body: 7 });
    await v.ask();
    expect(await v.copy()).toBeUndefined();
  });

  it("then past the fresh time an edit shows at once, and none of the older version", async () => {
    const w = world();
    await w.keep(61, readPost([{ kind: "text", text: { nodes: [paragraph("Older words.")] } }]));
    const got = await w.ask();
    expect(got.body).not.toContain("Older words.");
    expect(got.body).toContain("Because.");
  });
});

describe("security: given Fugue answering with another Post than the one asked for", () => {
  const OTHER = readPost([{ kind: "text", text: { nodes: [paragraph("Another's words.")] } }], { slug: "another-post", title: "Another" });

  it("then it is a failed read: never shown under this address, nor kept, and a Copy of the right one shows", async () => {
    const w = world();
    w.got = found(OTHER);
    const got = await w.ask();
    expect([got.status, /Another/.test(got.body)]).toEqual([503, false]);
    expect(await w.copy()).toBeUndefined();
    await w.keep(600);
    const later = await w.ask();
    expect([later.status, later.body.includes(SUMMARY), /Another/.test(later.body)]).toEqual([200, true, false]);
  });

  it("then a Copy that holds another Post is no Copy", async () => {
    const w = world();
    w.got = failed("transport");
    await w.keep(10, OTHER);
    const got = await w.ask();
    expect([got.status, /Another/.test(got.body)]).toEqual([503, false]);
  });
});

describe("security: given what a Post's page asks", () => {
  it("then it is one Panel, fugue.read with the slug, in the count of the pages with an address (D-442)", async () => {
    const w = world();
    await w.ask("markdown", serving("another-post"));
    expect(w.reads).toEqual([{ place: "path", blocks: [{ type: "panel", kind: "fugue.read", args: { slug: "another-post" } }], skipped: [] }]);
  });

  it("then a Post that failed rests beside the other pages with an address, never the home page's Panels (D-442)", async () => {
    const w = world();
    w.got = failed("transport");
    await w.ask();
    expect([w.resting.path.rests(keyOf(SLUG), NOW * 1000), w.resting.home.rests(keyOf(SLUG), NOW * 1000)]).toEqual([true, false]);
  });

  it("then the log says how it went and nothing of which Post", async () => {
    const w = world();
    await w.ask();
    w.got = failed("transport");
    await w.ask("markdown", serving("another-post"));
    expect(w.logged).toEqual([{ outcome: "page_ok", reason: null, status: 200 }, { outcome: "page_unavailable", reason: "transport", status: 503 }]);
  });
});

// --------------------------------------------------- through the Worker

/** Cadence with this Post published, or none, and a home page with the newest of the feed. */
function cadence(published: boolean) {
  const w = world();
  w.got = published ? found(SAMPLE_POST) : refused("not_found");
  return w;
}
describe("given the reading pages' routes open", () => {
  it("then a Post's address is its page, .md and Accept its twin, and HEAD its headers", async () => {
    const env = deploy(cadence(true));
    const [page, twin, asked, head] = [await visit(`/posts/${SLUG}`, env, true), await visit(`/posts/${SLUG}.md`, env, true), await visit(`/posts/${SLUG}`, env, true, { headers: { accept: "text/markdown" } }), await visit(`/posts/${SLUG}`, env, true, { method: "HEAD" })];
    const type = (r: typeof page) => new Headers(r.headers).get("content-type");
    expect([page.status, twin.status, head.status]).toEqual([200, 200, 200]);
    expect([type(page), type(twin)]).toEqual(["text/html; charset=utf-8", "text/markdown; charset=utf-8"]);
    expect(page.body).toContain(`<link rel="canonical" href="${lastOrigin()}/posts/${SLUG}">`);
    expect(twin.body).toMatch(/^# A first post\n/);
    expect([asked.body, head.body, head.headers]).toEqual([twin.body, "", page.headers]);
  });

  it("security: then no address in it comes from the request's host or query", async () => {
    const env = deploy(cadence(true));
    const plain = await visit(`/posts/${SLUG}`, env, true);
    const crafted = await visit(`/posts/${SLUG}?u=%22%3E%3Cb%3E`, env, true, { headers: { "x-forwarded-host": "evil.example" } });
    expect(shown(crafted)).toEqual(shown(plain));
    expect(plain.body).not.toContain("crafted.example");
  });

  it("then its page names the site's own picture, as every page does, and not the one without a name (OVT-0016)", async () => {
    const env = deploy(cadence(true));
    const picture = (body: string) => /<meta property="og:image" content="([^"]*)">/.exec(body)?.[1];
    const named = picture((await visit(`/posts/${SLUG}`, env, true)).body);
    expect(named).toMatch(/\/connect\/assets\/site-preview\.png\?v=[0-9a-f]{24}$/);
    expect(named).toBe(picture((await visit("/privacy", env, true)).body));
  });

  it("then its page tells search engines what the Post is, with the author and addresses of the deploy's own config (OVT-0016)", async () => {
    const env = deploy(cadence(true), { OWNER_DISPLAY_NAME: "Another Owner" });
    const { body } = await visit(`/posts/${SLUG}`, env, true);
    const data: unknown = JSON.parse(/<script type="application\/ld\+json">([^<]*)</.exec(body)?.[1] ?? "null");
    expect(data).toMatchObject({ "@type": "BlogPosting", headline: "A first post", author: { name: "Another Owner", url: `${lastOrigin()}/` }, url: `${lastOrigin()}/posts/${SLUG}` });
    expect(data).not.toHaveProperty("image");
    expect(body).toContain('<meta property="og:type" content="article">');
  });

  it("security: then its page runs nothing inline, under the CSP every page has", async () => {
    const page = await visit(`/posts/${SLUG}`, deploy(cadence(true)), true);
    expect(page.body).not.toMatch(/<style|\sstyle=|\son[a-z]+=|<script(?![^>]*\ssrc=| type="application\/ld\+json">)/);
    expect(new Headers(page.headers).get("content-security-policy")).toMatch(/default-src 'none'/);
  });

  it("security: then a slug outside Fugue's form is a 404 before any read", async () => {
    const w = cadence(true);
    const env = deploy(w);
    for (const path of ["/posts/", "/posts/A", "/posts/a_b", "/posts/a/b", "/posts/%61", "/posts/a.html", "/posts/a.md.md", `/posts/${"a".repeat(500)}`]) expect((await visit(path, env, true)).status, path).toBe(404);
    expect(w.reads).toEqual([]);
  });

  it.each<[string, Record<string, unknown>]>([
    ["composed pages are off", { PAGES: "" }],
    ["Fugue isn't live", { LIVE_COMPONENTS: JSON.stringify(["fermata", "cadence", "overture"]) }],
  ])("then while %s it is the site's ordinary 404, and nothing is asked", async (_, over) => {
    const w = cadence(true);
    const env = deploy(w, over);
    const nowhere = await visit("/nowhere", env, true);
    for (const path of [`/posts/${SLUG}`, `/posts/${SLUG}.md`]) expect(shown(await visit(path, env, true)), path).toEqual(shown(nowhere));
    expect(w.reads).toEqual([]);
  });
});

describe("security: given a draft, an unpublished Post, or a slug that never was", () => {
  const NEVER = "never-was";

  it.each<[string, number | null]>([
    ["no Copy", null],
    ["a stale Copy", 600],
  ])("then with %s its page and twin answer byte for byte as one that never existed", async (_, age) => {
    for (const twin of ["", ".md"]) {
      const w = cadence(false);
      const env = deploy(w);
      if (age !== null) await copyStore("local", lastOrigin(), PAGES.copyStaleSecs).put(keyOf(SLUG), { madeAt: Math.floor(Date.now() / 1000) - age, value: SAMPLE_POST });
      const [gone, never, nowhere] = [await visit(`/posts/${SLUG}${twin}`, env, true), await visit(`/posts/${NEVER}${twin}`, env, true), await visit("/nowhere", env, true)];
      expect(gone.status).toBe(404);
      expect(shown(gone)).toEqual(shown(never));
      expect(shown(gone)).toEqual(shown(nowhere));
      for (const words of [SLUG, "A first post", SUMMARY]) expect(JSON.stringify(gone)).not.toContain(words);
    }
  });

  it("then an unpublished Post shows from a Copy only within the fresh time, and never while Fugue is Disabled or Lockdown is on or unknown", async () => {
    const w = world();
    w.got = refused("not_found");
    await w.keep(60);
    expect((await w.ask()).status).toBe(200);
    w.state = "Disabled";
    expect((await w.ask()).body).not.toContain(SUMMARY);
    for (const lockdown of ["on", "unknown"]) {
      w.whole = () => ({ lockdown });
      const got = await w.ask();
      expect([got.status, got.body.includes(SUMMARY), got.body.includes(SLUG)]).toEqual([503, false, false]);
    }
  });

  it("then a 503 names neither the Post nor its slug, in the body or a header", async () => {
    const w = world();
    w.got = failed("transport");
    for (const format of ["html", "markdown"] as const) expect(JSON.stringify(await w.ask(format))).not.toMatch(/a-first-post|\/posts\//);
  });
});

describe("given the routes as they are deployed: closed until PR 4 (D-438)", () => {
  it("then a Post's address is the site's ordinary 404, and nothing is asked", async () => {
    const w = cadence(true);
    const env = deploy(w);
    const nowhere = await visit("/nowhere", env, undefined);
    for (const path of ["/posts", "/posts.md", `/posts/${SLUG}`, `/posts/${SLUG}.md`, "/feed.xml", "/feed.json"])
      for (const method of ["GET", "HEAD", "POST"]) {
        const r = await visit(path, env, undefined, { method });
        expect([r.status, r.headers], `${method} ${path}`).toEqual([404, nowhere.headers]);
      }
    expect(w.reads).toEqual([]);
  });

  it("then no page, twin, header or robots.txt names a reading page or a feed, whatever the feed holds", async () => {
    const w = world();
    w.got = found(latest(post()));
    const env = deploy(w);
    for (const path of ["/", "/index.md", "/chat", "/privacy", "/privacy.md", "/terms", "/terms.md", "/robots.txt"]) {
      const r = await visit(path, env, undefined);
      expect(r.status, path).toBe(200);
      expect(JSON.stringify([r.headers, r.body]), path).not.toMatch(/\/posts|\/feed\./);
    }
  });
});
