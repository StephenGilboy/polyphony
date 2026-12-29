// OVT-0016 PR 4b through the Worker: /pages/<slug>.png and /posts/<slug>.png
// show the title their page shows, and nothing else opens them. Each case
// asks for the page and for its picture in the same state, over a fake
// Cadence and the real Cache API: the picture has the page's status, and
// none of a title that the page doesn't show.
import { describe, expect, it, vi } from "vitest";
import { PAGE_TIMES } from "../../src/domain/compose/config.ts";
import { LIVE_CHAT_DEPS, handle } from "../../src/shell/handler.ts";
import { copyStore } from "../../src/shell/pages/copies.ts";
import { type PageItem, p, pageAnswer, panelItem, textItem } from "../fixtures/fugue-page.ts";
import { readPost } from "../fixtures/fugue.ts";
import { captured } from "../helpers.ts";
import { COPIES, type Got, TABLE, answering, bytes, deploy, expected, failed, found, keyOf, lastOrigin, refused, world as worldOf } from "./reading.ts";

const TITLE = "A first title";
const [REVALIDATE, NO_STORE] = ["public, max-age=0, must-revalidate", "no-store"];
const KINDS = ["pages", "posts"] as const;
type Kind = (typeof KINDS)[number];

const aPage = (slug: string, title = TITLE, over: { slot?: "home"; items?: PageItem[] } = {}) => pageAnswer(over.items ?? [textItem(p("Some words."))], { slug, slot: over.slot ?? null, title });
const aPost = (slug: string, title = TITLE) => readPost([], { slug, title });
const good = (kind: Kind, slug: string, title = TITLE): Got => found(kind === "pages" ? aPage(slug, title) : aPost(slug, title));

let sites = 0;
/** A deploy with one Page or Post, whose answer `got` is. Its slug is its own, because the isolate's Resting tables are every test's. */
function site(kind: Kind, over: Record<string, unknown> = {}) {
  const slug = `a-first-title-${++sites}`;
  const key = keyOf(kind === "pages" ? "fugue.page" : "fugue.read", { slug });
  const w = worldOf({ kind: "fugue.read", args: { slug }, good: good(kind, slug), serve: () => Promise.reject(new Error("not used")) });
  const s = Object.assign(w, {
    asked: 0,
    readSource: (_kind: string, _args: string, _ms: number, skipped: readonly string[]) => {
      s.asked++;
      if (s.whole !== null) return Promise.resolve(bytes(s.whole()));
      const got = skipped.includes(key) ? { read: { type: "not_read" }, code: "fresh_copy" } : s.got;
      return Promise.resolve(bytes({ lockdown: "off", state: s.state, key: key, ...got }));
    },
  });
  const env = deploy({ readSource: s.readSource, readPage: (...a: Parameters<typeof w.readPage>) => ((s.asked += kind === "posts" ? 1 : 0), w.readPage(...a)) }, over);
  const origin = lastOrigin();
  const copies = copyStore("local", origin, PAGE_TIMES.copyStaleSecs);
  return { s, slug, key, env, origin, keep: (age: number) => copies.put(key, { madeAt: Math.floor(Date.now() / 1000) - age, value: good(kind, slug).value }), forget: () => copies.remove(key) };
}
type Site = ReturnType<typeof site>;

async function visit(env: Record<string, unknown>, path: string, { open = true, ...init }: RequestInit & { open?: boolean } = {}) {
  const work: Promise<unknown>[] = [];
  const { result, lines } = await captured(async () => {
    const r = await handle(new Request(`https://crafted.example${path}`, init), env as never, { ...LIVE_CHAT_DEPS, waitUntil: (q) => void work.push(q) }, open);
    return { status: r.status, headers: Object.fromEntries(r.headers) as Record<string, string>, file: new Uint8Array(await r.arrayBuffer()) };
  });
  await Promise.all(work);
  return { ...result, text: new TextDecoder().decode(result.file), logged: lines.map((l) => JSON.parse(l) as { outcome: string; reason: string | null; status: number }) };
}
const answerOf = ({ status, headers, text }: Awaited<ReturnType<typeof visit>>) => ({ status, headers, text });
const picture = (at: Site, kind: Kind, init: Parameters<typeof visit>[2] = {}) => visit(at.env, `/${kind}/${at.slug}.png`, init);
const page = (at: Site, kind: Kind, init: Parameters<typeof visit>[2] = {}) => visit(at.env, `/${kind}/${at.slug}`, init);

function headOf(html: string) {
  const meta = (name: string) => new RegExp(`<meta property="og:${name}" content="([^"]*)">`).exec(html)?.[1] ?? "";
  const data = /<script type="application\/ld\+json">([^<]*)</.exec(html)?.[1];
  return { image: meta("image"), alt: meta("image:alt"), data: data === undefined ? null : (JSON.parse(data) as { image?: string }) };
}
function sizeOf(file: Uint8Array) {
  if (file.length < 24) return null;
  const v = new DataView(file.buffer, file.byteOffset);
  return [v.getUint32(0), v.getUint32(16), v.getUint32(20)];
}
const A_PICTURE = [0x89504e47, 1200, 630];

/** Whether the picture cache was opened while `f` ran. */
async function pictureCacheUsed(f: () => Promise<unknown>): Promise<boolean> {
  const open = vi.spyOn(caches, "open");
  try {
    await f();
    return open.mock.calls.some(([name]) => name.startsWith("overture-pictures"));
  } finally {
    open.mockRestore();
  }
}

describe.each(KINDS)("given a published title under /%s/", (kind) => {
  const small = kind === "posts" ? "Post by Example Owner" : "Example Owner";

  it("then its page names a picture of its own, whose words are the title, the host and the small line, and it answers as a PNG of that size", async () => {
    const at = site(kind, { OWNER_DISPLAY_NAME: "Example Owner" });
    const { image, alt, data } = headOf((await page(at, kind)).text);
    expect(alt).toBe(`${TITLE}. ${new URL(at.origin).host}. ${small}`);
    expect(image).toMatch(new RegExp(`^${at.origin}/${kind}/${at.slug}\\.png\\?v=[0-9a-f]{24}$`));
    if (kind === "posts") expect(data?.image).toBe(image);
    const got = await visit(at.env, image.slice(at.origin.length));
    expect([got.status, got.headers["content-type"], got.headers["cache-control"]]).toEqual([200, "image/png", REVALIDATE]);
    expect(sizeOf(got.file)).toEqual(A_PICTURE);
    expect(got.headers).toMatchObject({ "x-content-type-options": "nosniff", etag: `"${image.split("?v=")[1]}"` });
  });

  it("then an edited title is another picture at a new address, and the old address shows the new title too", async () => {
    const at = site(kind);
    const [before, old] = [headOf((await page(at, kind)).text), await picture(at, kind)];
    await at.forget();
    at.s.got = good(kind, at.slug, "Another title");
    const [after, now] = [headOf((await page(at, kind)).text), await picture(at, kind)];
    expect(after.alt).toMatch(/^Another title\. /);
    expect(after.image).not.toBe(before.image);
    expect(now.file).not.toEqual(old.file);
    expect((await visit(at.env, before.image.slice(at.origin.length))).file).toEqual(now.file);
  });

  it("then a title the letters can't draw leaves the page with the site's picture, its data with none, and its own address the ordinary 404", async () => {
    const at = site(kind);
    at.s.got = good(kind, at.slug, "Пример");
    const { image, data } = headOf((await page(at, kind)).text);
    expect(image).toMatch(/\/connect\/assets\/site-preview\.png\?v=/);
    expect(data ?? {}).not.toHaveProperty("image");
    expect(answerOf(await picture(at, kind))).toEqual(answerOf(await visit(at.env, "/nowhere")));
  });

  it("then it is drawn once and then kept, by its words and never its slug, and the log says which in fixed words", async () => {
    const at = site(kind);
    const [first, again] = [await picture(at, kind), await picture(at, kind)];
    expect([first, again].map((r) => r.logged.map(({ outcome, reason, status }) => [outcome, reason, status]))).toEqual([[["page_ok", "picture_drawn", 200]], [["page_ok", "picture_kept", 200]]]);
    expect(again.file).toEqual(first.file);
    expect(JSON.stringify([first.logged, again.logged])).not.toMatch(/a-first-title|A first title/);
    const version = first.headers["etag"]?.replaceAll('"', "");
    expect(await (await caches.open("overture-pictures-local")).match(`${at.origin}/pictures/${version}`)).toBeDefined();
  });

  it("then HEAD and a browser that has it make the page's read, and draw nothing", async () => {
    const at = site(kind);
    const { image } = headOf((await page(at, kind)).text);
    const etag = `"${image.split("?v=")[1]}"`;
    const reads = at.s.asked;
    expect(
      await pictureCacheUsed(async () => {
        const head = await picture(at, kind, { method: "HEAD" });
        expect([head.status, head.file.length, head.headers["etag"], head.logged[0]?.reason]).toEqual([200, 0, etag, "picture_unsent"]);
        for (const has of [`"other", W/${etag}`, "*"]) {
          const same = await picture(at, kind, { headers: { "if-none-match": has } });
          expect([same.status, same.file.length, same.headers["cache-control"]]).toEqual([304, 0, REVALIDATE]);
          expect(same.logged.map(({ reason, status }) => [reason, status])).toEqual([["picture_unsent", 304]]);
        }
      }),
    ).toBe(false);
    expect(at.s.asked).toBe(reads + 3);
    expect((await picture(at, kind, { method: "POST" })).status).toBe(405);
  });

  it("then a drawing that fails is an error at the picture's address only: its page is still whole, and nothing broken is kept", async () => {
    const at = site(kind);
    vi.stubGlobal("CompressionStream", class { constructor() { throw new Error("no drawing"); } });
    try {
      expect((await page(at, kind)).status).toBe(200);
      await expect(picture(at, kind)).rejects.toThrow("no drawing");
    } finally {
      vi.unstubAllGlobals();
    }
    const again = await picture(at, kind);
    expect([again.status, again.logged[0]?.reason, sizeOf(again.file)]).toEqual([200, "picture_drawn", A_PICTURE]);
  });

  it("then a stale Copy's title is still its picture, as its page still shows it", async () => {
    const at = site(kind);
    await at.keep(600);
    at.s.got = failed("transport");
    const shown = await page(at, kind);
    expect([shown.status, shown.text.includes("As of ")]).toEqual([200, true]);
    const got = await picture(at, kind);
    expect([got.status, got.headers["cache-control"], sizeOf(got.file)]).toEqual([200, shown.headers["cache-control"], A_PICTURE]);
  });

  it("security: then nothing in the request changes it", async () => {
    const at = site(kind);
    const plain = await picture(at, kind);
    const crafted = await visit(at.env, `/${kind}/${at.slug}.png?v=other&title=Evil`, { headers: { "x-forwarded-host": "evil.example", accept: "text/markdown" } });
    expect([crafted.headers, crafted.file]).toEqual([plain.headers, plain.file]);
  });
});

// ------------------------------------------------ closed when its page is

/** What makes a page not show its title. `status` is the page's. */
const CLOSED: readonly [string, number, readonly Kind[], (at: Site, kind: Kind) => void][] = [
  ["it was never published, or was unpublished", 404, KINDS, ({ s }) => (s.got = refused("not_found"))],
  ["Fugue refuses", 503, KINDS, ({ s }) => (s.got = { read: { type: "opaque" }, code: "opaque" })],
  ["Fugue fails, with no Copy", 503, KINDS, ({ s }) => (s.got = failed("transport"))],
  ["the Page has nothing left to show", 404, ["pages"], ({ s, slug }) => (s.got = found(aPage(slug, TITLE, { items: [panelItem("secret.thing")] })))],
  ["Cadence doesn't offer Fugue", 404, KINDS, ({ s }, kind) => (kind === "posts" ? (s.live = []) : (s.whole = () => ({ lockdown: "off", plan: "not_found" })))],
  ["Fugue is Disabled", 503, KINDS, ({ s }) => (s.state = "Disabled")],
  ["Lockdown is on", 503, KINDS, ({ s }) => (s.whole = () => ({ lockdown: "on" }))],
  ["Lockdown is unknown", 503, KINDS, ({ s }) => (s.whole = () => ({ lockdown: "unknown" }))],
];
const closed = CLOSED.flatMap(([why, status, kinds, close]) => kinds.map((kind) => [kind, why, status, close] as const));

describe("security: given a title its page doesn't show", () => {
  it.each(closed)("then under /%s/, when %s, the picture has the page's %i, kept by nobody, with nothing of the title, drawn or already kept", async (kind, why, status, close) => {
    for (const before of ["never drawn", "kept"] as const) {
      const at = site(kind);
      let etag = '"none"';
      if (before === "kept") {
        const drawn = await picture(at, kind);
        expect(drawn.status).toBe(200);
        etag = drawn.headers["etag"] ?? "";
        // Within its fresh time an unpublished page's Copy still shows (D-402), so it is taken away.
        await at.forget();
      }
      close(at, kind);
      const label = `${why}, ${before}`;
      const shown = await page(at, kind);
      expect([shown.status, headOf(shown.text)], label).toEqual([status, { image: "", alt: "", data: null }]);
      expect(
        await pictureCacheUsed(async () => {
          for (const init of [{}, { method: "HEAD" }, { headers: { "if-none-match": etag } }]) {
            const got = await picture(at, kind, init);
            expect([got.status, got.headers["cache-control"], got.headers["retry-after"], got.headers["etag"]], label).toEqual([status, NO_STORE, shown.headers["retry-after"], undefined]);
            expect(sizeOf(got.file), label).not.toEqual(A_PICTURE);
            expect(JSON.stringify([got.headers, got.text, got.logged]), label).not.toMatch(/first.title/i);
            if (status === 404 && init.method === undefined) expect(answerOf(got), label).toEqual(answerOf(await visit(at.env, "/nowhere")));
          }
        }),
        label,
      ).toBe(false);
    }
  });

  it.each(KINDS)("then under /%s/, with Lockdown on or unknown or Fugue Disabled, no Copy however fresh gives its picture", async (kind) => {
    for (const close of [(at: Site) => (at.s.whole = () => ({ lockdown: "on" })), (at: Site) => (at.s.whole = () => ({ lockdown: "unknown" })), (at: Site) => (at.s.state = "Disabled")]) {
      const at = site(kind);
      await at.keep(1);
      expect((await picture(at, kind)).status).toBe(200);
      close(at);
      const got = await picture(at, kind);
      expect([got.status, got.headers["cache-control"], got.file.length < 200]).toEqual([503, NO_STORE, true]);
    }
  });

  it.each<[Kind, string, Record<string, unknown>, boolean]>([
    ["pages", "PAGES is off", { PAGES: "" }, true],
    ["posts", "PAGES is off", { PAGES: "" }, true],
    ["posts", "the blog isn't open", {}, false],
    ["posts", "Fugue isn't live", { LIVE_COMPONENTS: JSON.stringify(["fermata", "cadence", "overture"]) }, true],
  ])("then under /%s/, while %s, the picture is the ordinary 404 and nothing is read, drawn or looked up", async (kind, _, over, open) => {
    const at = site(kind, over);
    const nowhere = await visit(at.env, "/nowhere", { open });
    expect(await pictureCacheUsed(async () => expect(answerOf(await picture(at, kind, { open }))).toEqual(answerOf(nowhere)))).toBe(false);
    expect([at.s.asked, at.s.reads.length]).toEqual([0, 0]);
  });
});

describe("security: given many requests for pictures of slugs that don't exist", () => {
  it.each(KINDS)("then under /%s/ each costs the one read its page costs, and nothing is drawn or stored", async (kind) => {
    const at = site(kind);
    at.s.got = refused("not_found");
    expect(
      await pictureCacheUsed(async () => {
        for (let i = 0; i < 20; i++) expect((await visit(at.env, `/${kind}/none-${i}.png`)).status).toBe(404);
      }),
    ).toBe(false);
    expect(at.s.asked).toBe(20);
  });
});

describe("given every answer, every Copy and every state of a Post (the plan's status table)", () => {
  it.each(TABLE)("then with the read %s and the Copy %s its picture has its page's status", async (what, copy) => {
    for (const state of ["Online", "Degraded", "Disabled"] as const) {
      const at = site("posts");
      at.s.state = state;
      answering(at.s, what);
      const env = deploy(at.s);
      // The Worker's own stale limit is a day.
      const age = copy === "old" ? 86_401 : COPIES[copy];
      if (age !== null) await copyStore("local", lastOrigin(), PAGE_TIMES.copyStaleSecs).put(at.key, { madeAt: Math.floor(Date.now() / 1000) - age, value: aPost(at.slug) });
      const got = await visit(env, `/posts/${at.slug}.png`);
      const { status } = expected(what, state, copy);
      expect([got.status, got.headers["cache-control"], got.headers["retry-after"] !== undefined, sizeOf(got.file)?.[0] === A_PICTURE[0]], state).toEqual([status, status === 200 ? REVALIDATE : NO_STORE, status === 503, status === 200]);
    }
  });
});

describe("given a Page whose Panels can't be planned", () => {
  it("then its picture is there as the page is, and kept by nobody, as the page", async () => {
    const at = site("pages");
    const env = deploy({ readSource: at.s.readSource, readPage: () => bytes({ lockdown: "off", problem: "bad_request" }) });
    const [shown, got] = [await visit(env, `/pages/${at.slug}`), await visit(env, `/pages/${at.slug}.png`)];
    expect([shown.status, shown.headers["cache-control"]]).toEqual([200, NO_STORE]);
    expect([got.status, got.headers["cache-control"], sizeOf(got.file)]).toEqual([200, NO_STORE, A_PICTURE]);
    expect(got.logged[0]).toMatchObject({ outcome: "page_degraded", reason: "problem:picture_drawn" });
  });
});

describe("given the Page in Slot home", () => {
  it("then at its own address and at / it names the site's picture, and its own picture still answers with its title", async () => {
    const at = site("pages");
    at.s.got = found(aPage(at.slug, TITLE, { slot: "home" }));
    for (const path of [`/pages/${at.slug}`, "/"]) expect(headOf((await visit(at.env, path)).text).image, path).toMatch(/\/connect\/assets\/site-preview\.png\?v=/);
    expect(sizeOf((await picture(at, "pages")).file)).toEqual(A_PICTURE);
  });
});

describe("given a page that isn't one Post's or Page's", () => {
  it("then the list of Posts names the site's picture and has none of its own", async () => {
    const at = site("posts");
    expect((await visit(at.env, "/posts.png")).status).toBe(404);
    expect((await visit(at.env, `/posts/${at.slug}.png.md`)).status).toBe(404);
  });
});
