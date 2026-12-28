// The feeds served (FUG-0010, D-438, D-402): the plan's status table, row by
// row, over reading.ts's Cadence; then /feed.xml and /feed.json, and what
// names them, through the Worker's handler with the reading pages open, and
// closed. What a feed holds is test/domain/feed.test.ts's.
import { describe, expect, it } from "vitest";
import type { FeedFormat } from "../../src/domain/posts.ts";
import { copyStore } from "../../src/shell/pages/copies.ts";
import { serveFeed } from "../../src/shell/pages/feed.ts";
import { NOW } from "../fixtures/compose.ts";
import { type LatestItem, NEVER_PUBLISHED, SAMPLE_POST, latest, note, paragraph, post } from "../fixtures/fugue.ts";
import { p, pageAnswer, panelItem, textItem } from "../fixtures/fugue-page.ts";
import { COPIES, PAGES, TABLE, answering, bytes, deploy, expected, failed, found, keyOf, lastOrigin, refused, shown, visit, world as worldOf } from "./reading.ts";

const TITLE = "A first post";
const LIST = latest(post());
const answer = (items: readonly LatestItem[]) => found(latest(...items), items.length);
const KEY = keyOf("fugue.latest", {});
const FEEDS = ["atom", "json"] as const satisfies readonly FeedFormat[];
const TYPES = { atom: "application/atom+xml; charset=utf-8", json: "application/feed+json; charset=utf-8" } as const;
const PATHS = { atom: "/feed.xml", json: "/feed.json" } as const;
const REVALIDATE = "public, max-age=0, must-revalidate";
/** Whether a body is a feed at all, empty or not. */
const isFeed = (body: string) => /<feed|jsonfeed\.org/.test(body);

const world = (feed: FeedFormat, ifNoneMatch: string | null = null) =>
  worldOf({
    kind: "fugue.latest",
    args: {},
    good: found(LIST),
    serve: async (chat, asked, log, deps) => {
      const got = await serveFeed(chat, { ...asked, feed, ifNoneMatch, site: { origin: asked.origin, siteName: "Example Site", ownerName: "Example Owner" } }, log, deps);
      return got === null ? null : { ...got, body: got.body ?? "" };
    },
  });

describe("given every answer, every Copy and every state (the plan's status table)", () => {
  it.each(TABLE)("then with the read %s and the Copy %s both feeds answer as the table says", async (what, copy) => {
    for (const state of ["Online", "Degraded", "Disabled"] as const)
      for (const feed of FEEDS) {
        const w = world(feed);
        w.state = state;
        answering(w, what);
        const age = COPIES[copy];
        if (age !== null) await w.keep(age);
        const got = await w.ask();
        const want = expected(what, state, copy);
        const why = JSON.stringify({ state, feed });
        const lists = want.shows === "subject" || want.shows === "copy";
        expect(got.status, why).toBe(want.status);
        expect([isFeed(got.body), got.body.includes(TITLE)], why).toEqual([lists, lists]);
        if (want.status === 404) continue;
        if (!lists) expect(got.body, why).toBe("");
        expect(got.headers["retry-after"], why).toBe(lists ? undefined : "45");
        expect(got.headers["cache-control"], why).toBe(lists ? REVALIDATE : "no-store");
        expect("etag" in got.headers, why).toBe(lists);
        if (lists) expect(got.headers["content-type"], why).toBe(TYPES[feed]);
        expect(w.logged.map((l) => [l.outcome, l.status]), why).toEqual([[lists ? "page_ok" : what === "lockdown on" ? "page_paused" : "page_unavailable", want.status]]);
      }
  });

  it("then the log says why a feed can't be shown, in a fixed word", async () => {
    const w = world("atom");
    w.got = failed("transport");
    await w.ask();
    expect(w.logged).toEqual([{ outcome: "page_unavailable", reason: "transport", status: 503 }]);
  });
});

describe("given a good answer without a Post", () => {
  it.each<[string, ReturnType<typeof found>]>([
    ["nothing was ever published", found(NEVER_PUBLISHED, 0)],
    ["the items are gone", answer([])],
    ["there are only Notes", answer([note(paragraph("A Note."))])],
  ])("then when %s each feed is a 200 without entries", async (_, got) => {
    for (const feed of FEEDS) {
      const w = world(feed);
      w.got = got;
      const { status, body } = await w.ask();
      expect([status, isFeed(body), /<entry>|"url"/.test(body)], feed).toEqual([200, true, false]);
    }
  });

  it("then an empty Atom feed is dated by its read, so its tag stays while its Copy does and changes with the next read", async () => {
    const w = world("atom");
    w.got = answer([]);
    const dated = async (age: number) => {
      await w.keep(age, latest());
      const { headers, body } = await w.ask();
      return { tag: headers["etag"], updated: /<updated>([^<]*)</.exec(body)?.[1] };
    };
    const [young, older] = [await dated(10), await dated(40)];
    expect(Date.parse(young.updated ?? "") - Date.parse(older.updated ?? "")).toBe(30_000);
    expect(young.tag).not.toBe(older.tag);
    expect(await dated(40)).toEqual(older);
  });
});

describe("given a reader app that has the feed already", () => {
  it.each(FEEDS)("then for the %s feed a matching If-None-Match is a 304 with the same headers and no body", async (feed) => {
    const first = await world(feed).ask();
    const tag = first.headers["etag"] ?? "";
    expect(tag).toMatch(/^"[0-9a-f]{64}"$/);
    for (const sent of [tag, `W/${tag}`, `"other", ${tag}`, "*"]) {
      const w = world(feed, sent);
      const got = await w.ask();
      expect([got.status, got.body, got.headers], sent).toEqual([304, "", first.headers]);
      expect(w.logged.map((l) => [l.outcome, l.status])).toEqual([["page_ok", 304]]);
    }
    for (const sent of ['"other"', tag.slice(1, -1), "", `"${tag}"`]) expect((await world(feed, sent).ask()).status, sent).toBe(200);
  });

  it("then a changed list has another tag, and a feed that can't be shown is a 503 whatever it sends", async () => {
    const tag = (await world("atom").ask()).headers["etag"] ?? "";
    const changed = world("atom", tag);
    changed.got = answer([post({ title: "Another" })]);
    expect((await changed.ask()).status).toBe(200);
    for (const sent of [tag, "*"]) {
      const w = world("atom", sent);
      w.got = failed("transport");
      expect((await w.ask()).status).toBe(503);
    }
  });
});

describe("security: given what a feed asks", () => {
  it("then it is one Panel, fugue.latest, in the count of the pages with an address (D-442), and it shares the list's Copy", async () => {
    const w = world("json");
    await w.ask();
    expect(w.reads).toEqual([{ place: "path", blocks: [{ type: "panel", kind: "fugue.latest", args: {} }], skipped: [] }]);
    expect(await w.copy()).toMatchObject({ value: LIST });
  });

  it.each(FEEDS)("then a failed read of the %s feed rests the Panel for those pages, and never for the home page", async (feed) => {
    const w = world(feed);
    w.got = failed("transport");
    await w.ask();
    expect([w.resting.path.rests(KEY, NOW * 1000), w.resting.home.rests(KEY, NOW * 1000)]).toEqual([true, false]);
  });
});

// --------------------------------------------------- through the Worker

/** Cadence with a home Page, and the same Page at any slug, over what `fugue.latest` answers. */
function cadence(items: readonly LatestItem[] = [post()]) {
  const w = world("atom");
  w.got = answer(items);
  const page = pageAnswer([textItem(p("Welcome in.")), panelItem("fugue.latest")]);
  return Object.assign(w, { readSource: async () => bytes({ lockdown: "off", state: w.state, key: "k", read: { type: "answered", items: 1 }, code: "ok", value: page }) });
}

const alternates = (body: string) => [...body.matchAll(/<link rel="alternate" href="([^"]*)" type="([^"]*)">/g)].map((m) => [m[1], m[2]]).filter(([href]) => href?.includes("/feed."));

describe("given the reading pages' routes open", () => {
  it.each(FEEDS)("then the %s feed is at its address, with the site's headers, and HEAD gives those alone", async (feed) => {
    const env = deploy(cadence());
    const [got, head] = [await visit(PATHS[feed], env, true), await visit(PATHS[feed], env, true, { method: "HEAD" })];
    const headers = new Headers(got.headers);
    expect([got.status, headers.get("content-type"), headers.get("cache-control")]).toEqual([200, TYPES[feed], REVALIDATE]);
    expect(headers.get("content-security-policy")).toMatch(/default-src 'none'/);
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(got.body).toContain(`${lastOrigin()}/posts/a-first-post`);
    expect([head.status, head.body, head.headers]).toEqual([200, "", got.headers]);
    const tag = headers.get("etag") ?? "";
    for (const method of ["GET", "HEAD"]) {
      const again = await visit(PATHS[feed], env, true, { method, headers: { "if-none-match": tag } });
      expect([again.status, again.body, new Headers(again.headers).get("etag")], method).toEqual([304, "", tag]);
    }
  });

  it.each(FEEDS)("security: then no address in the %s feed comes from the request, and Accept changes nothing", async (feed) => {
    const env = deploy(cadence());
    const plain = await visit(PATHS[feed], env, true);
    expect(shown(await visit(`${PATHS[feed]}?u=%22%3E%3Cb%3E`, env, true, { headers: { "x-forwarded-host": "evil.example", accept: "text/markdown" } }))).toEqual(shown(plain));
    expect(plain.body).not.toMatch(/crafted\.example|evil\.example/);
  });

  it("then a feed that can't be shown is a 503 without a body", async () => {
    const w = cadence();
    // Not a failed read: this isolate's Resting table would keep the next tests' reads back.
    w.whole = () => ({ lockdown: "on" });
    const env = deploy(w);
    for (const feed of FEEDS) {
      const got = await visit(PATHS[feed], env, true);
      const headers = new Headers(got.headers);
      expect([got.status, got.body, headers.get("cache-control"), headers.get("etag")]).toEqual([503, "", "no-store", null]);
      expect(headers.get("retry-after")).toMatch(/^\d+$/);
    }
  });

  it("then the home page and the list name both feeds in their heads, and no other page does", async () => {
    const env = deploy(cadence());
    const both = [[`${lastOrigin()}/feed.xml`, "application/atom+xml"], [`${lastOrigin()}/feed.json`, "application/feed+json"]];
    for (const path of ["/", "/posts"]) expect(alternates((await visit(path, env, true)).body), path).toEqual(both);
    for (const path of ["/chat", "/privacy", "/terms", "/pages/a"]) {
      const got = await visit(path, env, true);
      expect([got.status, alternates(got.body)], path).toEqual([200, []]);
    }
  });

  it("then a Post's own page names them, and not when it is a 503", async () => {
    const w = worldOf({ kind: "fugue.read", args: { slug: "a-first-post" }, good: found(SAMPLE_POST), serve: async () => null });
    const env = deploy(w);
    expect(alternates((await visit("/posts/a-first-post", env, true)).body)).toHaveLength(2);
    w.whole = () => ({ lockdown: "on" });
    const gone = await visit("/posts/a-first-post", env, true);
    expect([gone.status, alternates(gone.body)]).toEqual([503, []]);
  });

  it("then robots.txt names the Atom feed as its sitemap, the same in Lockdown, with Fugue Disabled and with Cadence away", async () => {
    const w = cadence();
    const env = deploy(w);
    const plain = await visit("/robots.txt", env, true);
    expect(plain.status).toBe(200);
    expect(plain.body).toMatch(/Disallow: \/\n\nSitemap: \S+\n$/);
    expect(plain.body).toContain(`\nSitemap: ${lastOrigin()}/feed.xml\n`);
    w.state = "Disabled";
    expect(shown(await visit("/robots.txt", env, true))).toEqual(shown(plain));
    w.whole = () => ({ lockdown: "on" });
    expect(shown(await visit("/robots.txt", env, true))).toEqual(shown(plain));
    expect(shown(await visit("/robots.txt", { ...env, PUBLIC_CHAT: undefined }, true))).toEqual(shown(plain));
    expect(w.reads).toEqual([]);
  });

  it("then with no site config robots.txt is the rules alone, never a 5xx", async () => {
    const got = await visit("/robots.txt", {}, true);
    expect([got.status, got.body.includes("Sitemap")]).toEqual([200, false]);
  });

  it.each<[string, Record<string, unknown>]>([
    ["composed pages are off", { PAGES: "" }],
    ["Fugue isn't live", { LIVE_COMPONENTS: JSON.stringify(["fermata", "cadence", "overture"]) }],
  ])("then while %s each feed is the site's ordinary 404, and nothing is asked", async (_, over) => {
    const w = cadence();
    const env = deploy(w, over);
    const nowhere = await visit("/nowhere", env, true);
    for (const feed of FEEDS) expect(shown(await visit(PATHS[feed], env, true)), feed).toEqual(shown(nowhere));
    expect(w.reads).toEqual([]);
  });

  it("then when Cadence doesn't offer Fugue each feed is the ordinary 404", async () => {
    const w = cadence();
    w.got = refused("not_offered");
    const env = deploy(w);
    for (const feed of FEEDS) expect(shown(await visit(PATHS[feed], env, true)), feed).toEqual(shown(await visit("/nowhere", env, true)));
  });
});

describe("security: given an unpublished Post, or an older title of a published one", () => {
  it("then neither feed shows it past the fresh time, with no Copy or a stale one", async () => {
    for (const age of [null, 600]) {
      const env = deploy(cadence([post({ slug: "still-here", title: "Still here" })]));
      if (age !== null) await copyStore("local", lastOrigin(), PAGES.copyStaleSecs).put(KEY, { madeAt: Math.floor(Date.now() / 1000) - age, value: latest(post(), post({ slug: "still-here", title: "Older title" })) });
      for (const feed of FEEDS) {
        const got = await visit(PATHS[feed], env, true);
        expect([got.status, got.body.includes("Still here")]).toEqual([200, true]);
        expect(JSON.stringify(got)).not.toMatch(/a-first-post|A first post|Older title/);
      }
    }
  });

  it("then a Copy shows it only within the bounds, and never while Fugue is Disabled or Lockdown is on or unknown", async () => {
    for (const feed of FEEDS) {
      const w = world(feed);
      w.got = answer([]);
      await w.keep(60);
      expect((await w.ask()).body).toContain(TITLE);
      w.state = "Disabled";
      expect(await w.ask()).toMatchObject({ status: 503, body: "" });
      for (const lockdown of ["on", "unknown"]) {
        w.whole = () => ({ lockdown });
        expect(await w.ask()).toMatchObject({ status: 503, body: "" });
      }
    }
  });
});

describe("given the routes as they are deployed: closed until PR 4 (D-438)", () => {
  it("then each feed is the site's ordinary 404, whatever the method, nothing is asked, and no head or robots.txt names one", async () => {
    const w = cadence();
    const env = deploy(w);
    const nowhere = await visit("/nowhere", env, undefined);
    for (const feed of FEEDS) for (const method of ["GET", "HEAD", "POST"]) expect(await visit(PATHS[feed], env, undefined, { method }), `${method} ${feed}`).toMatchObject({ status: 404, headers: nowhere.headers });
    expect(w.reads).toEqual([]);
    expect(alternates((await visit("/", env, undefined)).body)).toEqual([]);
    expect((await visit("/robots.txt", env, undefined)).body).not.toContain("Sitemap");
  });
});
