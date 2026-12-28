// The list at /posts served (FUG-0010, D-438, D-402): the plan's status
// table, row by row, for the page and its twin, over reading.ts's
// Cadence; then the list, its links on the home page and in the footers,
// through the Worker's handler with the reading pages open, and closed.
import { describe, expect, it } from "vitest";
import { copyStore } from "../../src/shell/pages/copies.ts";
import { servePosts } from "../../src/shell/pages/post.ts";
import { NOW, pageInput } from "../fixtures/compose.ts";
import { type LatestItem, NEVER_PUBLISHED, latest, note, paragraph, post } from "../fixtures/fugue.ts";
import { p, pageAnswer, panelItem, textItem } from "../fixtures/fugue-page.ts";
import { COPIES, PAGES, TABLE, answering, bytes, deploy, expected, failed, found, keyOf, lastOrigin, refused, shown, visit, world as worldOf } from "./reading.ts";

const [CANT, GENERAL, LEAD] = ["The posts can", "Some parts of this page may be missing right now.", "Posts by Example Owner, newest first."];
const [NEVER, NONE, NEWEST] = ["Nothing has been published yet.", "There are no posts in this list right now.", "These are the newest posts."];
const TITLE = "A first post";
const LIST = latest(post());
const answer = (items: readonly LatestItem[]) => found(latest(...items), items.length);
const KEY = keyOf("fugue.latest", {});

const world = () => worldOf({ kind: "fugue.latest", args: {}, good: found(LIST), serve: (chat, asked, log, deps) => servePosts(chat, { ...asked, ownerName: "Example Owner", frame: pageInput({}) }, log, deps) });

describe("given every answer, every Copy and every state (the plan's status table)", () => {
  it.each(TABLE)("then with the read %s and the Copy %s the list and its twin answer as the table says", async (what, copy) => {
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
        const lists = want.shows === "subject" || want.shows === "copy";
        expect(got.status, why).toBe(want.status);
        for (const words of [LEAD, TITLE, NEWEST]) expect(got.body.includes(words), why).toBe(lists);
        expect(got.body.includes("As of "), why).toBe(want.shows === "copy");
        expect(got.body.includes(CANT), why).toBe(want.shows === "line");
        expect(got.body.includes(GENERAL), why).toBe(want.shows === "general");
        for (const empty of [NEVER, NONE]) expect(got.body, why).not.toContain(empty);
        if (want.status === 404) continue;
        expect(got.headers["retry-after"], why).toBe(want.status === 503 ? "45" : undefined);
        expect(got.headers["cache-control"], why).toBe(want.status === 503 ? "no-store" : "public, max-age=0, must-revalidate");
        expect(got.headers["link"], why).toBe(lists && format === "markdown" ? '<https://site.example/posts>; rel="canonical"' : undefined);
        expect(w.logged, why).toHaveLength(1);
      }
  });
});

describe("given a good answer with nothing to list, under Counterpoint's own rules", () => {
  it.each<[string, ReturnType<typeof found>, string]>([
    ["nothing was ever published", found(NEVER_PUBLISHED, 0), NEVER],
    ["the items are gone", answer([]), NONE],
    ["there are only Notes", answer([note(paragraph("A Note."))]), NONE],
  ])("then when %s the list is a 200 with that one line, from the read and from its Copy", async (_, got, line) => {
    const w = world();
    w.got = got;
    const fresh = await w.ask();
    expect([fresh.status, [NEVER, NONE, NEWEST].filter((l) => fresh.body.includes(l))]).toEqual([200, [line]]);
    expect(await w.copy()).toMatchObject({ madeAt: NOW });
    w.got = failed("transport");
    await w.keep(600, got.value);
    const stale = await w.ask();
    expect([stale.status, stale.body.includes("As of "), [NEVER, NONE, NEWEST].filter((l) => stale.body.includes(l))]).toEqual([200, true, [line]]);
    expect(w.logged.map((l) => l.outcome)).toEqual(["page_ok", "page_ok"]);
  });
});

describe("security: given what the list asks", () => {
  it("then it is one Panel, fugue.latest, in the count of the pages with an address (D-442)", async () => {
    const w = world();
    await w.ask();
    expect(w.reads).toEqual([{ place: "path", blocks: [{ type: "panel", kind: "fugue.latest", args: {} }], skipped: [] }]);
    w.got = failed("transport");
    const v = world();
    v.got = failed("transport");
    await v.ask();
    expect([v.resting.path.rests(KEY, NOW * 1000), v.resting.home.rests(KEY, NOW * 1000)]).toEqual([true, false]);
  });
});

describe("security: given an unpublished Post, or an older title of a published one", () => {
  it("then past the fresh time the list asks first, shows none of it, and its Copy no longer has it", async () => {
    const w = world();
    await w.keep(61, latest(post({ title: "Older title" }), post({ slug: "gone", title: "Gone" })));
    const got = await w.ask();
    expect(got.body).toContain(TITLE);
    expect(got.body).not.toMatch(/Older title|Gone|\/posts\/gone/);
    expect(JSON.stringify(await w.copy())).not.toMatch(/Older title|Gone/);
  });

  it("then it shows from a Copy only within the bounds, and never while Fugue is Disabled or Lockdown is on or unknown", async () => {
    const w = world();
    w.got = answer([]);
    await w.keep(60);
    expect((await w.ask()).body).toContain(TITLE);
    w.state = "Disabled";
    expect((await w.ask()).body).not.toContain(TITLE);
    for (const lockdown of ["on", "unknown"]) {
      w.whole = () => ({ lockdown });
      const got = await w.ask();
      expect([got.status, got.body.includes(TITLE), got.body.includes("a-first-post")]).toEqual([503, false, false]);
    }
  });
});

// --------------------------------------------------- through the Worker

/** Cadence with a home Page that has the Latest Panel, over what `fugue.latest` answers. */
function cadence(items: readonly LatestItem[] = [post()]) {
  const w = world();
  w.got = answer(items);
  const page = pageAnswer([textItem(p("Welcome in.")), panelItem("fugue.latest")]);
  return Object.assign(w, {
    readSource: async (_kind: string, argsText: string) =>
      bytes({ lockdown: "off", state: w.state, key: "k", ...("slot" in (JSON.parse(argsText) as object) ? { read: { type: "answered", items: 1 }, code: "ok", value: page } : { read: { type: "refused" }, code: "not_found" }) }),
  });
}

const PAGES_AND_TWINS = ["/", "/index.md", "/chat", "/privacy", "/privacy.md", "/terms", "/terms.md"];

describe("given the reading pages' routes open", () => {
  it("then /posts is the list, .md and Accept its twin, and HEAD its headers", async () => {
    const env = deploy(cadence());
    const [page, twin, asked, head] = [await visit("/posts", env, true), await visit("/posts.md", env, true), await visit("/posts", env, true, { headers: { accept: "text/markdown" } }), await visit("/posts", env, true, { method: "HEAD" })];
    expect([page.status, twin.status, head.status]).toEqual([200, 200, 200]);
    expect(page.body).toContain(`<link rel="canonical" href="${lastOrigin()}/posts">`);
    expect(page.body).toContain('<h2><a class="alone" href="/posts/a-first-post">');
    expect(page.body).toContain(LEAD);
    expect(twin.body).toMatch(/^# Posts\n/);
    expect([asked.body, head.body, head.headers]).toEqual([twin.body, "", page.headers]);
  });

  it("security: then no address in it comes from the request, and it runs nothing inline", async () => {
    const env = deploy(cadence());
    const plain = await visit("/posts", env, true);
    expect(shown(await visit("/posts?u=%22%3E%3Cb%3E", env, true, { headers: { "x-forwarded-host": "evil.example" } }))).toEqual(shown(plain));
    expect(plain.body).not.toMatch(/crafted\.example|<style|\sstyle=|\son[a-z]+=|<script(?![^>]*\ssrc=)/);
    expect(new Headers(plain.headers).get("content-security-policy")).toMatch(/default-src 'none'/);
  });

  it("then the home page's Latest Panel links each Post and all of them, and every page's footer has Posts", async () => {
    const env = deploy(cadence());
    const home = await visit("/", env, true);
    expect(home.body).toContain("Welcome in.");
    expect(home.body).toContain('<h3><a class="alone" href="/posts/a-first-post">A first post</a></h3>');
    expect(home.body).toContain('<p><a class="alone" href="/posts">All posts</a></p>');
    for (const path of [...PAGES_AND_TWINS, "/posts", "/posts.md", `/draft/${"A".repeat(43)}`]) expect((await visit(path, env, true)).body, path).toMatch(/<li><a href="\/posts">Posts<\/a><\/li>|- \[Posts\]\(\/posts\)/);
  });

  it.each<[string, Record<string, unknown>]>([
    ["composed pages are off", { PAGES: "" }],
    ["Fugue isn't live", { LIVE_COMPONENTS: JSON.stringify(["fermata", "cadence", "overture"]) }],
  ])("then while %s the list is the site's ordinary 404, nothing is asked for it, and nothing names it", async (_, over) => {
    const w = cadence();
    const env = deploy(w, over);
    const nowhere = await visit("/nowhere", env, true);
    for (const path of ["/posts", "/posts.md"]) expect(shown(await visit(path, env, true)), path).toEqual(shown(nowhere));
    expect(w.reads).toEqual([]);
    for (const path of [...PAGES_AND_TWINS, "/robots.txt"]) {
      const r = await visit(path, env, true);
      expect([r.status, /\/posts|\/feed\.|All posts/.test(JSON.stringify([r.headers, r.body]))], path).toEqual([200, false]);
    }
  });

  it("security: then with a Post unpublished, neither the list nor the home page shows it, with no Copy or a stale one", async () => {
    for (const age of [null, 600]) {
      const env = deploy(cadence([]));
      if (age !== null) await copyStore("local", lastOrigin(), PAGES.copyStaleSecs).put(KEY, { madeAt: Math.floor(Date.now() / 1000) - age, value: LIST });
      for (const path of ["/posts", "/posts.md", "/", "/index.md"]) {
        const r = await visit(path, env, true);
        expect(r.status, path).toBe(200);
        expect(JSON.stringify(r), path).not.toMatch(/a-first-post|A first post|What this place is for/);
      }
    }
  });
});

describe("given the routes as they are deployed: closed until PR 4 (D-438)", () => {
  it("then /posts is the site's ordinary 404, and with a Post in the home page's Latest Panel nothing on any page, twin, header or in robots.txt names a reading page or a feed", async () => {
    const env = deploy(cadence());
    const nowhere = await visit("/nowhere", env, undefined);
    for (const path of ["/posts", "/posts.md"]) expect(shown(await visit(path, env, undefined)), path).toEqual(shown(nowhere));
    expect((await visit("/", env, undefined)).body).toContain("<h3>A first post</h3>");
    for (const path of [...PAGES_AND_TWINS, "/robots.txt"]) {
      const r = await visit(path, env, undefined);
      expect([r.status, /\/posts|\/feed\.|All posts/.test(JSON.stringify([r.headers, r.body]))], path).toEqual([200, false]);
    }
  });
});
