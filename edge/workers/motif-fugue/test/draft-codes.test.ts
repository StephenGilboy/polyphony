// FUG-0019 PR 1a, through a real FugueMotif over local D1 and R2: each
// stored draft has a draft code, and the question before a publish names it
// with the host of a real draft page (D-463). Security scenarios first
// (D-35), then acceptance (D-32). Every value is synthetic.
import { checkInputRequired } from "@polyphony/counterpoint";
import type { TestClaims } from "@polyphony/testkit/claims";
import { beforeEach, describe, expect, it } from "vitest";
import { CODE_REST_SECS, CODE_TRIES, draftCode } from "../src/domain/draft-code.ts";
import { LINK_SECS } from "../src/domain/draft-link.ts";
import { FugueStore, type Writing } from "../src/shell/storage.ts";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { type Asked, DB, FORM_META, POSTS, TOOLS, type ToolResult, YES, base, body, callWith, confirmed, count, fugueClaims, fugueWith, interrupted, now, postText, reset, sha256 } from "./fixtures/world.ts";
import { logsOf } from "./helpers.ts";

beforeEach(reset);

const PAST = { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" };
const SIGNING_KEY = JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid });
const SITE = "https://www.example.com";
const FORMS = { meta: FORM_META };
const TABLE = { post: "post_drafts", page: "page_drafts" } as const;
const KINDS: Writing[] = ["post", "page"];

type Motif = ReturnType<typeof fugueWith>;

/** Fugue on a site where drafts can be read. */
function fugue(over: Record<string, unknown> = {}): Motif {
  return fugueWith({ FUGUE_INDEX_SIGNING_KEY: SIGNING_KEY, SITE_ORIGIN: SITE, ...over });
}

function owner(): TestClaims {
  return fugueClaims({ subject: OWNER_SUBJECT, scopes: ["fugue:read", "fugue:read_private", "fugue:write"] });
}

/** Stores a draft with `words`; its slug, title and revision don't tell it from another. Gives its version. */
async function draft(m: Motif, words: string, w: Writing = "post", slug = "first-post", revision = 1): Promise<string> {
  const post = JSON.parse(postText(slug, revision, words, [], PAST)) as unknown;
  const page = { slug, title: `About ${slug}`, ...PAST, revision, blocks: [{ kind: "text", text: words }] };
  const [tool, args] = w === "post" ? ["fugue.draft_post", { post }] : ["fugue.draft_page", { page }];
  return body<{ version: string }>((await callWith(m, owner(), tool as string, args)) as ToolResult).version;
}

function publishCall(w: Writing, version: string, slug = "first-post", replaces = 0): [string, Record<string, unknown>] {
  return [w === "post" ? "fugue.publish_post" : "fugue.publish_page", { slug, version, replaces }];
}

async function asks(m: Motif, [tool, args]: [string, Record<string, unknown>]): Promise<Asked> {
  const r = await callWith(m, owner(), tool, args, FORMS);
  if (r.kind !== "input_required") throw new Error(`expected a question, got ${JSON.stringify(r)}`);
  return r;
}

/** The code a question names, or undefined for one that names none. */
function codeIn(asked: Asked): string | undefined {
  return / on example[.]com\/draft\/ and show the code ([0-9]{4})[.] /.exec(asked.requests.confirm.message)?.[1];
}

/** The code stored beside `slug`'s draft: what its page would show. */
async function pageCode(w: Writing = "post", slug = "first-post"): Promise<string | null | undefined> {
  return (await new FugueStore(DB, base.POSTS).codedDraft(slug, w))?.code;
}

/** Stores `text` as code from before FUG-0019 does. */
async function olderCodeStores(text: string, w: Writing = "post", slug = "first-post"): Promise<string> {
  const version = await sha256(text);
  await DB.prepare(
    `INSERT INTO ${TABLE[w]} (slug, body, body_sha256, updated_at) VALUES (?1, ?2, ?3, ?4) ` +
      "ON CONFLICT (slug) DO UPDATE SET body = excluded.body, body_sha256 = excluded.body_sha256, updated_at = excluded.updated_at",
  )
    .bind(slug, text, version, now())
    .run();
  return version;
}

/** A store that takes its codes from `codes`, in order. */
function storeWith(...codes: string[]): FugueStore {
  return new FugueStore(DB, base.POSTS, () => {
    const next = codes.shift();
    if (next === undefined) throw new Error("no more codes in this test");
    return next;
  });
}

// ------------------------------------------------------------ security

describe("security: an Owner who read one text can tell that another is about to go out", () => {
  it.each(KINDS)("given the Owner read one %s, when another is stored under its slug and title, then the question names another code, and storing the first again gives a third", async (w) => {
    const m = fugue();
    const a = await draft(m, "What the Owner read.", w);
    const read = await pageCode(w);
    expect(codeIn(await asks(m, publishCall(w, a)))).toBe(read);
    const b = await draft(m, "What the Owner never saw.", w);
    const other = codeIn(await asks(m, publishCall(w, b)));
    expect(other).toBe(await pageCode(w));
    expect(other).not.toBe(read);
    expect(await draft(m, "What the Owner read.", w)).toBe(a);
    const third = codeIn(await asks(m, publishCall(w, a)));
    expect([read, other]).not.toContain(third);
  });

  it.each(KINDS)("given a question about a %s that was replaced and then stored again, then a yes to it publishes nothing", async (w) => {
    const m = fugue();
    const a = await draft(m, "One text.", w);
    const call = publishCall(w, a);
    const asked = await asks(m, call);
    await draft(m, "Another text.", w);
    await draft(m, "One text.", w);
    const r = body((await callWith(m, owner(), call[0], call[1], { ...FORMS, requestState: asked.request_state, inputResponses: YES })) as ToolResult);
    expect(r).toMatchObject({ done: false, refusal: "question_changed" });
    expect((await POSTS.list()).objects).toEqual([]);
  });

  it.each(KINDS.flatMap((w) => [true, false].map((coded) => [w, coded] as const)))("given another %s stored at any moment of a question, then the question never names its code (the first draft has a code: %s)", async (w, coded) => {
    const quiet = fugue();
    let asked = 0;
    for (let at = 0; ; at++) {
      await reset();
      const a = await draft(quiet, "What the Owner read.", w);
      if (!coded) await DB.batch([DB.prepare(`UPDATE ${TABLE[w]} SET code = NULL, code_version = NULL`), DB.prepare("DELETE FROM draft_codes")]);
      const read = await pageCode(w);
      let other: string | null | undefined;
      const { db, trips } = interrupted(at, async () => {
        await draft(quiet, "What the Owner never saw.", w);
        other = await pageCode(w);
      });
      const r = await callWith(fugue({ DB: db }), owner(), ...publishCall(w, a), FORMS);
      if (trips() <= at) break;
      if (r.kind === "input_required") {
        asked++;
        expect(codeIn(r), `trip ${at}`).toMatch(/^[0-9]{4}$/);
        expect(codeIn(r), `trip ${at}`).not.toBe(other);
        if (coded) expect(codeIn(r), `trip ${at}`).toBe(read);
      } else expect(body(r), `trip ${at}`).toMatchObject({ done: false });
    }
    expect(asked).toBeGreaterThan(0);
  });

  it("given every Tool that stores or reads a draft, then none of its answers or log lines gives the code", async () => {
    const m = fugue();
    const { calls, version } = { calls: [] as string[], version: await draft(m, "Kohlrabi words.") };
    await draft(m, "Kohlrabi words.", "page");
    // Codes no other number in an answer or a log line can be taken for.
    const codes = ["7<>1", "7<>2"];
    await DB.batch([DB.prepare("UPDATE post_drafts SET code = ?1").bind(codes[0]), DB.prepare("UPDATE page_drafts SET code = ?1").bind(codes[1])]);
    const lines = await logsOf(async () => {
      for (const tool of TOOLS.filter((t) => !/discard|publish|respond|react|vote|withdraw/.test(t))) {
        for (const args of [{}, { slug: "first-post" }, { slug: "first-post", version }, { post: JSON.parse(postText("first-post", 1, "Kohlrabi words.", [], PAST)) as unknown }]) {
          calls.push(JSON.stringify(await callWith(m, owner(), tool, args, FORMS)));
        }
      }
    });
    expect(calls.some((c) => c.includes(version))).toBe(true);
    for (const out of [...calls, ...lines]) for (const code of codes) expect(out).not.toContain(code);
  });
});

describe("security: no two drafts share a code, for two days after the last one had it", () => {
  it("given a Post and a Page with one slug, or drafts stored at the same moment, then each has its own code", async () => {
    const m = fugue();
    const slugs = Array.from({ length: 12 }, (_, i) => `post-${i}`);
    await Promise.all(slugs.flatMap((slug) => KINDS.map((w) => draft(m, `Words of ${slug}.`, w, slug))));
    const codes = await Promise.all(slugs.flatMap((slug) => KINDS.map((w) => pageCode(w, slug))));
    expect(new Set(codes).size).toBe(24);
    for (const code of codes) expect(code).toMatch(/^[0-9]{4}$/);
    expect(await count("draft_codes", "free_after IS NULL")).toBe(24);
  });

  it("given a code that is taken, then another is tried; when none is free, the draft isn't stored and the earlier one stays", async () => {
    const at = now();
    await storeWith("0001").putDraft("a", "{}", "v1", at);
    await storeWith("0001", "0001", "0002").putDraft("a", "{}", "v1", at, "page");
    expect([await pageCode("post", "a"), await pageCode("page", "a")]).toEqual(["0001", "0002"]);
    await expect(storeWith(...Array.from({ length: CODE_TRIES }, () => "0002")).putDraft("a", "{ }", "v2", at)).rejects.toThrow("draft_codes.code");
    expect(await new FugueStore(DB, base.POSTS).codedDraft("a")).toEqual({ text: "{}", version: "v1", code: "0001" });
    expect(await count("draft_codes")).toBe(2);
  });

  it("given every code is taken, then storing a draft answers as unavailable, and stored drafts can still be asked about", async () => {
    const m = fugue();
    const version = await draft(m, "Some words.");
    await DB.prepare("WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 9999) INSERT INTO draft_codes (code, free_after) SELECT printf('%04d', i), ?1 FROM n WHERE true ON CONFLICT DO NOTHING")
      .bind(now() + 1000)
      .run();
    const post = JSON.parse(postText("other-post", 1, "More words.", [], PAST)) as unknown;
    expect(await callWith(m, owner(), "fugue.draft_post", { post })).toMatchObject({ kind: "err", code: "unavailable" });
    expect(await count("post_drafts")).toBe(1);
    expect(codeIn(await asks(m, publishCall("post", version)))).toBe(await pageCode());
  });

  it("given a draft that lay unchanged for ten days, then its code is still taken, and for two days after it is changed, discarded or published", async () => {
    const start = now();
    const later = start + 10 * 86_400;
    const leaves: [string, (s: FugueStore) => Promise<unknown>][] = [
      ["changed", (s) => s.putDraft("a", "{ }", "v2", later)],
      ["discarded", (s) => s.discardDraft("a", later)],
      ["published", (s) => s.dropDraftIf("a", "v1", later)],
    ];
    for (const [how, leave] of leaves) {
      await reset();
      // Drafts from before this story have no code: they don't keep the others' from ending.
      await olderCodeStores("{}", "post", "old");
      await olderCodeStores("{}", "page", "old");
      await storeWith("0001").putDraft("a", "{}", "v1", start);
      await storeWith("0001", "0002").putDraft("b", "{}", "v1", later);
      expect(await pageCode("post", "b"), how).toBe("0002");
      await leave(storeWith("0003"));
      await storeWith("0001", "0004").putDraft("c", "{}", "v1", later + CODE_REST_SECS - 1, "page");
      expect(await pageCode("page", "c"), how).toBe("0004");
      await storeWith("0001").putDraft("d", "{}", "v1", later + CODE_REST_SECS);
      expect(await pageCode("post", "d"), how).toBe("0001");
    }
  });

  it("given the same text stored again, or a newer draft than the one published, then the draft keeps its code and none is used up", async () => {
    const at = now();
    await storeWith("0001").putDraft("a", "{}", "v1", at);
    await storeWith("0002").putDraft("a", "{}", "v1", at + 5);
    await storeWith().dropDraftIf("a", "v0", at + 6);
    expect(await pageCode("post", "a")).toBe("0001");
    expect((await DB.prepare("SELECT code, free_after FROM draft_codes").all()).results).toEqual([{ code: "0001", free_after: null }]);
  });
});

describe("security: a code that older code left on other text never counts (a rollback)", () => {
  it.each(KINDS)("given older code stored another %s over a coded one, then it is asked about, or stored again, under a new code", async (w) => {
    for (const again of [false, true]) {
      await reset();
      const m = fugue();
      await draft(m, "What the Owner read.", w);
      const read = await pageCode(w);
      // The text as the core prints it, from a draft stored and dropped again.
      const version = await draft(m, "What the Owner never saw.", w, "other");
      expect(version).toMatch(/^[0-9a-f]{64}$/);
      const text = (await new FugueStore(DB, base.POSTS).codedDraft("other", w))?.text.replaceAll('"other"', '"first-post"').replaceAll("About other", "About first-post").replaceAll("summary of other", "summary of first-post") ?? "";
      const b = await olderCodeStores(text, w);
      expect(await pageCode(w)).toBeNull();
      if (again) expect(await draft(m, "What the Owner never saw.", w)).toBe(b);
      const named = codeIn(await asks(m, publishCall(w, b)));
      expect(named).toBe(await pageCode(w));
      expect(named).not.toBe(read);
      // The code the Owner may still have open stays out of use.
      expect(await count("draft_codes", `code = '${read}' AND free_after IS NOT NULL`)).toBe(1);
    }
  });

  it.each(KINDS)("given a %s that was replaced before its code is given, then the code is not put on the other text, and none is used up", async (w) => {
    await olderCodeStores("{ }", w, "a");
    await storeWith("0001").giveCode("a", await sha256("{}"), now(), w);
    expect(await DB.prepare(`SELECT code, code_version FROM ${TABLE[w]}`).first()).toEqual({ code: null, code_version: null });
    expect(await count("draft_codes")).toBe(0);
  });

  it("given older code replaced a coded draft, when the first text is stored again, then it gets a new code that no other draft can take", async () => {
    await storeWith("0001").putDraft("a", "{}", "v1", now());
    await olderCodeStores("{ }", "post", "a");
    await storeWith("0002").putDraft("a", "{}", "v1", now());
    expect(await pageCode("post", "a")).toBe("0002");
    await storeWith("0002", "0001", "0003").putDraft("b", "{}", "v1", now());
    expect(await pageCode("post", "b")).toBe("0003");
  });

  it("given older code still running, when it drops and stores an uncoded draft again at any moment of a question, then no question comes without its code", async () => {
    const quiet = fugue();
    let refused = 0;
    for (let at = 0; ; at++) {
      await reset();
      const version = await draft(quiet, "Some words.");
      await DB.batch([DB.prepare("UPDATE post_drafts SET code = NULL, code_version = NULL"), DB.prepare("DELETE FROM draft_codes")]);
      const text = (await new FugueStore(DB, base.POSTS).codedDraft("first-post"))?.text ?? "";
      const { db, trips } = interrupted(at, async () => {
        await DB.prepare("DELETE FROM post_drafts").run();
        await olderCodeStores(text);
      });
      const r = await callWith(fugue({ DB: db }), owner(), ...publishCall("post", version), FORMS);
      if (trips() <= at) break;
      if (r.kind === "input_required") expect(codeIn(r), `trip ${at}`).toMatch(/^[0-9]{4}$/);
      else refused++;
    }
    expect(refused).toBeGreaterThan(0);
  });

  it("given two questions at once about a draft with no code, then both name the same one", async () => {
    const m = fugue();
    const version = await draft(m, "Some words.");
    await DB.batch([DB.prepare("UPDATE post_drafts SET code = NULL, code_version = NULL"), DB.prepare("DELETE FROM draft_codes")]);
    const [a, b] = await Promise.all([asks(m, publishCall("post", version)), asks(m, publishCall("post", version))]);
    expect(codeIn(a)).toBe(await pageCode());
    expect(codeIn(b)).toBe(codeIn(a));
    expect(await count("draft_codes")).toBe(1);
  });
});

describe("security: a question that isn't about the stored draft names no code", () => {
  it("given another draft of the Page is stored, when the published version only moves to the home page, or a Page or Post is taken down, then no code, and the words say it is the published version", async () => {
    const m = fugue();
    const page = await draft(m, "Published words.", "page");
    await confirmed(m, owner(), ...publishCall("page", page));
    await draft(m, "Words of the next draft.", "page", "first-post", 2);
    const post = await draft(m, "Published words.");
    await confirmed(m, owner(), ...publishCall("post", post));
    const next = await draft(m, "Words of the next draft.", "post", "first-post", 2);
    const questions = [
      await asks(m, ["fugue.publish_page", { slug: "first-post", version: page, replaces: 1, slot: "home" }]),
      await asks(m, ["fugue.unpublish_page", { slug: "first-post", replaces: 1 }]),
      await asks(m, ["fugue.unpublish_post", { slug: "first-post", replaces: 1 }]),
    ];
    for (const q of questions) {
      expect(q.requests.confirm.message).toContain("It's the version that is already published");
      expect(q.requests.confirm.message).not.toMatch(/draft\/|the code/);
    }
    await confirmed(m, owner(), ...publishCall("post", next, "first-post", 1));
    await draft(m, "Words of a third draft.", "post", "first-post", 3);
    const { message } = (await asks(m, ["fugue.withdraw_version", { slug: "first-post", version: post }])).requests.confirm;
    expect(message).toContain("It's revision 1, updated on 2026-01-02, ");
    expect(message).not.toMatch(/draft\/|the code/);
  });
});

describe("security: the host a question names is the configured one", () => {
  it.each([["https://example.com"], ["https://www.example.com"]])("given the site at %s, then the question names its bare host and passes the form check", async (origin) => {
    const m = fugue({ SITE_ORIGIN: origin });
    const asked = await asks(m, publishCall("post", await draft(m, "Words that name https://elsewhere.example/draft/ too.")));
    expect(asked.requests.confirm.message).toMatch(/^Publish this post on your blog[?] The page you read must be on example[.]com\/draft\/ and show the code [0-9]{4}[.] Submit or Accept /);
    expect(asked.requests.confirm.message).not.toContain("elsewhere");
    expect(checkInputRequired(JSON.stringify(asked)).ok).toBe(true);
  });

  it.each([[""], ["example.com"], ["https://example.com/"], ["https://example.com/draft"], ["https://a b.example"]])("given a configured origin of %j, then Fugue refuses every call and its log names the problem", async (origin) => {
    const m = fugue({ SITE_ORIGIN: origin });
    let r: unknown;
    const lines = await logsOf(async () => {
      r = await callWith(m, owner(), "fugue.drafts", {});
    });
    expect(r).toMatchObject({ kind: "err" });
    expect(lines.join("\n")).toContain("malformed-site-origin");
  });
});

describe("the address of a Page that is public now (FU-1076)", () => {
  const LINE = "See the page as it is now at example.com/pages/first-post before you answer.";
  const messageOf = async (m: Motif, call: [string, Record<string, unknown>]) => (await asks(m, call)).requests.confirm.message;

  it("given a published Page, when it is taken down, moved to the home page or published anew, then the question names its address; a new one has none", async () => {
    const m = fugue();
    const version = await draft(m, "Published words.", "page");
    expect(await messageOf(m, publishCall("page", version))).not.toContain("/pages/");
    await confirmed(m, owner(), ...publishCall("page", version));
    const down: [string, Record<string, unknown>] = ["fugue.unpublish_page", { slug: "first-post", replaces: 1 }];
    expect(await messageOf(m, down)).toMatch(new RegExp(`^Take this page off your site[?] ${LINE} Submit or Accept `));
    expect(await messageOf(m, ["fugue.publish_page", { slug: "first-post", version, replaces: 1, slot: "home" }])).toMatch(new RegExp(`^Change your home page[?] ${LINE} `));
    const next = await draft(m, "Words of the next draft.", "page", "first-post", 2);
    expect(await messageOf(m, publishCall("page", next, "first-post", 1))).toMatch(new RegExp(`show the code [0-9]{4}[.] ${LINE} `));
    expect(body(await confirmed(m, owner(), ...down))).toMatchObject({ done: true, generation: 2 });
  });

  it("given a published Page whose own words name another address, when it is taken down, then the question names only the site's", async () => {
    const m = fugue();
    await confirmed(m, owner(), ...publishCall("page", await draft(m, "See https://elsewhere.example/pages/first-post instead.", "page")));
    const message = await messageOf(m, ["fugue.unpublish_page", { slug: "first-post", replaces: 1 }]);
    expect(message).toContain(LINE);
    expect(message).not.toContain("elsewhere");
  });

  it("given a public Post, when it is taken down or published anew, then no address, since a Post has no page yet", async () => {
    const m = fugue();
    await confirmed(m, owner(), ...publishCall("post", await draft(m, "Published words.")));
    const next = await draft(m, "Words of the next draft.", "post", "first-post", 2);
    const messages = [await messageOf(m, ["fugue.unpublish_post", { slug: "first-post", replaces: 1 }]), await messageOf(m, publishCall("post", next, "first-post", 1))];
    for (const message of messages) {
      expect(message).not.toMatch(/See the page|[/]posts?[/]|[/]pages[/]/);
      expect(message).toContain('Its slug is "first-post"');
    }
  });

  it("given a site, then fugue.pages gives each published Page's link, the home page's too; with no site, none and no address in the question", async () => {
    const m = fugue();
    const version = await draft(m, "Published words.", "page");
    await confirmed(m, owner(), "fugue.publish_page", { slug: "first-post", version, replaces: 0, slot: "home" });
    await draft(m, "Not public.", "page", "other-page");
    const pages = async (from: Motif) => body((await callWith(from, owner(), "fugue.pages", {})) as ToolResult);
    const page = { slug: "first-post", version, revision: 1, slot: "home" };
    const listed = await pages(m);
    expect(listed).toMatchObject({ pages: [{ ...page, url: "https://www.example.com/pages/first-post" }], slots: { home: "first-post" } });
    expect(JSON.stringify(listed)).not.toContain("/pages/other-page");
    const bare = fugue({ SITE_ORIGIN: undefined });
    expect(await pages(bare)).toMatchObject({ pages: [page] });
    expect(JSON.stringify(await pages(bare))).not.toContain("url");
    expect(await messageOf(bare, ["fugue.unpublish_page", { slug: "first-post", replaces: 1 }])).toMatch(/^Take this page off your site[?] Submit or Accept /);
  });
});

// ------------------------------------------------------------ acceptance

describe("given a site where drafts can't be read yet", () => {
  it.each(KINDS)("when a %s is published, then the question is the one without the line, and a yes publishes it", async (w) => {
    const m = fugue({ SITE_ORIGIN: undefined });
    const version = await draft(m, "Some words.", w);
    const { message } = (await asks(m, publishCall(w, version))).requests.confirm;
    expect(message).toMatch(/[?] Submit or Accept /);
    expect(message).not.toMatch(/draft\/|the code/);
    expect(body(await confirmed(m, owner(), ...publishCall(w, version)))).toMatchObject({ done: true, generation: 1 });
  });
});

describe("given a site where drafts can be read", () => {
  it.each(KINDS)("when a %s is asked about and the Owner says yes, then that version is public and its code rests", async (w) => {
    const m = fugue();
    const version = await draft(m, "Some words.", w);
    expect(body(await confirmed(m, owner(), ...publishCall(w, version)))).toMatchObject({ done: true, version, generation: 1 });
    expect(await count("draft_codes", "free_after IS NOT NULL")).toBe(1);
  });

  it("a code rests for two days, twice as long as a link lives", () => {
    expect([LINK_SECS, CODE_REST_SECS]).toEqual([86_400, 172_800]);
  });

  it("a code is four digits, whatever the random number", () => {
    expect([0, 7, 9999, 10_000, 4_294_967_295].map(draftCode)).toEqual(["0000", "0007", "9999", "0000", "7295"]);
  });
});
