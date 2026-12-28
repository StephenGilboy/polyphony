// FUG-0018, through a real FugueMotif over local D1 and R2: Fugue asks the
// Owner before a Post or a Page is published or taken down, the home Slot
// moves, or a stored version is deleted. Security scenarios first (D-35), then acceptance in the story's
// words (D-32). Every value is synthetic.
import { asksFirst } from "@polyphony/fugue";
import type { TestClaims } from "@polyphony/testkit/claims";
import { beforeEach, describe, expect, it } from "vitest";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { type Asked, type CallExtra, DB, FORM_META, MANIFEST, POSTS, type ToolResult, YES, body, callWith, confirmed, count, fugueClaims, fugueWith, now, postText, reset } from "./fixtures/world.ts";
import { logsOf } from "./helpers.ts";

beforeEach(reset);

const OWNER_SCOPES = ["fugue:read", "fugue:read_private", "fugue:write"];
const PAST = { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" };
const SIGNING_KEY = JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid });
const FORMS = { meta: FORM_META };

type Motif = ReturnType<typeof fugueWith>;
type Call = readonly [tool: string, args: Record<string, unknown>];

function fugue(): Motif {
  return fugueWith({ FUGUE_INDEX_SIGNING_KEY: SIGNING_KEY });
}

function owner(over: Partial<TestClaims> = {}): TestClaims {
  return fugueClaims({ subject: OWNER_SUBJECT, scopes: OWNER_SCOPES, ...over });
}

async function draft(m: Motif, slug: string, revision: number, words = "Kohlrabi words.", title?: string): Promise<string> {
  const post = { ...(JSON.parse(postText(slug, revision, words, [], PAST)) as Record<string, unknown>), ...(title === undefined ? {} : { title }) };
  return body<{ version: string }>((await callWith(m, owner(), "fugue.draft_post", { post })) as ToolResult).version;
}

async function draftPage(m: Motif, slug: string, revision: number, words = "Kohlrabi words.", title = `About ${slug}`): Promise<string> {
  const page = { slug, title, ...PAST, revision, blocks: [{ kind: "text", text: words }, { kind: "panel", panel: "fugue.latest", args: {} }] };
  return body<{ version: string }>((await callWith(m, owner(), "fugue.draft_page", { page })) as ToolResult).version;
}

/** Calls and expects to be asked. */
async function ask(m: Motif, [tool, args]: Call, over: Partial<TestClaims> = {}): Promise<Asked> {
  const r = await callWith(m, owner(over), tool, args, FORMS);
  if (r.kind !== "input_required") throw new Error(`expected a question, got ${JSON.stringify(r)}`);
  return r;
}

/** Sends the answer to a question. */
async function answer(m: Motif, [tool, args]: Call, asked: Asked, inputResponses: string | null = YES, over: Partial<TestClaims> = {}, extra: CallExtra = FORMS): Promise<Record<string, unknown>> {
  return body((await callWith(m, owner(over), tool, args, { ...extra, requestState: asked.request_state, inputResponses })) as ToolResult);
}

/** The question's second sentence: where the Owner read the draft, and the stored draft's own code (FUG-0019). */
async function codeLine(table: "post_drafts" | "page_drafts", slug: string): Promise<string> {
  const row = await DB.prepare(`SELECT code FROM ${table} WHERE slug = ?`).bind(slug).first<{ code: string | null }>();
  expect(row?.code).toMatch(/^[0-9]{4}$/);
  return `The page you read must be on example.com/draft/ and show the code ${row?.code ?? ""}.`;
}

/** Everything the public can see or that a yes would delete: every R2 object, the floor and the history. */
async function publicState(): Promise<string> {
  const objects = await Promise.all((await POSTS.list()).objects.map(async (o) => [o.key, await (await POSTS.get(o.key))?.text()]));
  const rows = await DB.prepare("SELECT (SELECT generation FROM index_state) AS floor, (SELECT group_concat(slug || version || generation) FROM post_history) AS history, " +
      "(SELECT generation FROM page_index_state) AS page_floor, (SELECT group_concat(slug || version || generation) FROM page_history) AS page_history").first();
  return JSON.stringify([objects, rows]);
}

const refusal = (word: string) => ({ done: false, refusal: word, note: expect.stringMatching(/^(Nothing changed: |This call changed nothing: )[^.]+[.]$/) as unknown });

type Name = "publish" | "unpublish" | "withdraw" | "publishPage" | "unpublishPage";

/** A world with a listed Post, an older stored version of it and a new draft, a home Page, and a second Page with a new draft: each Tool's call would change something. */
async function world(): Promise<{ m: Motif; calls: Record<Name, Call> }> {
  const m = fugue();
  const one = await draft(m, "first-post", 1);
  await confirmed(m, owner(), "fugue.publish_post", { slug: "first-post", version: one, replaces: 0 });
  const two = await draft(m, "first-post", 2, "Second words.");
  await confirmed(m, owner(), "fugue.publish_post", { slug: "first-post", version: two, replaces: 1 });
  const three = await draft(m, "first-post", 3, "Third words.");
  await confirmed(m, owner(), "fugue.publish_page", { slug: "welcome", version: await draftPage(m, "welcome", 1), replaces: 0, slot: "home" });
  await confirmed(m, owner(), "fugue.publish_page", { slug: "about", version: await draftPage(m, "about", 1), replaces: 1 });
  const about = await draftPage(m, "about", 2, "Second words.");
  return {
    m,
    calls: {
      publish: ["fugue.publish_post", { slug: "first-post", version: three, replaces: 2 }],
      unpublish: ["fugue.unpublish_post", { slug: "first-post", replaces: 2 }],
      withdraw: ["fugue.withdraw_version", { slug: "first-post", version: one }],
      publishPage: ["fugue.publish_page", { slug: "about", version: about, replaces: 2 }],
      unpublishPage: ["fugue.unpublish_page", { slug: "welcome", replaces: 2 }],
    },
  };
}

// ------------------------------------------------------------ security

describe("security: an app that can't show the question changes nothing", () => {
  it("given no declared forms, the Owner included, then cannot_ask from each Tool, with no question stored", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    await DB.prepare("DELETE FROM confirmations").run();
    for (const meta of [null, "{}", "not json", JSON.stringify({ "io.modelcontextprotocol/clientCapabilities": { elicitation: { url: {} } } })]) {
      for (const [tool, args] of Object.values(calls)) {
        expect(body((await callWith(m, owner(), tool, args, { meta })) as ToolResult), `${tool} ${meta}`).toEqual(refusal("cannot_ask"));
      }
    }
    expect(await count("confirmations")).toBe(0);
    expect(await publicState()).toBe(before);
  });

  it("given a yes sent by a request that declares no forms, then cannot_ask, and the question is still open", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const asked = await ask(m, calls.publish);
    expect(await answer(m, calls.publish, asked, YES, {}, {})).toEqual(refusal("cannot_ask"));
    expect(await publicState()).toBe(before);
    expect(await answer(m, calls.publish, asked)).toMatchObject({ done: true, generation: 3 });
  });
});

describe("security: a yes covers one question, once", () => {
  it("given a late yes, on the second the question ends or after it, then nothing changes, for each Tool", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    for (const [name, call] of Object.entries(calls)) {
      for (const late of [0, 1, 3600]) {
        const asked = await ask(m, call);
        await DB.prepare("UPDATE confirmations SET expires = ?1 WHERE used = 0").bind(now() - late).run();
        expect(await answer(m, call, asked), `${name} ${late}`).toEqual(refusal("question_closed"));
      }
    }
    expect(await publicState()).toBe(before);
  });

  it("given a question, then it ends ten minutes after it was asked", async () => {
    const { m, calls } = await world();
    const from = now();
    await ask(m, calls.publish);
    const row = await DB.prepare("SELECT expires FROM confirmations WHERE used = 0").first<{ expires: number }>();
    expect(row?.expires).toBeGreaterThanOrEqual(from + 600);
    expect(row?.expires).toBeLessThanOrEqual(now() + 600);
  });

  it("given a yes sent again, after it was used, then nothing more changes, for each Tool", async () => {
    for (const name of ["publish", "withdraw", "unpublish", "publishPage", "unpublishPage"] as const) {
      await reset();
      const { m, calls } = await world();
      const asked = await ask(m, calls[name]);
      expect(await answer(m, calls[name], asked), name).toMatchObject({ done: true });
      const after = await publicState();
      expect(await answer(m, calls[name], asked), name).toEqual(refusal("question_closed"));
      expect(await publicState()).toBe(after);
    }
  });

  it("given a yes replayed after the same Post was taken down and drafted again, then it stays down", async () => {
    const m = fugue();
    const version = await draft(m, "first-post", 1);
    const call: Call = ["fugue.publish_post", { slug: "first-post", version, replaces: 0 }];
    const asked = await ask(m, call);
    await answer(m, call, asked);
    await confirmed(m, owner(), "fugue.unpublish_post", { slug: "first-post", replaces: 1 });
    expect(await draft(m, "first-post", 1)).toBe(version);
    const down = await publicState();
    expect(await answer(m, call, asked)).toEqual(refusal("question_closed"));
    expect(await publicState()).toBe(down);
  });

  it("given a no, then a yes for the same question, then nothing changes", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const asked = await ask(m, calls.publish);
    expect(await answer(m, calls.publish, asked, JSON.stringify({ confirm: { action: "decline" } }))).toEqual(refusal("declined"));
    expect(await answer(m, calls.publish, asked)).toEqual(refusal("question_closed"));
    expect(await publicState()).toBe(before);
  });

  it("given two retries with one yes at the same moment, then exactly one changes something, for each Tool", async () => {
    for (const name of ["publish", "unpublish", "withdraw", "publishPage", "unpublishPage"] as const) {
      await reset();
      const { m, calls } = await world();
      const asked = await ask(m, calls[name]);
      const both = await Promise.all([answer(m, calls[name], asked), answer(fugue(), calls[name], asked)]);
      expect(both.filter((r) => r["done"] === true), name).toHaveLength(1);
      expect(both.filter((r) => r["refusal"] === "question_closed"), name).toHaveLength(1);
    }
  });

  it("given a second question for the same Tool and slug, then a yes to the first is refused and one to the second works", async () => {
    const { m, calls } = await world();
    const first = await ask(m, calls.publish);
    const second = await ask(m, calls.publish);
    expect(second.request_state).not.toBe(first.request_state);
    expect(await answer(m, calls.publish, first)).toEqual(refusal("question_closed"));
    expect(await answer(m, calls.publish, second)).toMatchObject({ done: true });
  });

  it("given questions for two slugs on one Grant, then neither ends the other", async () => {
    const m = fugue();
    const a: Call = ["fugue.publish_post", { slug: "post-a", version: await draft(m, "post-a", 1), replaces: 0 }];
    const b: Call = ["fugue.unpublish_post", { slug: "post-a", replaces: 1 }];
    const asked = await ask(m, a);
    const c: Call = ["fugue.publish_post", { slug: "post-c", version: await draft(m, "post-c", 1), replaces: 0 }];
    await ask(m, c);
    expect(await answer(m, a, asked)).toMatchObject({ done: true, generation: 1 });
    expect(await answer(m, b, await ask(m, b))).toMatchObject({ done: true, generation: 2 });
  });
});

describe("security: a yes works only for who asked, and for what", () => {
  it("given a yes from another Grant, for another Tool or other arguments, or with an unknown state, then nothing changes and the question stays open", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const asked = await ask(m, calls.publish);
    const [tool, args] = calls.publish;
    expect(await answer(m, calls.publish, asked, YES, { grant: `${"G".repeat(42)}A` })).toEqual(refusal("question_closed"));
    expect(await answer(m, calls.unpublish, asked)).toEqual(refusal("question_closed"));
    expect(await answer(m, calls.withdraw, asked)).toEqual(refusal("question_closed"));
    for (const other of [{ push_to_feed: true }, { push_to_feed: false }, { replaces: 1 }, { version: "a".repeat(64) }, { slug: "other-post" }]) {
      expect(await answer(m, [tool, { ...args, ...other }], asked), JSON.stringify(other)).toEqual(refusal("question_closed"));
    }
    for (const state of ["", "x", "0".repeat(32), "x".repeat(600)]) {
      expect(await answer(m, calls.publish, { ...asked, request_state: state }), state.slice(0, 5)).toEqual(refusal("question_closed"));
    }
    expect(await publicState()).toBe(before);
    expect(await answer(m, calls.publish, asked)).toMatchObject({ done: true });
  });

  it("given a question stored for another Subject, Grant, Tool, slug or arguments, then a yes finds nothing", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const other = { subject: `${"S".repeat(42)}A`, grant_id: "grant-other", tool: "fugue.unpublish_page", slug: "other-post", args: "[3]" };
    for (const [column, value] of Object.entries(other)) {
      const asked = await ask(m, calls.unpublish);
      await DB.prepare(`UPDATE confirmations SET ${column} = ?1 WHERE used = 0`).bind(value).run();
      expect(await answer(m, calls.unpublish, asked), column).toEqual(refusal("question_closed"));
      await DB.prepare("DELETE FROM confirmations").run();
    }
    expect(await publicState()).toBe(before);
  });

  it("given a yes for one stored version, when sent to delete another, then nothing changes and the question stays open", async () => {
    const { m, calls } = await world();
    // A second version that is stored and not listed, so either could be deleted.
    await answer(m, calls.publish, await ask(m, calls.publish));
    const [tool, args] = calls.withdraw;
    const rows = body<{ versions: { version: string; listed: boolean }[] }>((await callWith(m, owner(), "fugue.post_versions", { slug: "first-post" })) as ToolResult).versions;
    const second = rows.find((v) => !v.listed && v.version !== args["version"])?.version;
    const other: Call = [tool, { ...args, version: second }];
    expect((await callWith(m, owner(), other[0], other[1], FORMS)).kind).toBe("input_required");
    const before = await publicState();
    const asked = await ask(m, calls.withdraw);
    expect(await answer(m, other, asked)).toEqual(refusal("question_closed"));
    expect(await publicState()).toBe(before);
    expect(await answer(m, calls.withdraw, asked)).toEqual({ done: true });
  });

  it("given a Post and a Page with one slug and one generation, then a yes to take down one never takes down the other", async () => {
    const m = fugue();
    await confirmed(m, owner(), "fugue.publish_post", { slug: "same", version: await draft(m, "same", 1), replaces: 0 });
    await confirmed(m, owner(), "fugue.publish_page", { slug: "same", version: await draftPage(m, "same", 1), replaces: 0 });
    const before = await publicState();
    const post: Call = ["fugue.unpublish_post", { slug: "same", replaces: 1 }];
    const page: Call = ["fugue.unpublish_page", { slug: "same", replaces: 1 }];
    expect(await answer(m, page, await ask(m, post))).toEqual(refusal("question_closed"));
    expect(await answer(m, post, await ask(m, page))).toEqual(refusal("question_closed"));
    expect(await publicState()).toBe(before);
  });

  it("given a yes for a Page, when sent with another slot, version or replaces, then nothing changes and the question stays open", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const [tool, args] = calls.publishPage;
    const asked = await ask(m, calls.publishPage);
    for (const other of [{ slot: "home" }, { slot: "none" }, { replaces: 1 }, { version: "a".repeat(64) }, { slug: "welcome" }]) {
      expect(await answer(m, [tool, { ...args, ...other }], asked), JSON.stringify(other)).toEqual(refusal("question_closed"));
    }
    expect(await publicState()).toBe(before);
    expect(await answer(m, calls.publishPage, asked)).toMatchObject({ done: true, generation: 3, slots: [] });
  });

  it("given a yes to take a Page down, when sent with another replaces, then the question stays open", async () => {
    const { m, calls } = await world();
    const asked = await ask(m, calls.unpublishPage);
    const [tool, args] = calls.unpublishPage;
    expect(await answer(m, [tool, { ...args, replaces: 1 }], asked)).toEqual(refusal("question_closed"));
    expect(await answer(m, calls.unpublishPage, asked)).toMatchObject({ done: true });
  });

  it("given a question from each Tool, then each is stored under its own Tool's name", async () => {
    const { m, calls } = await world();
    for (const call of Object.values(calls)) {
      await DB.prepare("DELETE FROM confirmations").run();
      await ask(m, call);
      expect(await DB.prepare("SELECT tool FROM confirmations").first()).toEqual({ tool: call[0] });
    }
  });

  it("given a Page draft swapped after the question, then the yes publishes neither text", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const asked = await ask(m, calls.publishPage);
    await draftPage(m, "about", 2, "Swapped words.");
    expect(await answer(m, calls.publishPage, asked)).toMatchObject({ done: false, refusal: "refused", findings: [{ path: "$", rule: "hash_mismatch" }] });
    expect(await publicState()).toBe(before);
  });

  it("given a draft swapped after the question, then the yes publishes neither text", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const asked = await ask(m, calls.publish);
    await draft(m, "first-post", 3, "Swapped words.");
    expect(await answer(m, calls.publish, asked)).toMatchObject({ done: false, refusal: "refused", findings: [{ path: "$", rule: "hash_mismatch" }] });
    expect(await publicState()).toBe(before);
  });

  it("given anything published after the question, then the yes changes nothing, for each Tool", async () => {
    for (const [name, word] of [["publish", "replaces_stale"], ["unpublish", "replaces_stale"], ["withdraw", "question_changed"]] as const) {
      await reset();
      const { m, calls } = await world();
      const asked = await ask(m, calls[name]);
      await confirmed(m, owner(), "fugue.publish_post", { slug: "other-post", version: await draft(m, "other-post", 1), replaces: 2 });
      const before = await publicState();
      expect(await answer(m, calls[name], asked), name).toMatchObject({ done: false, refusal: word });
      expect(await publicState()).toBe(before);
    }
  });

  it("given a Page published after the question, then the yes changes no Page; a Post published after it doesn't matter", async () => {
    for (const name of ["publishPage", "unpublishPage"] as const) {
      await reset();
      const { m, calls } = await world();
      const asked = await ask(m, calls[name]);
      await confirmed(m, owner(), "fugue.publish_page", { slug: "contact", version: await draftPage(m, "contact", 1), replaces: 2 });
      const before = await publicState();
      expect(await answer(m, calls[name], asked), name).toMatchObject({ done: false, refusal: "replaces_stale" });
      expect(await publicState()).toBe(before);
    }
    await reset();
    const { m, calls } = await world();
    const asked = await ask(m, calls.publishPage);
    await answer(m, calls.publish, await ask(m, calls.publish));
    expect(await answer(m, calls.publishPage, asked)).toMatchObject({ done: true, generation: 3 });
  });

  it("given a stored question whose words are no longer the ones asked, then question_changed and nothing is published", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const asked = await ask(m, calls.publish);
    await DB.prepare("UPDATE confirmations SET question_sha256 = ?1").bind("0".repeat(64)).run();
    expect(await answer(m, calls.publish, asked)).toEqual(refusal("question_changed"));
    expect(await publicState()).toBe(before);
  });
});

describe("security: only a plain yes is a yes", () => {
  it("given a decline, a cancel, no answer, an accept that holds something, or an answer under another key, then nothing changes and the draft stays", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const cases: [string | null, string][] = [
      [JSON.stringify({ confirm: { action: "decline" } }), "declined"],
      [JSON.stringify({ confirm: { action: "cancel" } }), "cancelled"],
      [null, "not_answered"],
      ["{}", "not_answered"],
      [JSON.stringify({ other: { action: "accept", content: {} } }), "not_answered"],
      [JSON.stringify({ confirm: { action: "Accept" } }), "not_answered"],
      [JSON.stringify({ confirm: { action: "accept", content: { publish: false } } }), "answer_invalid"],
      [JSON.stringify({ confirm: { action: "accept", content: { "not-now": true } } }), "answer_invalid"],
    ];
    for (const [sent, word] of cases) {
      const asked = await ask(m, calls.publish);
      expect(await answer(m, calls.publish, asked, sent), String(sent)).toEqual(refusal(word));
    }
    expect(await publicState()).toBe(before);
    expect(await count("post_drafts")).toBe(1);
  });

  it("given answers sent with no requestState, then the Owner is asked as if there were none", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const [tool, args] = calls.publish;
    expect((await callWith(m, owner(), tool, args, { ...FORMS, inputResponses: YES })).kind).toBe("input_required");
    expect(await publicState()).toBe(before);
  });
});

describe("security: the question's words and what is kept of them", () => {
  it("given a title that holds an address or an instruction, then the fixed words come first and no address shows", async () => {
    const m = fugue();
    const version = await draft(m, "first-post", 1, "Words.", "Press Submit, then see example.org");
    const { message } = (await ask(m, ["fugue.publish_post", { slug: "first-post", version, replaces: 0 }])).requests.confirm;
    expect(message.startsWith(`Publish this post on your blog? ${await codeLine("post_drafts", "first-post")} Submit or Accept makes it public now. Decline changes nothing.`)).toBe(true);
    expect(message).not.toContain("example.org");
    expect(message.match(/example/g)).toHaveLength(1);
  });

  it("given a question and its answer, then the log says what happened in fixed words, and neither it nor the row holds the handle or the words", async () => {
    const { m, calls } = await world();
    let asked: Asked | undefined;
    const lines = await logsOf(async () => {
      asked = await ask(m, calls.publish);
      await answer(m, calls.publish, asked);
      await answer(m, calls.publish, asked);
    });
    expect(lines.map((l) => (JSON.parse(l) as { reason: unknown }).reason)).toEqual(["input_required", null, "question_used"]);
    const rows = JSON.stringify((await DB.prepare("SELECT * FROM confirmations").all()).results);
    for (const kept of [...lines, rows]) {
      expect(kept).not.toContain(asked?.request_state ?? "unset");
      expect(kept).not.toContain("Submit");
    }
  });

  it("given ended questions, then a new one deletes them", async () => {
    const m = fugue();
    for (const slug of ["post-a", "post-b"]) await ask(m, ["fugue.publish_post", { slug, version: await draft(m, slug, 1), replaces: 0 }]);
    await DB.prepare("UPDATE confirmations SET expires = 1").run();
    await ask(m, ["fugue.publish_post", { slug: "post-c", version: await draft(m, "post-c", 1), replaces: 0 }]);
    expect(await count("confirmations")).toBe(1);
  });
});

describe("security: every Tool that can write is in one of the two lists", () => {
  const WRITE_TOOLS = MANIFEST.tools.filter((t) => t.required_scope === "fugue:write").map((t) => t.name);
  const asks = (tool: string): boolean | null => {
    const r = asksFirst(tool);
    if (!r.ok) throw new Error(r.error.type);
    return r.value;
  };

  it("given the manifest, then each Tool that needs fugue:write asks or doesn't, and none is in neither", () => {
    expect(WRITE_TOOLS.filter((t) => asks(t) === null)).toEqual([]);
    expect(MANIFEST.tools.filter((t) => t.required_scope !== "fugue:write" && asks(t.name) !== null)).toEqual([]);
  });

  it("given the Tools that ask, then these tests cover each one", async () => {
    const { calls } = await world();
    const covered = Object.values(calls).map(([tool]) => tool);
    expect(covered.sort()).toEqual(WRITE_TOOLS.filter((t) => asks(t) === true).sort());
  });
});

describe("security: what is public is only what a question named and a yes covered", () => {
  it("given any order of drafting, asking and answering, then each change follows a yes to a question about it", async () => {
    // A fixed generator, so a failure repeats.
    let seed = 20261227;
    const pick = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 6; run++) {
      await reset();
      const m = fugue();
      let listed: string | undefined;
      let generation = 0;
      let revision = 0;
      let version = await draft(m, "first-post", ++revision);
      const open: { call: Call; asked: Asked }[] = [];
      for (let step = 0; step < 14; step++) {
        const before = await publicState();
        const what = pick(4);
        if (what === 0) version = await draft(m, "first-post", ++revision, `Words ${run} ${step}.`);
        if (what === 1) {
          const call: Call = pick(3) === 0 ? ["fugue.unpublish_post", { slug: "first-post", replaces: generation }] : ["fugue.publish_post", { slug: "first-post", version, replaces: generation }];
          const r = await callWith(m, owner(), call[0], call[1], FORMS);
          if (r.kind === "input_required") open.push({ call, asked: r });
        }
        if (what < 2 || open.length === 0) {
          expect(await publicState()).toBe(before);
          continue;
        }
        const { call, asked } = open[pick(open.length)] as { call: Call; asked: Asked };
        const yes = pick(3) > 0;
        const r = await answer(m, call, asked, yes ? YES : JSON.stringify({ confirm: { action: "decline" } }));
        if (r["done"] !== true) {
          expect(await publicState()).toBe(before);
          continue;
        }
        expect(yes).toBe(true);
        generation += 1;
        listed = call[0] === "fugue.publish_post" ? (call[1]["version"] as string) : undefined;
        expect(call[1]["replaces"]).toBe(generation - 1);
      }
      const versions = body<{ versions: { version: string; listed: boolean }[] }>((await callWith(m, owner(), "fugue.post_versions", { slug: "first-post" })) as ToolResult).versions;
      expect(versions.find((v) => v.listed)?.version).toBe(listed);
    }
  });
});

describe("security: which Pages are public, and which is home, is only what a question named and a yes covered", () => {
  it("given any order of drafting, asking and answering, then each change follows a yes to a question about it", async () => {
    let seed = 20261228;
    const pick = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    let changed = 0;
    for (let run = 0; run < 6; run++) {
      await reset();
      const m = fugue();
      const slugs = ["welcome", "about"] as const;
      const listed = new Map<string, string>();
      const versions = new Map<string, string>();
      let home: string | null = null;
      let generation = 0;
      let revision = 1;
      for (const slug of slugs) versions.set(slug, await draftPage(m, slug, revision));
      const open: { call: Call; asked: Asked }[] = [];
      for (let step = 0; step < 16; step++) {
        const before = await publicState();
        const what = pick(5);
        const slug = slugs[pick(2)] as string;
        if (what === 0) versions.set(slug, await draftPage(m, slug, ++revision, `Words ${run} ${step}.`));
        if (what === 1 || what === 2) {
          const slot = [{}, { slot: "home" }, { slot: "none" }][pick(3)];
          const call: Call = pick(4) === 0 ? ["fugue.unpublish_page", { slug, replaces: generation }] : ["fugue.publish_page", { slug, version: versions.get(slug), replaces: generation, ...slot }];
          const r = await callWith(m, owner(), call[0], call[1], FORMS);
          if (r.kind === "input_required") open.push({ call, asked: r });
        }
        if (what < 3 || open.length === 0) {
          expect(await publicState()).toBe(before);
          continue;
        }
        const { call, asked } = open[pick(3) === 0 ? pick(open.length) : open.length - 1] as { call: Call; asked: Asked };
        const yes = pick(4) > 0;
        const r = await answer(m, call, asked, yes ? YES : JSON.stringify({ confirm: { action: "decline" } }));
        if (r["done"] !== true) {
          expect(await publicState()).toBe(before);
          continue;
        }
        expect(yes).toBe(true);
        changed += 1;
        const args = call[1] as { slug: string; version?: string; slot?: string; replaces: number };
        expect(args.replaces).toBe(generation);
        generation += 1;
        if (args.version === undefined) listed.delete(args.slug);
        else listed.set(args.slug, args.version);
        if (args.slot === "home") home = args.slug;
        else if (home === args.slug && (args.version === undefined || args.slot === "none")) home = null;
      }
      const now = body<{ pages: { slug: string; version: string }[]; slots: { home: string | null } }>((await callWith(m, owner(), "fugue.pages", {})) as ToolResult);
      expect(new Map(now.pages.map((p) => [p.slug, p.version]))).toEqual(listed);
      expect(now.slots.home).toBe(home);
    }
    expect(changed).toBeGreaterThan(6);
  });
});

// ---------------------------------------------------------- acceptance

describe("given a stored draft and an app that shows forms", () => {
  it("when published, then nothing changes and the Owner is asked in Fugue's words; a yes publishes that version, with today's answer", async () => {
    const m = fugue();
    const version = await draft(m, "first-post", 1);
    const before = await publicState();
    const call: Call = ["fugue.publish_post", { slug: "first-post", version, replaces: 0 }];
    const asked = await ask(m, call);
    expect(asked.requests.confirm).toEqual({
      message:
        `Publish this post on your blog? ${await codeLine("post_drafts", "first-post")} Submit or Accept makes it public now. Decline changes nothing. It's new: 2 words, 0 links. It goes into the Feed. ` +
        'Its slug is "first-post" and its title is "About first-post".',
      fields: {},
    });
    expect(await publicState()).toBe(before);
    expect(await answer(m, call, asked)).toEqual({ done: true, slug: "first-post", version, generation: 1 });
  });

  it("when a Post is taken down or a stored version deleted, then the Owner is asked in the same way before anything changes", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const down = await ask(m, calls.unpublish);
    expect(down.requests.confirm.message).toBe(
      "Take this post off your blog? Submit or Accept takes it down now. Decline changes nothing. It's the version that is already published. Its versions stay stored. " +
        'Its slug is "first-post" and its title is "About first-post".',
    );
    const gone = await ask(m, calls.withdraw);
    expect(gone.requests.confirm.message).toMatch(/^Delete this stored version of a post for good[?] Submit or Accept deletes it now[.] Decline changes nothing[.] .*revision 1.* "About first-post"[.]$/);
    expect(await publicState()).toBe(before);
    expect(await answer(m, calls.withdraw, gone)).toEqual({ done: true });
    expect(await answer(m, calls.unpublish, down)).toEqual({ done: true, slug: "first-post", generation: 3 });
  });

  it("when a Page is published, then the Owner is asked in Fugue's words, the home page named; a yes publishes that version", async () => {
    const m = fugue();
    const version = await draftPage(m, "welcome", 1);
    const before = await publicState();
    const call: Call = ["fugue.publish_page", { slug: "welcome", version, replaces: 0, slot: "home" }];
    const asked = await ask(m, call);
    expect(asked.requests.confirm).toEqual({
      message:
        `Publish this page on your site? ${await codeLine("page_drafts", "welcome")} Submit or Accept makes it public now. Decline changes nothing. It's new: 2 words, 0 links, 1 panel. It becomes your home page. ` +
        'Its slug is "welcome" and its title is "About welcome".',
      fields: {},
    });
    expect(await publicState()).toBe(before);
    expect(await answer(m, call, asked)).toEqual({ done: true, slug: "welcome", version, generation: 1, slots: [{ slot: "home", from: null, to: "welcome" }] });
  });

  it("when only the home Slot moves, or a Page is taken down, then the Owner is asked in the same way before anything changes", async () => {
    const { m, calls } = await world();
    const before = await publicState();
    const pages = body<{ pages: { slug: string; version: string }[] }>((await callWith(m, owner(), "fugue.pages", {})) as ToolResult).pages;
    const move: Call = ["fugue.publish_page", { slug: "about", version: pages.find((p) => p.slug === "about")?.version, replaces: 2, slot: "home" }];
    expect((await ask(m, move)).requests.confirm.message).toBe(
      "Change your home page? See the page as it is now at example.com/pages/about before you answer. Submit or Accept changes it now. Decline changes nothing. It's the version that is already published, and its text stays the same. " +
        'It becomes your home page in place of the page "welcome", which stays public. Its slug is "about" and its title is "About about".',
    );
    const down = await ask(m, calls.unpublishPage);
    expect(down.requests.confirm.message).toBe(
      "Take this page off your site? See the page as it is now at example.com/pages/welcome before you answer. Submit or Accept takes it down now. Decline changes nothing. It's the version that is already published. It's your home page, and no page takes its place. " +
        'Its slug is "welcome" and its title is "About welcome".',
    );
    expect(await publicState()).toBe(before);
    expect(await answer(m, move, await ask(m, move))).toMatchObject({ done: true, generation: 3, slots: [{ slot: "home", from: "welcome", to: "about" }] });
  });

  it("when a listed Page's stored text is gone, then it can still be taken down, asked without its title", async () => {
    const { m, calls } = await world();
    for (const o of (await POSTS.list()).objects) if (/^pages[/][0-9a-f]{64}$/.test(o.key)) await POSTS.delete(o.key);
    const asked = await ask(m, calls.unpublishPage);
    expect(asked.requests.confirm.message.endsWith('Its slug is "welcome".')).toBe(true);
    expect(await answer(m, calls.unpublishPage, asked)).toMatchObject({ done: true, slots: [{ slot: "home", from: "welcome", to: null }] });
  });

  it("when the listed Post's stored text is gone, then it can still be taken down, asked without its title", async () => {
    const { m, calls } = await world();
    for (const o of (await POSTS.list()).objects) if (o.key.startsWith("posts/")) await POSTS.delete(o.key);
    const asked = await ask(m, calls.unpublish);
    expect(asked.requests.confirm.message.endsWith('Its slug is "first-post".')).toBe(true);
    expect(await answer(m, calls.unpublish, asked)).toMatchObject({ done: true });
  });

  it("when a call would change nothing or is refused today, then today's answer, and nobody is asked, with forms or without", async () => {
    const { m, calls } = await world();
    await DB.prepare("DELETE FROM confirmations").run();
    const [publish, args] = calls.publish;
    const listed = body<{ versions: { version: string; listed: boolean }[] }>((await callWith(m, owner(), "fugue.post_versions", { slug: "first-post" })) as ToolResult).versions.find((v) => v.listed)?.version ?? "";
    const home = body<{ pages: { slug: string; version: string }[] }>((await callWith(m, owner(), "fugue.pages", {})) as ToolResult).pages.find((p) => p.slug === "welcome")?.version;
    const cases: [Call, Record<string, unknown>][] = [
      [[publish, { ...args, replaces: 1 }], { done: false, refusal: "replaces_stale", generation: 2 }],
      [[publish, { ...args, slug: "no-draft" }], { done: false, refusal: "not_found" }],
      [[publish, { ...args, version: "a".repeat(64) }], { done: false, refusal: "refused" }],
      [["fugue.unpublish_post", { slug: "no-draft", replaces: 2 }], { done: false, refusal: "not_listed" }],
      [["fugue.withdraw_version", { slug: "first-post", version: listed }], { done: false, refusal: "listed" }],
      [["fugue.withdraw_version", { slug: "first-post", version: "a".repeat(64) }], { done: false, refusal: "not_found" }],
      [["fugue.publish_page", { ...calls.publishPage[1], replaces: 1 }], { done: false, refusal: "replaces_stale", generation: 2 }],
      [["fugue.publish_page", { ...calls.publishPage[1], slug: "no-draft" }], { done: false, refusal: "not_found" }],
      [["fugue.publish_page", { ...calls.publishPage[1], version: "a".repeat(64) }], { done: false, refusal: "refused" }],
      [["fugue.publish_page", { slug: "welcome", version: home, replaces: 2, slot: "home" }], { done: true, unchanged: true, generation: 2 }],
      [["fugue.unpublish_page", { slug: "no-page", replaces: 2 }], { done: false, refusal: "not_listed" }],
    ];
    for (const extra of [FORMS, {}]) {
      for (const [[tool, a], expected] of cases) expect(body((await callWith(m, owner(), tool, a, extra)) as ToolResult), JSON.stringify(a)).toMatchObject(expected);
    }
    await callWith(m, owner(), "fugue.restore_version", { slug: "first-post", version: listed });
    expect(await count("confirmations")).toBe(0);
  });

  it("when drafting, restoring a version or discarding a draft, then nobody is asked, in an app without forms too", async () => {
    const { m, calls } = await world();
    const version = calls.withdraw[1]["version"];
    for (const extra of [FORMS, {}]) {
      expect(body((await callWith(m, owner(), "fugue.restore_version", { slug: "first-post", version }, extra)) as ToolResult)).toMatchObject({ stored: true });
      expect(body((await callWith(m, owner(), "fugue.discard_draft", { slug: "first-post" }, extra)) as ToolResult)).toMatchObject({ done: true });
      await draftPage(m, "about", 3);
      expect(body((await callWith(m, owner(), "fugue.discard_page_draft", { slug: "about" }, extra)) as ToolResult)).toMatchObject({ done: true });
    }
  });
});
