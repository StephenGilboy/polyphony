// FUG-0014 PR 2b, through a real FugueMotif over local D1 and R2: the
// Owner's Page Tools (fugue.draft_page, show_page_draft, discard_page_draft,
// publish_page, unpublish_page, pages). Security scenarios first (D-35),
// then acceptance in the story's words (D-32). Every value is synthetic.
import { beforeEach, describe, expect, it } from "vitest";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { DB, PAGE_TOOLS, POSTS, type ToolResult, body, confirmed, count, fugueClaims, fugueWith, postText, putIndex, reset, sha256, signIndex } from "./fixtures/world.ts";
import { REFUSED, logsOf } from "./helpers.ts";

beforeEach(reset);

const OWNER_SCOPES = ["fugue:read", "fugue:read_private", "fugue:write"];
const NOT_FOUND = { kind: "err", code: "not_found", message: "not found" };
const UNAVAILABLE = { kind: "err", code: "unavailable", message: "unavailable" };
const INVALID = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
const PAST = { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" };
const SIGNING_KEY = JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid });

type Caller = Parameters<typeof confirmed>[0];

function fugue(over: Record<string, unknown> = {}) {
  return fugueWith({ FUGUE_INDEX_SIGNING_KEY: SIGNING_KEY, ...over });
}

async function asOwner(m: Caller, tool: string, args: unknown, over: Record<string, unknown> = {}): Promise<ToolResult> {
  // The Owner says yes to every question here; asking.test.ts holds the question itself.
  return confirmed(m, fugueClaims({ subject: OWNER_SUBJECT, scopes: OWNER_SCOPES, ...over }), tool, args);
}

function page(slug: string, revision = 1, words = "Build things that leave power with people.", extra: unknown[] = []): Record<string, unknown> {
  return {
    slug,
    title: "Welcome",
    ...PAST,
    revision,
    blocks: [{ kind: "text", text: words }, { kind: "panel", panel: "fugue.latest", args: {} }, ...extra],
  };
}

/** Drafts the Page and gives its version. */
async function draft(m: Caller, slug: string, revision = 1, words?: string): Promise<string> {
  return body<{ version: string }>(await asOwner(m, "fugue.draft_page", { page: page(slug, revision, words) })).version;
}

/** Drafts and publishes the Page with `slot` over generation `replaces`: the answer. */
async function publish(m: Caller, slug: string, replaces: number, slot?: "home" | "none", revision = 1): Promise<Record<string, unknown>> {
  const version = await draft(m, slug, revision);
  return body(await asOwner(m, "fugue.publish_page", { slug, version, replaces, ...(slot === undefined ? {} : { slot }) }));
}

async function pageIndexText(): Promise<string | undefined> {
  const o = await POSTS.get("pages/index/current");
  return o === null ? undefined : o.text();
}

async function r2Keys(): Promise<string[]> {
  return (await POSTS.list()).objects.map((o) => o.key).sort();
}

async function pageFloor(): Promise<number | undefined> {
  return (await DB.prepare("SELECT generation FROM page_index_state WHERE id = 1").first<{ generation: number }>())?.generation;
}

/** Plants a Page draft row straight into D1. */
async function plant(slug: string, text: string, version: string): Promise<void> {
  await DB.prepare("INSERT INTO page_drafts (slug, body, body_sha256, updated_at) VALUES (?1, ?2, ?3, 1) ON CONFLICT (slug) DO UPDATE SET body = excluded.body, body_sha256 = excluded.body_sha256")
    .bind(slug, text, version)
    .run();
}

const GOOD_ARGS: [string, unknown][] = [
  ["fugue.draft_page", { page: page("welcome") }],
  ["fugue.show_page_draft", { slug: "welcome" }],
  ["fugue.discard_page_draft", { slug: "welcome" }],
  ["fugue.publish_page", { slug: "welcome", version: "a".repeat(64), replaces: 0, slot: "home" }],
  ["fugue.unpublish_page", { slug: "welcome", replaces: 0 }],
  ["fugue.pages", {}],
];

// ------------------------------------------------------------ security

describe("security: only the Owner, with the Tool's Scope, reaches a Page Tool", () => {
  it("the cases below call every Page Tool", () => {
    expect(GOOD_ARGS.map(([t]) => t).sort()).toEqual([...PAGE_TOOLS].sort());
  });

  it("given Public claims (fugue:read only), then not_found for each Page Tool and nothing is written", async () => {
    const m = fugue();
    for (const [tool, args] of GOOD_ARGS) expect(await asOwner(m, tool, args, { scopes: ["fugue:read"] }), tool).toEqual(NOT_FOUND);
    expect(await count("page_drafts")).toBe(0);
    expect(await r2Keys()).toEqual([]);
  });

  it("given every Private Scope for a Subject that isn't the Owner, then the fixed refusal and nothing is written", async () => {
    const m = fugue();
    for (const [tool, args] of GOOD_ARGS) expect(await asOwner(m, tool, args, { subject: `${"S".repeat(42)}A` }), tool).toEqual(REFUSED);
    expect(await count("page_drafts")).toBe(0);
    expect(await r2Keys()).toEqual([]);
  });

  it("given a Slot word outside the list, an extra member, or a page that isn't an object, then invalid_arguments and nothing is read or written", async () => {
    const m = fugue();
    const version = await draft(m, "welcome");
    expect(await asOwner(m, "fugue.publish_page", { slug: "welcome", version, replaces: 0, slot: "sidebar" })).toEqual(INVALID);
    expect(await asOwner(m, "fugue.publish_page", { slug: "welcome", version, replaces: 0, slot: "Home" })).toEqual(INVALID);
    expect(await asOwner(m, "fugue.show_page_draft", { slug: "welcome", slot: null })).toEqual(INVALID);
    expect(await asOwner(m, "fugue.unpublish_page", { slug: "welcome", replaces: 0, slot: "home" })).toEqual(INVALID);
    expect(await asOwner(m, "fugue.draft_page", { page: "{}" })).toEqual(INVALID);
    expect(await asOwner(m, "fugue.pages", { all: true })).toEqual(INVALID);
    expect(await r2Keys()).toEqual([]);
  });
});

describe("security: fugue.draft_page takes a whole document, and no more (KIT-0002's review)", () => {
  it("given arguments over 256 KiB, then invalid_arguments before they are parsed; between 64 and 256 KiB they reach the core", async () => {
    const m = fugue();
    // Exactly the bound, and one byte over it: only the first is read, and the core refuses its document.
    const pad = (bytes: number) => ({ page: { pad: "x".repeat(bytes - JSON.stringify({ page: { pad: "" } }).length) } });
    expect(await asOwner(m, "fugue.draft_page", pad(256 * 1024 + 1))).toEqual(INVALID);
    expect(body(await asOwner(m, "fugue.draft_page", pad(256 * 1024)))).toMatchObject({ stored: false });
    const block = { kind: "text", text: "Long ".repeat(3_000).trim() };
    const wide = page("welcome", 1, "Words.", [block, block, block, block, block]);
    expect(JSON.stringify(wide).length).toBeGreaterThan(64 * 1024);
    expect(body(await asOwner(m, "fugue.draft_page", { page: wide }))).toMatchObject({ stored: true });
    expect(await count("page_drafts")).toBe(1);
  });
});

describe("security: a Page draft is checked in Rust, and only checked bytes that hash to the named version are signed", () => {
  it("given a Panel naming an Owner Tool or another Page, then refused by path and rule, nothing stored, the kind never echoed", async () => {
    const m = fugue();
    const owner = page("welcome", 1, "Words.", [{ kind: "panel", panel: "fugue.drafts", args: {} }]);
    const r = await asOwner(m, "fugue.draft_page", { page: owner });
    expect(body(r)).toEqual({ stored: false, findings: [{ path: "$.blocks[2]", rule: "unknown_panel_kind" }] });
    const nested = page("welcome", 1, "Words.", [{ kind: "panel", panel: "fugue.page", args: { slug: "about" } }]);
    expect(body(await asOwner(m, "fugue.draft_page", { page: nested }))).toEqual({ stored: false, findings: [{ path: "$.blocks[2]", rule: "panel_source" }] });
    expect(await count("page_drafts")).toBe(0);
  });

  it("given a planted Page draft holding a Poll, when published under its own hash, then interactive_on_page and nothing is written", async () => {
    const m = fugue();
    const poll = { kind: "poll", id: "pick", question: "Which?", choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] };
    const planted = JSON.stringify(page("welcome", 1, "Words.", [poll]));
    const version = await sha256(planted);
    await plant("welcome", planted, version);
    const r = body(await asOwner(m, "fugue.publish_page", { slug: "welcome", version, replaces: 0, slot: "home" }));
    expect(r).toEqual({ done: false, refusal: "refused", findings: [{ path: "$.blocks[2]", rule: "interactive_on_page" }] });
    expect(await r2Keys()).toEqual([]);
    expect(await pageFloor()).toBe(0);
  });

  it("given a Page draft replaced in D1 after the Owner read it, when he publishes his version, then hash_mismatch and nothing is written", async () => {
    const m = fugue();
    const read = await draft(m, "welcome");
    await draft(m, "welcome", 1, "Planted words.");
    const r = body(await asOwner(m, "fugue.publish_page", { slug: "welcome", version: read, replaces: 0 }));
    expect(r).toEqual({ done: false, refusal: "refused", findings: [{ path: "$", rule: "hash_mismatch" }] });
    expect(await r2Keys()).toEqual([]);
  });
});

describe("security: a Page index Fugue didn't sign, a Post index, or an older Page index put back is never built on", () => {
  it("given a signed Post index written as the Page index, then unavailable and nothing is written", async () => {
    const m = fugue();
    const version = await draft(m, "welcome");
    const post = await signIndex(JSON.stringify({ environment: "staging", generation: 1, posts: [], unpublished: [] }));
    await POSTS.put("pages/index/current", post);
    expect(await asOwner(m, "fugue.publish_page", { slug: "welcome", version, replaces: 1 })).toEqual(UNAVAILABLE);
    expect(await asOwner(m, "fugue.pages", {})).toEqual(UNAVAILABLE);
    expect(await pageIndexText()).toBe(post);
  });

  it("given a Page index signed with the right tag by another key, then unavailable", async () => {
    const m = fugue();
    const { TEST_KEY } = await import("@polyphony/testkit/claims");
    const json = JSON.stringify({ environment: "staging", generation: 1, pages: [], unpublished: [] });
    await POSTS.put("pages/index/current", await signIndex(json, TEST_KEY, INDEX_KEY.kid, "fugue-page-index-v1"));
    expect(await asOwner(m, "fugue.pages", {})).toEqual(UNAVAILABLE);
  });

  it("given an older Page index put back after two publishes, then the Page floor refuses it; the Post index's floor is untouched", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    const first = await pageIndexText();
    await publish(m, "about", 1);
    expect(await pageFloor()).toBe(2);
    await POSTS.put("pages/index/current", first ?? "");
    expect(await asOwner(m, "fugue.pages", {})).toEqual(UNAVAILABLE);
    expect(await asOwner(m, "fugue.publish_page", { slug: "contact", version: await draft(m, "contact"), replaces: 1 })).toEqual(UNAVAILABLE);
    expect((await DB.prepare("SELECT generation FROM index_state WHERE id = 1").first<{ generation: number }>())?.generation).toBe(0);
  });

  it("given a stale replaces after a Post publish, then replaces_stale: a Post publish never moves the Page index", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    const version = await draft(m, "about");
    const other = await pageIndexText();
    await putIndex(await signIndex(JSON.stringify({ environment: "staging", generation: 1, posts: [], unpublished: [] })));
    expect(await pageIndexText()).toBe(other);
    expect(body(await asOwner(m, "fugue.publish_page", { slug: "about", version, replaces: 0 }))).toEqual({ done: false, refusal: "replaces_stale", generation: 1 });
  });

  it("given two first Page publishes racing from the same read, then exactly one index is written and the other is replaces_stale", async () => {
    const a = fugue();
    const b = fugue();
    const va = await draft(a, "welcome");
    const vb = await draft(b, "about");
    const answers = await Promise.all([
      asOwner(a, "fugue.publish_page", { slug: "welcome", version: va, replaces: 0, slot: "home" }),
      asOwner(b, "fugue.publish_page", { slug: "about", version: vb, replaces: 0, slot: "home" }),
    ]);
    const done = answers.map((r) => body<{ done: boolean; refusal?: string }>(r));
    expect(done.filter((d) => d.done)).toHaveLength(1);
    expect(done.filter((d) => !d.done).map((d) => d.refusal)).toEqual(["replaces_stale"]);
    // The winner's Page text is under pages/<its version>; the loser's bytes may be
    // there too (content-addressed, written before the swap), but no index lists them.
    const winner = done[0]?.done === true ? va : vb;
    expect(await r2Keys()).toContain(`pages/${winner}`);
    expect(await pageFloor()).toBe(1);
    const listed = body<{ pages: { slug: string }[]; generation: number }>(await asOwner(fugue(), "fugue.pages", {}));
    expect(listed.generation).toBe(1);
    expect(listed.pages.map((p) => p.slug)).toEqual([winner === va ? "welcome" : "about"]);
  });
});

describe("security: a Page draft row that isn't what draft_page stores is never shown", () => {
  it("given a planted row the core refuses, one that isn't canonical, or one under another slug, when shown, then unavailable and its text never comes back", async () => {
    const m = fugue();
    const poll = { kind: "poll", id: "pick", question: "Planted question?", choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] };
    const refused = JSON.stringify(page("welcome", 1, "Words.", [poll]));
    await plant("welcome", refused, await sha256(refused));
    const r = await asOwner(m, "fugue.show_page_draft", { slug: "welcome" });
    expect(r).toEqual(UNAVAILABLE);
    expect(JSON.stringify(r)).not.toContain("Planted question");
    // Valid, but with its keys in an order the core never prints.
    const reordered = JSON.stringify({ blocks: page("welcome").blocks, ...page("welcome"), slug: "welcome" });
    await plant("welcome", reordered, await sha256(reordered));
    expect(await asOwner(m, "fugue.show_page_draft", { slug: "welcome" })).toEqual(UNAVAILABLE);
    await draft(m, "about");
    await DB.prepare("UPDATE page_drafts SET slug = 'moved' WHERE slug = 'about'").run();
    expect(await asOwner(m, "fugue.show_page_draft", { slug: "moved" })).toEqual(UNAVAILABLE);
  });
});

describe("security: the run's own signing key never goes into a Page", () => {
  it("given a Page holding the signing key's private part, when drafted, then run_credential by path and rule, nothing stored, never echoed or logged", async () => {
    const d = INDEX_KEY.jwk.d ?? "";
    let r: ToolResult | undefined;
    const lines = await logsOf(async () => {
      r = await asOwner(fugue(), "fugue.draft_page", { page: page("welcome", 1, `Key ${d}.`) });
    });
    expect(body(r as ToolResult)).toEqual({ stored: false, findings: [{ path: "$.blocks[0].text", rule: "run_credential" }] });
    expect(JSON.stringify(r)).not.toContain(d);
    expect(lines.join("\n")).not.toContain(d);
    expect(await count("page_drafts")).toBe(0);
  });

  it("given a planted Page draft holding the signing key's private part, when published, then run_credential and nothing is written", async () => {
    const d = INDEX_KEY.jwk.d ?? "";
    // The core's canonical print with a placeholder in a Code Block, then d
    // put in its place: a row only a D1 write could make.
    const plain = fugueWith({ FUGUE_INDEX_SIGNING_KEY: undefined });
    const placeholder = "placeholder for the key";
    await asOwner(plain, "fugue.draft_page", { page: page("welcome", 1, "Words.", [{ kind: "code", text: placeholder }]) });
    const row = await DB.prepare("SELECT body FROM page_drafts WHERE slug = 'welcome'").first<{ body: string }>();
    expect(row?.body).toContain(placeholder);
    const planted = (row?.body ?? "").replace(placeholder, d);
    const version = await sha256(planted);
    await plant("welcome", planted, version);
    let r: ToolResult | undefined;
    const lines = await logsOf(async () => {
      r = await asOwner(fugue(), "fugue.publish_page", { slug: "welcome", version, replaces: 0, slot: "home" });
    });
    expect(body(r as ToolResult)).toEqual({ done: false, refusal: "refused", findings: [{ path: "$.blocks[2].text", rule: "run_credential" }] });
    expect(JSON.stringify(r)).not.toContain(d);
    expect(lines.join("\n")).not.toContain(d);
    expect(await r2Keys()).toEqual([]);
    expect(await pageFloor()).toBe(0);
  });
});

// ------------------------------------------------------------ acceptance

describe("acceptance: before any Page is published", () => {
  it("then fugue.pages answers exactly the empty Pages, drafts and Slots, and the fixed text", async () => {
    const r = await asOwner(fugue(), "fugue.pages", {});
    expect(r).toEqual({
      kind: "ok",
      content: [
        { type: "text", text: JSON.stringify({ pages: [], drafts: [], slots: { home: null } }) },
        { type: "text", text: "No Pages yet." },
      ],
    });
  });
});

describe("acceptance: once every Page is unpublished", () => {
  it("then fugue.pages answers the empty Pages, drafts and Slots with the generation to replace, and the fixed text", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    expect(body(await asOwner(m, "fugue.unpublish_page", { slug: "welcome", replaces: 1 }))).toMatchObject({ done: true, generation: 2 });
    expect(await asOwner(m, "fugue.pages", {})).toEqual({
      kind: "ok",
      content: [
        { type: "text", text: JSON.stringify({ generation: 2, pages: [], drafts: [], slots: { home: null } }) },
        { type: "text", text: "No Pages yet." },
      ],
    });
  });
});

describe("acceptance: the Owner drafts, previews and publishes Pages into the home Slot", () => {
  it("given a Page draft, then it is stored with its version and a new diff; show_page_draft with home names the Slot it would take", async () => {
    const m = fugue();
    const r = body<{ stored: boolean; version: string; diff: { status: string; slots: unknown[] } }>(await asOwner(m, "fugue.draft_page", { page: page("welcome") }));
    expect(r.stored).toBe(true);
    expect(r.diff.status).toBe("new");
    expect(r.diff.slots).toEqual([]);
    const shown = body<{ version: string; diff: { slots: unknown[] } }>(await asOwner(m, "fugue.show_page_draft", { slug: "welcome", slot: "home" }));
    expect(shown.version).toBe(r.version);
    expect(shown.diff.slots).toEqual([{ slot: "home", from: null, to: "welcome" }]);
    expect(body(await asOwner(m, "fugue.pages", {}))).toEqual({ pages: [], drafts: [{ slug: "welcome", version: r.version, updated_at: expect.any(Number) }], slots: { home: null } });
  });

  it("given welcome in home, when about is published with home, then home moves, the answer says so, and welcome stays published", async () => {
    const m = fugue();
    const first = await publish(m, "welcome", 0, "home");
    expect(first).toMatchObject({ done: true, slug: "welcome", generation: 1, slots: [{ slot: "home", from: null, to: "welcome" }] });
    expect(await count("page_drafts")).toBe(0);
    const aboutVersion = await draft(m, "about");
    const preview = body<{ diff: { slots: unknown[] } }>(await asOwner(m, "fugue.show_page_draft", { slug: "about", slot: "home" }));
    expect(preview.diff.slots).toEqual([{ slot: "home", from: "welcome", to: "about" }]);
    const moved = body(await asOwner(m, "fugue.publish_page", { slug: "about", version: aboutVersion, replaces: 1, slot: "home" }));
    expect(moved).toEqual({ done: true, slug: "about", version: aboutVersion, generation: 2, slots: [{ slot: "home", from: "welcome", to: "about" }] });
    const listed = body<{ generation: number; pages: { slug: string; slot?: string }[]; slots: unknown }>(await asOwner(m, "fugue.pages", {}));
    expect(listed.generation).toBe(2);
    expect(listed.pages.map((p) => [p.slug, p.slot ?? null])).toEqual([
      ["welcome", null],
      ["about", "home"],
    ]);
    expect(listed.slots).toEqual({ home: "about" });
    expect(await pageFloor()).toBe(2);
    expect(await count("page_history")).toBe(2);
  });

  it("given the published version and no draft, when published again with slot none, then only the Slot changes: same version and revision, next generation", async () => {
    const m = fugue();
    const first = await publish(m, "welcome", 0, "home");
    const version = first["version"] as string;
    expect(await count("page_drafts")).toBe(0);
    const same = body(await asOwner(m, "fugue.publish_page", { slug: "welcome", version, replaces: 1, slot: "home" }));
    expect(same).toEqual({ done: true, unchanged: true, slug: "welcome", version, generation: 1 });
    const cleared = body(await asOwner(m, "fugue.publish_page", { slug: "welcome", version, replaces: 1, slot: "none" }));
    expect(cleared).toEqual({ done: true, slug: "welcome", version, generation: 2, slots: [{ slot: "home", from: "welcome", to: null }] });
    const listed = body<{ pages: unknown[]; slots: unknown }>(await asOwner(m, "fugue.pages", {}));
    expect(listed.pages).toEqual([{ slug: "welcome", version, revision: 1, url: "https://example.com/pages/welcome" }]);
    expect(listed.slots).toEqual({ home: null });
  });

  it("given a Page published without a slot, then it holds none; a new revision without slot keeps the Slot it holds", async () => {
    const m = fugue();
    expect(await publish(m, "welcome", 0)).toMatchObject({ generation: 1, slots: [] });
    await publish(m, "welcome", 1, "home");
    const kept = await publish(m, "welcome", 2, undefined, 2);
    expect(kept).toMatchObject({ generation: 3, slots: [] });
    expect(body<{ slots: unknown }>(await asOwner(m, "fugue.pages", {})).slots).toEqual({ home: "welcome" });
  });

  it("given the home Page, when unpublished, then home is free and another Page can take it", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    await publish(m, "about", 1);
    expect(body(await asOwner(m, "fugue.unpublish_page", { slug: "welcome", replaces: 2 }))).toEqual({ done: true, slug: "welcome", generation: 3, slots: [{ slot: "home", from: "welcome", to: null }] });
    expect(body<{ slots: unknown }>(await asOwner(m, "fugue.pages", {})).slots).toEqual({ home: null });
    const version = (await DB.prepare("SELECT version FROM page_history WHERE slug = 'about'").first<{ version: string }>())?.version;
    expect(body(await asOwner(m, "fugue.publish_page", { slug: "about", version, replaces: 3, slot: "home" }))).toMatchObject({ generation: 4, slots: [{ slot: "home", from: null, to: "about" }] });
  });

  it("given an unpublish of a slug not listed, a stale replaces, or no draft, then the Owner's refusals", async () => {
    const m = fugue();
    expect(body(await asOwner(m, "fugue.unpublish_page", { slug: "welcome", replaces: 0 }))).toEqual({ done: false, refusal: "not_listed" });
    expect(body(await asOwner(m, "fugue.publish_page", { slug: "welcome", version: "a".repeat(64), replaces: 0 }))).toEqual({ done: false, refusal: "not_found" });
    await publish(m, "welcome", 0, "home");
    expect(body(await asOwner(m, "fugue.unpublish_page", { slug: "about", replaces: 1 }))).toEqual({ done: false, refusal: "not_listed" });
    expect(body(await asOwner(m, "fugue.publish_page", { slug: "about", version: await draft(m, "about"), replaces: 0 }))).toEqual({ done: false, refusal: "replaces_stale", generation: 1 });
  });

  it("given a discarded Page draft, then it is gone and the published Page is untouched", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    await draft(m, "welcome", 2);
    expect(body(await asOwner(m, "fugue.discard_page_draft", { slug: "welcome" }))).toEqual({ done: true });
    expect(await asOwner(m, "fugue.show_page_draft", { slug: "welcome" })).toMatchObject({ kind: "ok" });
    expect(body(await asOwner(m, "fugue.show_page_draft", { slug: "welcome" }))).toEqual({ done: false, refusal: "not_found" });
    expect(body<{ slots: unknown }>(await asOwner(m, "fugue.pages", {})).slots).toEqual({ home: "welcome" });
  });

  it("given Posts published beside Pages, then each keeps its own index and floor", async () => {
    const m = fugue();
    await publish(m, "welcome", 0, "home");
    const postVersion = body<{ version: string }>(await asOwner(m, "fugue.draft_post", { post: JSON.parse(postText("first-post", 1, "Words.", [], PAST)) as unknown })).version;
    expect(body(await confirmed(m, fugueClaims({ subject: OWNER_SUBJECT, scopes: OWNER_SCOPES }), "fugue.publish_post", { slug: "first-post", version: postVersion, replaces: 0 }))).toMatchObject({ done: true, generation: 1 });
    expect(await pageFloor()).toBe(1);
    expect((await r2Keys()).filter((k) => k.endsWith("current"))).toEqual(["index/current", "pages/index/current"]);
  });
});
