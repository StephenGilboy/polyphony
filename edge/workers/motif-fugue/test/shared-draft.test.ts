// FUG-0019 PR 2b, through a real FugueMotif over local D1 and R2: what a
// draft link opens (D-463). fugue.shared_draft takes the link's secret from
// a page of ours, and gives the draft, `changed` or `not_found`. Security
// scenarios first (D-35), then acceptance (D-32). Every value is synthetic.
import { pageScopes, publicScopes } from "@polyphony/counterpoint";
import { checkPage, checkPost } from "@polyphony/fugue";
import type { TestClaims } from "@polyphony/testkit/claims";
import { beforeEach, describe, expect, it } from "vitest";
import { ENDED_SWEEP } from "../src/domain/asking.ts";
import { OWNER_TOOLS, PAGE_CALL_TOOLS, RESPOND_TOOLS } from "../src/domain/manifest.ts";
import { opens, pageCallRefusal } from "../src/domain/shared-draft.ts";
import { definition } from "../src/shell/motif.ts";
import { FugueStore, type Writing } from "../src/shell/storage.ts";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { FakeQueue, response } from "./fixtures/respond.ts";
import { DB, FORM_META, MANIFEST, PROMPT_AND_POLL, type ToolResult, base, body, callWith, confirmed, count, fugueClaims, fugueWith, interrupted, now, postText, reset, sha256 } from "./fixtures/world.ts";
import { REFUSED, logsOf } from "./helpers.ts";

beforeEach(reset);

const PAST = { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" };
const SIGNING_KEY = JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid });
const KINDS: Writing[] = ["post", "page"];
const TABLE = { post: "post_drafts", page: "page_drafts" } as const;
const NOT_FOUND = { draft: "not_found" };
const CHANGED = { draft: "changed" };
const TOOL = "fugue.shared_draft";

type Motif = ReturnType<typeof fugueWith>;
type Stored = { readonly version: string; readonly link: { readonly url: string } };

const fugue = (over: Record<string, unknown> = {}): Motif => fugueWith({ FUGUE_INDEX_SIGNING_KEY: SIGNING_KEY, DRAFT_LINKS: "open", SITE_ORIGIN: "https://example.com", ...over });
const owner = (): TestClaims => fugueClaims({ subject: OWNER_SUBJECT, scopes: ["fugue:read", "fugue:read_private", "fugue:write"] });
/** The one shape of a page's call. */
const page = (): TestClaims => fugueClaims({ subject: "chat", grant: "page", scopes: ["fugue:preview"] });

const document = (words: string, w: Writing, slug = "first-post") =>
  w === "post"
    ? (JSON.parse(postText(slug, 1, words, [], PAST)) as Record<string, unknown>)
    : { slug, title: `About ${slug}`, ...PAST, revision: 1, blocks: [{ kind: "text", text: words }, { kind: "panel", panel: "fugue.latest", args: {} }] };

const FORMS = { meta: FORM_META };
/** The question a call asks, in words. */
async function question(m: Motif, tool: string, args: Record<string, unknown>): Promise<string> {
  const r = await callWith(m, owner(), tool, args, FORMS);
  if (r.kind !== "input_required") throw new Error(`expected a question, got ${JSON.stringify(r)}`);
  return r.requests.confirm.message;
}

async function draft(m: Motif, words: string, w: Writing = "post", slug?: string): Promise<Stored> {
  return body<Stored>((await callWith(m, owner(), w === "post" ? "fugue.draft_post" : "fugue.draft_page", { [w]: document(words, w, slug) })) as ToolResult);
}
const secretOf = (s: { link: { url: string } }): string => s.link.url.slice("https://example.com/draft/".length);
const open = async (m: Motif, secret: unknown): Promise<ToolResult> => (await callWith(m, page(), TOOL, { secret })) as ToolResult;
const opened = async (m: Motif, secret: unknown): Promise<Record<string, unknown>> => body(await open(m, secret));
function value(r: { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown }): unknown {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
const coded = async (w: Writing = "post") => new FugueStore(DB, base.POSTS).codedDraft("first-post", w);

// ------------------------------------------------------------ security

describe("security: only a page's call opens a link", () => {
  it("given the manifest, then exactly fugue.shared_draft is a page call's, and it is no Owner's, reader's or public Tool", () => {
    expect(PAGE_CALL_TOOLS).toEqual([TOOL]);
    expect(pageScopes()).toEqual({ ok: true, value: ["fugue:preview"] });
    for (const list of [OWNER_TOOLS, RESPOND_TOOLS]) expect(list).not.toContain(TOOL);
    // Every Tool is somebody's: public, the Owner's or a page's, and none is two of them.
    const open = publicScopes();
    const publicTools = MANIFEST.tools.filter((t) => open.ok && open.value.includes(t.required_scope)).map((t) => t.name);
    expect([...publicTools, ...OWNER_TOOLS, ...PAGE_CALL_TOOLS].sort()).toEqual(MANIFEST.tools.map((t) => t.name).sort());
  });

  it.each<[string, Partial<TestClaims>]>([
    ["the Owner with every Scope they can hold", { subject: OWNER_SUBJECT, scopes: ["fugue:read", "fugue:read_private", "fugue:respond", "fugue:write"] }],
    ["a reader", { scopes: ["fugue:read", "fugue:respond"] }],
    ["the public chat", { subject: "chat", grant: "chat", scopes: ["fugue:read"] }],
    ["a page's call for another read", { subject: "chat", grant: "page", scopes: ["fugue:read"] }],
  ])("given %s, then a real link's secret gets the answer of a Tool that doesn't exist", async (_, over) => {
    const m = fugue();
    const secret = secretOf(await draft(m, "Some words."));
    const nameless = await callWith(m, fugueClaims(over), "fugue.nope", { secret });
    expect(nameless).toMatchObject({ kind: "err", code: "not_found" });
    expect(await callWith(m, fugueClaims(over), TOOL, { secret })).toEqual(nameless);
  });

  it("given a Subject or a Grant that isn't a page's, then Fugue refuses it by itself, whatever the claims' check let through", () => {
    expect(pageCallRefusal({ subject: "chat", grant: "page" })).toBeNull();
    for (const caller of [{ subject: OWNER_SUBJECT, grant: "page" }, { subject: "chat", grant: "chat" }, { subject: "Chat", grant: "page" }, { subject: "", grant: "page" }]) {
      expect(pageCallRefusal(caller)?.result, JSON.stringify(caller)).toEqual(REFUSED);
      // And the definition asks it, for this Tool.
      expect(definition.admit?.(TOOL, { caller, env: {}, state: {} } as never), JSON.stringify(caller)).toMatchObject({ ok: false, result: REFUSED });
    }
  });

  it("given claims for a page's call, then every other Tool refuses them", async () => {
    const m = fugue();
    await draft(m, "Some words.");
    for (const { name } of MANIFEST.tools.filter((t) => t.name !== TOOL)) {
      expect(await callWith(m, page(), name, { slug: "first-post", kind: "post" }), name).toMatchObject({ kind: "err" });
    }
  });
});

describe("security: a wrong secret says nothing", () => {
  it("given a guessed, cut, changed, long or odd secret, then the answer is an ended link's, byte for byte", async () => {
    const m = fugue();
    const secret = secretOf(await draft(m, "Some words."));
    const live = await open(m, secret);
    await DB.prepare("UPDATE draft_links SET ends = ?1").bind(now()).run();
    const ended = await open(m, secret);
    expect(body(ended)).toEqual(NOT_FOUND);
    await DB.prepare("UPDATE draft_links SET ends = ?1").bind(now() + 600).run();
    expect(await open(m, secret)).toEqual(live);
    const other = (secret.startsWith("A") ? "B" : "A") + secret.slice(1);
    for (const wrong of ["A".repeat(43), other, secret.slice(0, -1), `${secret}A`, `${secret} `, secret.repeat(1000), "", "%", await sha256(secret), "é", "' OR 1=1 --"]) {
      expect(await open(m, wrong), wrong.slice(0, 50)).toEqual(ended);
    }
  });

  it("given a secret without a secret's form, then storage isn't asked at all", async () => {
    const { db, trips } = interrupted(-1, async () => undefined);
    const m = fugue({ DB: db });
    for (const wrong of ["", "A".repeat(42), "A".repeat(44), `${"A".repeat(42)}+`]) expect(await opened(m, wrong)).toEqual(NOT_FOUND);
    expect(trips()).toBe(0);
    await opened(m, "A".repeat(43));
    expect(trips()).toBe(1);
  });

  it.each([[{}], [{ secret: 7 }], [{ secret: null }], [{ secret: "A".repeat(43), slug: "first-post" }]])("given the arguments %j, then they are refused: nothing but the secret is taken", async (args) => {
    expect(await callWith(fugue(), page(), TOOL, args)).toMatchObject({ kind: "err", code: "invalid_arguments" });
  });

  it("given any answer, then no log line holds the secret, its hash, the draft's code, slug or words", async () => {
    const m = fugue();
    const secret = secretOf(await draft(m, "Kohlrabi words."));
    const code = (await coded())?.code ?? "";
    const lines = await logsOf(async () => {
      await open(m, secret);
      await open(m, "A".repeat(43));
      await draft(m, "Other words.");
      await open(m, secret);
    });
    expect(lines.length).toBeGreaterThanOrEqual(4);
    // The code's four digits can be in a time or an id by chance, so it is looked for as a value of its own.
    for (const text of [secret, await sha256(secret), `"${code}"`, "first-post", "Kohlrabi"]) expect(lines.join("\n")).not.toContain(text);
  });
});

describe("security: a link opens one draft and nothing else", () => {
  it.each(KINDS)("given a link to a %s draft, when another text is stored, and then the first one again, then it stays closed", async (w) => {
    const m = fugue();
    const secret = secretOf(await draft(m, "What the Owner read.", w));
    await draft(m, "Another text.", w);
    expect(await opened(m, secret)).toEqual(CHANGED);
    await draft(m, "What the Owner read.", w);
    expect(await opened(m, secret)).toEqual(CHANGED);
  });

  it.each(KINDS)("given a %s draft swapped at any moment while its link is opened, then the text and the code shown are one draft's", async (w) => {
    const quiet = fugue();
    let shown = 0;
    for (let at = 0; ; at++) {
      await reset();
      const secret = secretOf(await draft(quiet, "One text.", w));
      const code = (await coded(w))?.code;
      const { db, trips } = interrupted(at, () => draft(quiet, "Another text.", w));
      const answer = await opened(fugue({ DB: db }), secret);
      if (trips() <= at) break;
      if (answer["draft"] === "shown") {
        shown++;
        expect(answer["code"], `trip ${at}`).toBe(code);
        expect(JSON.stringify(answer["document"]), `trip ${at}`).toContain("One text.");
      } else expect(answer, `trip ${at}`).toEqual(CHANGED);
      expect(JSON.stringify(answer), `trip ${at}`).not.toContain("Another text.");
    }
    expect(shown).toBeGreaterThan(0);
  });

  it("given a text that older code left under the link's code, then the link doesn't show it", async () => {
    const m = fugue();
    const secret = secretOf(await draft(m, "One text."));
    const other = JSON.stringify(document("Planted text.", "post"));
    await DB.prepare("UPDATE post_drafts SET body = ?1, body_sha256 = ?2").bind(other, await sha256(other)).run();
    expect(await opened(m, secret)).toEqual(CHANGED);
    // The same with the code marked as that text's: the version alone tells them apart.
    await DB.prepare("UPDATE post_drafts SET code_version = body_sha256").run();
    expect(await opened(m, secret)).toEqual(CHANGED);
  });

  it.each(KINDS)("given a stored %s that isn't the text its version names, then the answer is unavailable and shows none of it", async (w) => {
    const m = fugue();
    const secret = secretOf(await draft(m, "One text.", w));
    await DB.prepare(`UPDATE ${TABLE[w]} SET body = replace(body, 'One text.', 'Planted text.')`).run();
    const answer = await open(m, secret);
    expect(answer).toMatchObject({ kind: "err", code: "unavailable" });
    expect(JSON.stringify(answer)).not.toContain("Planted");
  });

  it("given a site where drafts can't be read, then an earlier link opens nothing", async () => {
    const secret = secretOf(await draft(fugue(), "Some words."));
    expect(await opened(fugue({ SITE_ORIGIN: undefined }), secret)).toEqual(NOT_FOUND);
  });

  // PR 3's switch: only the exact word opens it.
  it.each([[undefined], [""], ["closed"], ["on"], ["Open"], ["open "], [true]])("given DRAFT_LINKS as %j and a site address, then no draft gets a link, no question names a page or a code, and an earlier link opens nothing", async (off) => {
    const earlier = secretOf(await draft(fugue(), "Some words."));
    const m = fugue({ DRAFT_LINKS: off });
    for (const w of KINDS) {
      const stored = await draft(m, "New words.", w);
      expect(stored).not.toHaveProperty("link");
      const message = await question(m, w === "post" ? "fugue.publish_post" : "fugue.publish_page", { slug: "first-post", version: stored.version, replaces: 0 });
      expect(message).toMatch(/[?] Submit or Accept /);
      expect(message).not.toMatch(/draft\/|the code/);
    }
    expect(await opened(m, earlier)).toEqual(NOT_FOUND);
    expect(await count("draft_links")).toBe(1);
  });

  it("given the links closed, then an address that a question can't name doesn't stop the blog", async () => {
    const m = fugue({ DRAFT_LINKS: "closed", SITE_ORIGIN: "https://a b.example" });
    expect(await draft(m, "Some words.")).toMatchObject({ stored: true });
  });

  // From PR 2b's review: older code can bring the link's text back with a code that isn't marked as that text's.
  it("given the link's own text whose code doesn't count, then the link says that the draft changed", async () => {
    const m = fugue();
    const secret = secretOf(await draft(m, "One text."));
    await DB.prepare("UPDATE post_drafts SET code_version = 'another'").run();
    expect((await coded())?.code).toBeNull();
    expect(await opened(m, secret)).toEqual(CHANGED);
    expect(opens({ version: "v", code: "4821" }, { version: "v", code: null })).toBe(false);
  });
});

// ------------------------------------------------------------ acceptance

describe("given the link to a stored draft", () => {
  it.each(KINDS)("when a %s link is opened, then the whole document comes back, its text as the tree a page draws, with its code, and it changes nothing", async (w) => {
    const m = fugue();
    const secret = secretOf(await draft(m, "Some words.", w));
    const { text, code } = (await coded(w)) ?? {};
    const want = { draft: "shown", kind: w, slug: "first-post", code, change: "new", document: value(w === "post" ? checkPost(text ?? "") : checkPage(text ?? "")) };
    expect(await opened(m, secret)).toEqual(want);
    expect(await opened(m, secret)).toEqual(want);
    expect(JSON.stringify(want.document)).toContain("Some words.");
    expect(JSON.stringify(want.document)).toContain('"nodes":[{');
    expect(await count("draft_links")).toBe(1);
  });

  it("when the Post is published already, then the answer says that the draft is a change to it", async () => {
    const m = fugue();
    const { version } = await draft(m, "Some words.");
    await confirmed(m, owner(), "fugue.publish_post", { slug: "first-post", version, replaces: 0 });
    const restored = body<Stored>((await callWith(m, owner(), "fugue.restore_version", { slug: "first-post", version })) as ToolResult);
    expect(await opened(m, secretOf(restored))).toMatchObject({ draft: "shown", change: "revision" });
  });

  it("when what is published can't be read, then the draft still shows, without saying whether it is new", async () => {
    const m = fugue();
    const secret = secretOf(await draft(m, "Some words."));
    await DB.prepare("DELETE FROM index_state").run();
    expect(await opened(m, secret)).toMatchObject({ draft: "shown", change: null });
  });

  it.each(KINDS)("when the %s draft was published or deleted, then the link says that it changed", async (w) => {
    const m = fugue();
    const published = await draft(m, "Some words.", w);
    expect(await confirmed(m, owner(), w === "post" ? "fugue.publish_post" : "fugue.publish_page", { slug: "first-post", version: published.version, replaces: 0 })).toMatchObject({ kind: "ok" });
    expect(await opened(m, secretOf(published))).toEqual(CHANGED);
    const deleted = await draft(m, "Other words.", w, "second-post");
    await callWith(m, owner(), w === "post" ? "fugue.discard_draft" : "fugue.discard_page_draft", { slug: "second-post" });
    expect(await opened(m, secretOf(deleted))).toEqual(CHANGED);
  });
});

// ----------------------------------------- from PR 3's code review

// What each public Tool really answers after a publish, held against the
// document that the draft's page was given. A new public Tool fails here
// until it has a call. Overture's draft-public.test.ts holds that the page
// shows every field of that document.
describe("security: nothing goes public that the link didn't give the draft's page", () => {
  const CALLS: Readonly<Record<string, readonly unknown[]>> = {
    "fugue.latest": [{}],
    "fugue.search": [{ words: "Kohlrabi" }],
    "fugue.read": [{ slug: "first-post" }],
    "fugue.page": [{ slug: "first-post" }, { slot: "home" }],
    "fugue.respond": [response({ post: "first-post", prompt: "what_next" })],
    "fugue.react": [{ post: "first-post", reaction: "useful" }],
    "fugue.vote": [{ post: "first-post", poll: "favourite", choice: "code" }],
    "fugue.my_responses": [{}],
    "fugue.withdraw": [{ reference: "none" }],
  };
  /** Members with the site's fixed words, fixed names, a reader's own things, and the times of the publish. */
  const NOT_THE_DRAFTS = ["about", "source", "licence", "how_to_answer", "cursor", "feed_at", "place", "slot", "message", "reference", "sent", "state", "kind", "type"];
  /** Every text in `v`, and the names of its members where they aren't an answer's own: a tally's ids. */
  const textsOf = (v: unknown, tally = false): string[] => {
    if (typeof v === "string") return [v];
    if (Array.isArray(v)) return v.flatMap((x) => textsOf(x));
    if (typeof v !== "object" || v === null) return [];
    return Object.entries(v).flatMap(([k, x]) => (NOT_THE_DRAFTS.includes(k) ? [] : [...(tally && !["verified", "web"].includes(k) ? [k] : []), ...textsOf(x, tally || ["polls", "tallies"].includes(k))]));
  };

  it("given a published Post and Page, when every public Tool is called, then each text in the answers was in the draft", async () => {
    const m = fugue({ MODERATION: new FakeQueue(), FUGUE_RESPONSES: "open" });
    const blocks = [{ kind: "text", text: "Kohlrabi *words* and [a link](https://example.net/a)." }, { kind: "code", text: "let a = 1;", language: "rust" }, { kind: "quote", text: "`` ` ``", attribution: "The source" }];
    const texts = new Set<string>();
    for (const w of KINDS) {
      const stored = body<Stored>((await callWith(m, owner(), w === "post" ? "fugue.draft_post" : "fugue.draft_page", { [w]: { ...document("Kohlrabi.", w), blocks: [...blocks, ...(w === "post" ? PROMPT_AND_POLL : [{ kind: "panel", panel: "fugue.latest", args: {} }])] } })) as ToolResult);
      const given = await opened(m, secretOf(stored));
      expect(given["draft"]).toBe("shown");
      for (const t of textsOf(given["document"])) texts.add(t);
      expect(await confirmed(m, owner(), w === "post" ? "fugue.publish_post" : "fugue.publish_page", { slug: "first-post", version: stored.version, replaces: 0, ...(w === "page" ? { slot: "home" } : {}) })).toMatchObject({ kind: "ok" });
    }
    const open = publicScopes();
    const tools = MANIFEST.tools.filter((t) => open.ok && open.value.includes(t.required_scope)).map((t) => t.name);
    expect(Object.keys(CALLS).sort()).toEqual([...tools].sort());
    // Twice, so that a vote and a Reaction are in what fugue.read answers.
    for (const name of [...tools, ...tools]) {
      for (const args of CALLS[name] ?? []) {
        const answer = await callWith(m, fugueClaims({ scopes: ["fugue:read", "fugue:respond"] }), name, args);
        expect(answer, name).toMatchObject({ kind: "ok" });
        for (const t of textsOf(body(answer as ToolResult))) expect(texts, `${name}: ${t}`).toContain(t);
      }
    }
  });
});

// ----------------------------------------- from PR 1b's code review

describe("given links that can't be stored", () => {
  it("when a draft is stored or restored, then the answer says it is stored, without a link, and the log names no secret", async () => {
    const m = fugue();
    const { version } = await draft(m, "Some words.");
    await confirmed(m, owner(), "fugue.publish_post", { slug: "first-post", version, replaces: 0 });
    await DB.prepare("CREATE TRIGGER no_links BEFORE INSERT ON draft_links BEGIN SELECT RAISE(ABORT, 'no room'); END").run();
    try {
      const answers: unknown[] = [];
      const lines = await logsOf(async () => {
        for (const w of KINDS) answers.push(await draft(m, "New words.", w, "second-post"));
        answers.push(body((await callWith(m, owner(), "fugue.restore_version", { slug: "first-post", version })) as ToolResult));
      });
      for (const a of answers) {
        expect(a).toMatchObject({ stored: true });
        expect(a).not.toHaveProperty("link");
      }
      expect([await count("post_drafts"), await count("page_drafts")]).toEqual([2, 1]);
      expect(lines.join("\n")).toContain("link-failed");
      // With the diff failing too, the log names both.
      await base.POSTS.delete("index/current");
      const both = await logsOf(async () => {
        await draft(m, "Newer words.", "post", "second-post");
      });
      expect(both.join("\n")).toMatch(/"reason":"[a-z:_-]+:link-failed"/);
      expect(lines.join("\n")).not.toMatch(/draft\/|no room/);
    } finally {
      await DB.prepare("DROP TRIGGER no_links").run();
    }
  });
});

describe("given more ended links than one new link sweeps", () => {
  it("when a link is made, then it deletes twenty of them, the oldest first", async () => {
    const m = fugue();
    await draft(m, "Some words.");
    await DB.batch(Array.from({ length: 25 }, (_, i) => DB.prepare("INSERT INTO draft_links (secret_sha256, kind, slug, version, code, ends) VALUES (?1, 'post', 'old', 'v', 'old', ?2)").bind(`old-${i}`, 100 + i)));
    await callWith(m, owner(), "fugue.draft_link", { slug: "first-post", kind: "post" });
    const { results } = await DB.prepare("SELECT ends FROM draft_links WHERE slug = 'old' ORDER BY ends").all<{ ends: number }>();
    expect(results.map((r) => r.ends)).toEqual([120, 121, 122, 123, 124]);
    expect(ENDED_SWEEP).toBe(20);
  });
});

describe("given a draft that older code replaces while it gets its draft code", () => {
  it("when a link is asked for, then the call is unavailable, never a draft that isn't there", async () => {
    const answers: ToolResult[] = [];
    for (let at = 0; ; at++) {
      await reset();
      await draft(fugue(), "One text.");
      await DB.prepare("UPDATE post_drafts SET code = NULL, code_version = NULL").run();
      const other = JSON.stringify(document("Another text.", "post"));
      const { db, trips } = interrupted(at, async () => DB.prepare("UPDATE post_drafts SET body = ?1, body_sha256 = ?2").bind(other, await sha256(other)).run());
      const answer = (await callWith(fugue({ DB: db }), owner(), "fugue.draft_link", { slug: "first-post", kind: "post" })) as ToolResult;
      if (trips() <= at) break;
      if (answer.kind === "ok") expect(body(answer), `trip ${at}`).toMatchObject({ done: true });
      answers.push(answer);
    }
    expect(answers).toContainEqual({ kind: "err", code: "unavailable", message: "unavailable" });
  });
});

it("fugue.draft_link's words say that a sixth link ends the oldest", () => {
  expect(MANIFEST.tools.find((t) => t.name === "fugue.draft_link")?.description).toContain("A draft has five links at most, and a new one ends the oldest.");
});
