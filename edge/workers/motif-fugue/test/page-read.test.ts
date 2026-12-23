// FUG-0014 PR 3, through a real FugueMotif over local D1 and R2: the public
// fugue.page Tool. A Page reaches a reader only through the signed Page
// index, by slug or by Slot; anything else is the one not-found answer.
// Security scenarios first (D-35), then acceptance in the story's words
// (D-32). Every value is synthetic.
import { beforeEach, describe, expect, it } from "vitest";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { DB, POSTS, type ToolResult, body, call, callLogged, fugueClaims, fugueWith, reset, sha256, signIndex } from "./fixtures/world.ts";
import { sign } from "./helpers.ts";

beforeEach(reset);

const OWNER_SCOPES = ["fugue:read", "fugue:read_private", "fugue:write"];
const INVALID = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
const UNAVAILABLE = { kind: "err", code: "unavailable", message: "unavailable" };
const PAST = { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" };
const SIGNING_KEY = JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid });

type Caller = { call(s: string, t: string, a: string): Promise<string> };

function fugue(over: Record<string, unknown> = {}) {
  return fugueWith({ FUGUE_INDEX_SIGNING_KEY: SIGNING_KEY, ...over });
}

async function asOwner(m: Caller, tool: string, args: unknown): Promise<ToolResult> {
  const signed = await sign(fugueClaims({ subject: OWNER_SUBJECT, scopes: OWNER_SCOPES }));
  return JSON.parse(await m.call(signed, tool, JSON.stringify(args))) as ToolResult;
}

function page(slug: string, words = "Build things that leave power with people.", revision = 1): Record<string, unknown> {
  return {
    slug,
    title: "Welcome",
    ...PAST,
    revision,
    blocks: [
      { kind: "text", text: words },
      { kind: "panel", panel: "fugue.read", args: { slug: "hello-world" } },
      { kind: "panel", panel: "fugue.latest", args: {} },
    ],
  };
}

/** Drafts and publishes the Page over generation `replaces`; its version. */
async function publish(m: Caller, slug: string, replaces: number, slot?: "home" | "none", words?: string, revision = 1): Promise<string> {
  const version = body<{ version: string }>(await asOwner(m, "fugue.draft_page", { page: page(slug, words, revision) })).version;
  const r = body<{ done: boolean }>(await asOwner(m, "fugue.publish_page", { slug, version, replaces, ...(slot === undefined ? {} : { slot }) }));
  expect(r.done).toBe(true);
  return version;
}

/** The one not-found answer, as fugue.read gives it for a slug never published. */
async function notFoundAnswer(m: Caller): Promise<string> {
  return JSON.stringify(await call(m, "fugue.read", { slug: "never-published" }));
}

// ------------------------------------------------------------ security

describe("security: fugue.page with both or neither of slug and slot, or an unknown Slot, answers invalid_arguments and reads nothing", () => {
  it("given each bad address, then invalid_arguments, even with the Page floor unreadable", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    // With the floor row gone, any read of the Page index answers unavailable: invalid_arguments shows nothing was read.
    await DB.prepare("DELETE FROM page_index_state").run();
    expect(await call(fugue(), "fugue.page", { slot: "home" })).toEqual(UNAVAILABLE);
    for (const args of [
      {},
      { slug: "welcome", slot: "home" },
      { slot: "none" },
      { slot: "Home" },
      { slot: "footer" },
      { slot: null },
      { slug: 7 },
      { slug: "a".repeat(65) },
      { slug: "welcome", extra: 1 },
    ]) {
      expect(await call(fugue(), "fugue.page", args), JSON.stringify(args)).toEqual(INVALID);
    }
  });
});

describe("security: fugue.page with a slug outside fugue-core's slug form answers invalid_arguments, whether or not a Page was ever published", () => {
  // Bad: empty, upper case, a path, a space, a leading, trailing or doubled dash, a dot, an underscore, a percent, non-ASCII, 65 characters.
  const BAD = ["", "Welcome", "../etc", "a b", "-x", "x-", "a--b", "a.b", "a_b", "a%2f", "caf\u00e9", "a".repeat(65)];
  // Good but never published: the core reads each, so they answer not-found, never internal.
  const GOOD = ["a", "0", "a-1-b", "a".repeat(64)];

  it("given no Page index, then each bad slug answers invalid_arguments and each good one not-found", async () => {
    const missing = await notFoundAnswer(fugue());
    for (const slug of BAD) expect(await call(fugue(), "fugue.page", { slug }), slug).toEqual(INVALID);
    for (const slug of GOOD) expect(JSON.stringify(await call(fugue(), "fugue.page", { slug })), slug).toBe(missing);
  });

  it("given welcome published into home, then each bad slug still answers invalid_arguments and each good one not-found", async () => {
    const m = fugue();
    const missing = await notFoundAnswer(m);
    await publish(m, "welcome", 0, "home");
    for (const slug of BAD) expect(await call(fugue(), "fugue.page", { slug }), slug).toEqual(INVALID);
    for (const slug of GOOD) expect(JSON.stringify(await call(fugue(), "fugue.page", { slug })), slug).toBe(missing);
  });
});

describe("security: a Page planted in D1 or R2 without a signed Page index entry is never served", () => {
  it("given a Page draft and its text in R2 but no index entry, then the one not-found answer, by slug and by Slot", async () => {
    const m = fugue();
    const version = body<{ version: string }>(await asOwner(m, "fugue.draft_page", { page: page("welcome") })).version;
    const row = await DB.prepare("SELECT body FROM page_drafts WHERE slug = 'welcome'").first<{ body: string }>();
    await POSTS.put(`pages/${version}`, row?.body ?? "");
    const missing = await notFoundAnswer(m);
    expect(JSON.stringify(await call(m, "fugue.page", { slug: "welcome" }))).toBe(missing);
    expect(JSON.stringify(await call(m, "fugue.page", { slot: "home" }))).toBe(missing);
  });

  it("given the listed version's text changed in R2, then the one not-found answer and the changed words never come back", async () => {
    const m = fugue();
    const version = await publish(m, "welcome", 0, "home");
    const text = (await (await POSTS.get(`pages/${version}`))?.text()) ?? "";
    await POSTS.put(`pages/${version}`, text.replace("Build things", "Planted words"));
    const r = await call(fugue(), "fugue.page", { slot: "home" });
    expect(JSON.stringify(r)).toBe(await notFoundAnswer(m));
    expect(JSON.stringify(r)).not.toContain("Planted words");
  });

  it("given a Post index written as the Page index, a Page index under another key, or an older one put back, then the one not-found answer", async () => {
    const m = fugue();
    const missing = await notFoundAnswer(m);
    await publish(m, "welcome", 0, "home");
    const first = (await (await POSTS.get("pages/index/current"))?.text()) ?? "";
    await publish(m, "about", 1);
    await POSTS.put("pages/index/current", first);
    expect(JSON.stringify(await call(fugue(), "fugue.page", { slot: "home" }))).toBe(missing);
    await POSTS.put("pages/index/current", await signIndex(JSON.stringify({ environment: "staging", generation: 9, posts: [], unpublished: [] })));
    expect(JSON.stringify(await call(fugue(), "fugue.page", { slug: "welcome" }))).toBe(missing);
    const { TEST_KEY } = await import("@polyphony/testkit/claims");
    const other = JSON.stringify({ environment: "staging", generation: 9, pages: [], unpublished: [] });
    await POSTS.put("pages/index/current", await signIndex(other, TEST_KEY, INDEX_KEY.kid, "fugue-page-index-v1"));
    expect(JSON.stringify(await call(fugue(), "fugue.page", { slug: "welcome" }))).toBe(missing);
  });

  it("given a cached Page index in this isolate, when an older one is put back, then the floor still refuses it", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    const first = (await (await POSTS.get("pages/index/current"))?.text()) ?? "";
    // The reader caches generation 1; another isolate publishes generation 2 (floor 2); the first index is put back.
    const reader = fugue();
    expect(body<{ body: { slug: string } }>(await call(reader, "fugue.page", { slot: "home" })).body.slug).toBe("welcome");
    await publish(m, "about", 1, "home");
    const current = (await (await POSTS.get("pages/index/current"))?.text()) ?? "";
    await POSTS.put("pages/index/current", first);
    // The stored text is the one the reader cached, but the floor has moved past it.
    expect(JSON.stringify(await call(reader, "fugue.page", { slot: "home" }))).toBe(await notFoundAnswer(m));
    // Once the current index is back, the same reader serves it.
    await POSTS.put("pages/index/current", current);
    expect(body<{ body: { slug: string } }>(await call(reader, "fugue.page", { slot: "home" })).body.slug).toBe("about");
  });
});

// ------------------------------------------------------------ acceptance

describe("acceptance: fugue.page reads the published Page by slug or by Slot under fugue:read", () => {
  it("given welcome holding home, then by Slot and by slug its fields, Blocks and Panels, in the public frame", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    const bySlot = body<Record<string, unknown> & { body: Record<string, unknown> }>(await call(fugue(), "fugue.page", { slot: "home" }));
    expect(Object.keys(bySlot).sort()).toEqual(["about", "body", "licence", "source"]);
    expect(bySlot.body).toMatchObject({ slug: "welcome", title: "Welcome", revision: 1, slot: "home", ...PAST });
    expect(bySlot.body["blocks"]).toEqual([
      { type: "block", block: { kind: "text", text: expect.anything() as unknown } },
      { type: "panel", kind: "fugue.read", args: { slug: "hello-world" } },
      { type: "panel", kind: "fugue.latest", args: {} },
    ]);
    expect(bySlot.body["panels"]).toEqual({
      place: "home",
      blocks: [{ type: "own" }, { type: "panel", kind: "fugue.read", args: { slug: "hello-world" } }, { type: "panel", kind: "fugue.latest", args: {} }],
    });
    expect(JSON.stringify(bySlot)).toContain("Build things that leave power with people.");
    const bySlug = body<{ body: Record<string, unknown> }>(await call(fugue(), "fugue.page", { slug: "welcome" }));
    expect(bySlug.body["blocks"]).toEqual(bySlot.body["blocks"]);
    expect((bySlug.body["panels"] as { place: string }).place).toBe("path");
  });

  it("given home moved to about, then home answers about, and welcome still answers by slug with no Slot", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    await publish(m, "about", 1, "home", "About this site.");
    expect(body<{ body: { slug: string } }>(await call(fugue(), "fugue.page", { slot: "home" })).body.slug).toBe("about");
    const welcome = body<{ body: Record<string, unknown> }>(await call(fugue(), "fugue.page", { slug: "welcome" }));
    expect(welcome.body["slug"]).toBe("welcome");
    expect(welcome.body).not.toHaveProperty("slot");
  });

  it("given a Page's slug, then fugue.read never answers it: Pages and Posts keep apart", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    expect(JSON.stringify(await call(fugue(), "fugue.read", { slug: "welcome" }))).toBe(await notFoundAnswer(m));
  });

  it("given a log line, then it names the Tool and how many items, never the Page's words", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    const { result, raw, line } = await callLogged(fugue(), "fugue.page", { slot: "home" });
    expect(result.kind).toBe("ok");
    expect(line).toMatchObject({ tool: "fugue.page" });
    expect(raw).not.toContain("Build things");
  });
});

describe("acceptance: a missing, draft or unpublished Page answers the same not-found, and so does every Page before any is published", () => {
  it("given no Page index at all, then by slug and by Slot the one not-found answer, byte for byte", async () => {
    const m = fugue();
    const missing = await notFoundAnswer(m);
    expect(JSON.stringify(await call(m, "fugue.page", { slug: "welcome" }))).toBe(missing);
    expect(JSON.stringify(await call(m, "fugue.page", { slot: "home" }))).toBe(missing);
  });

  it("given a Page index listing nothing, a draft-only Page, an unpublished one and a slug never used, then the same bytes", async () => {
    const m = fugue();
    const missing = await notFoundAnswer(m);
    await publish(m, "welcome", 0, "home");
    expect(body<{ done: boolean }>(await asOwner(m, "fugue.unpublish_page", { slug: "welcome", replaces: 1 })).done).toBe(true);
    await asOwner(m, "fugue.draft_page", { page: page("about") });
    for (const args of [{ slug: "welcome" }, { slot: "home" }, { slug: "about" }, { slug: "never" }]) {
      expect(JSON.stringify(await call(fugue(), "fugue.page", args)), JSON.stringify(args)).toBe(missing);
    }
  });
});

describe("acceptance: fugue.page answers while Responses are closed (D-389 closes only readers' write Tools)", () => {
  it("given Responses closed, then the same answer as with them open", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    const open = await call(fugue({ FUGUE_RESPONSES: "open" }), "fugue.page", { slot: "home" });
    const closed = await call(fugue({ FUGUE_RESPONSES: "closed" }), "fugue.page", { slot: "home" });
    expect(closed.kind).toBe("ok");
    expect(closed).toEqual(open);
  });
});

describe("acceptance: a stored Page text is read by its listed version", () => {
  it("given the listed version's text missing from R2, then the one not-found answer", async () => {
    const m = fugue();
    const version = await publish(m, "welcome", 0, "home");
    await POSTS.delete(`pages/${version}`);
    expect(JSON.stringify(await call(fugue(), "fugue.page", { slug: "welcome" }))).toBe(await notFoundAnswer(m));
  });
});

// ------------------------------------------------------------ FU-877

/** The Page `page("welcome")` with `extra` Blocks after its own, published into home by a Fugue whose Panel list had them. */
async function publishedElsewhere(extra: unknown[]): Promise<void> {
  const own = page("welcome");
  const text = JSON.stringify({ ...own, blocks: [...(own["blocks"] as unknown[]), ...extra] });
  const version = await sha256(text);
  await POSTS.put(`pages/${version}`, text);
  const index = JSON.stringify({ environment: "staging", generation: 1, pages: [{ slug: "welcome", version, revision: 1, slot: "home" }], unpublished: [] });
  await POSTS.put("pages/index/current", await signIndex(index, INDEX_KEY, INDEX_KEY.kid, "fugue-page-index-v1"));
}

const GONE = { kind: "panel", panel: "site.later", args: { words: "zucchini-secretish" } };

describe("given a published Page holding a Panel of a kind this Fugue's list no longer has (FU-877)", () => {
  it.each([[{ slot: "home" }], [{ slug: "welcome" }]])("when read at %j, then the log's reason is panel-left-out, and the reader's bytes are those of the Page without it", async (at) => {
    await publishedElsewhere([]);
    const whole = await callLogged(fugue(), "fugue.page", at);
    expect(whole.line).toMatchObject({ tool: "fugue.page", outcome: "ok", reason: null });
    await publishedElsewhere([GONE]);
    const cut = await callLogged(fugue(), "fugue.page", at);
    expect(cut.line).toMatchObject({ tool: "fugue.page", outcome: "ok", reason: "panel-left-out", counts: { items: 1 } });
    expect(JSON.stringify(cut.result)).toBe(JSON.stringify(whole.result));
  });

  it("security: then the log line never holds the kind, its arguments, the Page's words or its slug", async () => {
    await publishedElsewhere([GONE]);
    const { raw } = await callLogged(fugue(), "fugue.page", { slug: "welcome" });
    for (const banned of ["site.later", "zucchini", "Build things", "Welcome", "welcome"]) expect(raw).not.toContain(banned);
  });

  it("given the floor update failing too, then that is the reason: the lost Panel is logged again on the next read", async () => {
    await publishedElsewhere([GONE]);
    const failing = new Proxy(DB, {
      get(t, p) {
        const v = Reflect.get(t, p, t) as unknown;
        if (p !== "prepare" || typeof v !== "function") return typeof v === "function" ? (v as () => unknown).bind(t) : v;
        return (sql: string) => {
          if (sql.startsWith("UPDATE page_index_state")) throw new Error("D1 is down");
          return (v as (s: string) => unknown).call(t, sql);
        };
      },
    });
    const m = fugue({ DB: failing });
    expect((await callLogged(m, "fugue.page", { slot: "home" })).line).toMatchObject({ outcome: "ok", reason: "floor-update-failed" });
    expect((await callLogged(fugue(), "fugue.page", { slot: "home" })).line).toMatchObject({ outcome: "ok", reason: "panel-left-out" });
  });
});
